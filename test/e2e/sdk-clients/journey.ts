import { deepStrictEqual, equal, ok, rejects } from "node:assert/strict";
import { createRequire } from "node:module";
import type { Reply } from "./protocol";
import { frames, originalUrl, record, updatedUrl } from "./protocol";

// This module runs only inside the isolated container. These narrow interfaces
// describe the SDK methods called by the journey, not an alternative implementation.
interface Link {
	shortCode: string;
	shortUrl: string;
	longUrl: string;
	tags: string[];
	dateCreated: Date | string;
}
interface LegacyClient {
	createShortUrl(data: {
		longUrl: string;
		customSlug: string;
		tags: string[];
		validateUrl: false;
	}): Promise<Link>;
	getShortUrl(code: string): Promise<Link>;
	getShortUrls(options: { searchTerm: string }): Promise<{ data: Link[] }>;
	editShortUrl(code: string, data: { longUrl: string; validateUrl: false }): Promise<Link>;
	deleteShortUrl(code: string): Promise<string>;
}
interface Builder {
	setUrl(url: string): Builder;
	setCustomSlug(slug: string): Builder;
	setTags(tags: string[]): Builder;
	setValidateUrl(validate: false): Builder;
}
interface V3Client {
	createShortUrl(builder: Builder): Promise<Link & { delete(): Promise<void> }>;
	getShortUrl(code: string): Promise<Link>;
	getShortUrls(page: number, items: number, search: string): Promise<{ urls: Link[] }>;
	api(options: { method: "DELETE" | "PATCH"; url: string; data?: unknown }): Promise<unknown>;
}

const [, , name, code, apiKey, rejectedKey, problemPrefix] = Bun.argv;
ok(name && code && apiKey && rejectedKey && problemPrefix, "Missing disposable SDK fixture inputs");
const tags = ["sdk-test"];
const require = createRequire(import.meta.url);
const replies = frames(Bun.stdin.stream());
const send = (frame: unknown) => process.stdout.write(`${JSON.stringify(frame)}\n`);
const relay = Bun.serve({
	hostname: "127.0.0.1",
	port: 0,
	async fetch(request) {
		const url = new URL(request.url);
		send({
			kind: "request",
			path: url.pathname + url.search,
			method: request.method,
			accept: request.headers.get("accept"),
			contentType: request.headers.get("content-type"),
			key: request.headers.get("x-api-key"),
			body: await request.text(),
		});
		const frame = await replies.next();
		ok(!frame.done, "SDK relay closed without a response");
		const { status, statusText, contentType, body } = frame.value as Reply;
		return new Response(body || null, {
			status,
			statusText,
			headers: contentType ? { "Content-Type": contentType } : undefined,
		});
	},
});

function checkLink(link: unknown, longUrl: string) {
	ok(record(link), "SDK did not return a short URL");
	equal(link.shortCode, code);
	equal(link.shortUrl, `https://go.test/${code}`);
	equal(link.longUrl, longUrl);
	deepStrictEqual(link.tags, tags);
	const date =
		link.dateCreated instanceof Date ? +link.dateCreated : Date.parse(String(link.dateCreated));
	ok(Number.isFinite(date), "SDK did not return a valid creation date");
}

function checkError(
	action: () => Promise<unknown>,
	status: number,
	type: string,
	extra?: Record<string, string>,
) {
	return rejects(action, (error: unknown) => {
		ok(record(error), `${name}: missing SDK error for ${type}`);
		let problem: unknown = error;
		if (name === "shlink-client") {
			ok(record(error.response), `Axios did not expose a server response for ${type}`);
			equal(error.response.status, status);
			problem = error.response.data;
		}
		ok(record(problem), `${name}: missing RFC 7807 problem for ${type}`);
		equal(problem.status, status);
		equal(problem.type, `${problemPrefix}${type}`);
		ok(typeof problem.title === "string" && problem.title.length > 0);
		ok(typeof problem.detail === "string" && problem.detail.length > 0);
		for (const [field, expected] of Object.entries(extra ?? {})) equal(problem[field], expected);
		return true;
	});
}

async function exercise(operations: {
	create(): Promise<Link>;
	read(): Promise<Link>;
	list(search: string): Promise<Link[]>;
	invalidKey(): Promise<unknown>;
	update(): Promise<unknown>;
	remove(): Promise<unknown>;
}) {
	checkLink(await operations.create(), originalUrl);
	checkLink(await operations.read(), originalUrl);
	const hits = await operations.list(code);
	deepStrictEqual(
		hits.map(({ shortCode }) => shortCode),
		[code],
	);
	deepStrictEqual(await operations.list(`not-${code}`), []);
	await checkError(operations.create, 400, "non-unique-slug", { customSlug: code });
	await checkError(operations.invalidKey, 401, "invalid-api-key");
	checkLink(await operations.update(), updatedUrl);
	checkLink(await operations.read(), updatedUrl);
	await operations.remove();
	await checkError(operations.read, 404, "short-url-not-found", { shortCode: code });
	deepStrictEqual(await operations.list(code), []);
}

try {
	const origin = relay.url.origin;
	if (name === "shlink-client") {
		const { ShlinkClient } = require(name) as {
			ShlinkClient: new (options: { url: string; token: string }) => LegacyClient;
		};
		const sdk = new ShlinkClient({ url: origin, token: apiKey });
		const invalid = new ShlinkClient({ url: origin, token: rejectedKey });
		await exercise({
			create: () =>
				sdk.createShortUrl({ longUrl: originalUrl, customSlug: code, tags, validateUrl: false }),
			read: () => sdk.getShortUrl(code),
			list: async (searchTerm) => (await sdk.getShortUrls({ searchTerm })).data,
			invalidKey: () => invalid.getShortUrl(code),
			update: () => sdk.editShortUrl(code, { longUrl: updatedUrl, validateUrl: false }),
			remove: async () => equal(await sdk.deleteShortUrl(code), code),
		});
	} else {
		equal(name, "shlink.ts");
		const { Shlink, ShortUrlBuilder } = require(name) as {
			Shlink: new (host: string, apiKey: string) => V3Client;
			ShortUrlBuilder: new () => Builder;
		};
		const sdk = new Shlink(origin, apiKey);
		const invalid = new Shlink(origin, rejectedKey);
		const url = `/rest/v3/short-urls/${code}`;
		const create = () =>
			sdk.createShortUrl(
				new ShortUrlBuilder()
					.setUrl(originalUrl)
					.setCustomSlug(code)
					.setTags(tags)
					.setValidateUrl(false),
			);
		await exercise({
			create,
			read: () => sdk.getShortUrl(code),
			list: async (search) => (await sdk.getShortUrls(1, 10, search)).urls,
			invalidKey: () => invalid.getShortUrl(code),
			// setLongUrl hardcodes URL validation; use the SDK's own request API to keep this offline.
			update: () => sdk.api({ method: "PATCH", url, data: { longUrl: updatedUrl, validateUrl: false } }),
			remove: async () => {
				const link = (await sdk.getShortUrl(code)) as Link & { delete(): Promise<void> };
				// This published SDK always serializes the null default domain as ?domain=null.
				await checkError(() => link.delete(), 404, "short-url-not-found", {
					domain: "null",
					shortCode: code,
				});
				await sdk.api({ method: "DELETE", url });
			},
		});
	}
	send({ kind: "passed" });
} finally {
	await relay.stop(true);
}
