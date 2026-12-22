import { randomBytes } from "node:crypto";
import { jwtVerify } from "jose";
import { z } from "zod";
import { observeResponse } from "../../support/contract";
import { withServer } from "../../support/harness/fixtures";
import { interrupted, localDocker, withReference } from "../../support/harness/reference";
import { type Brand, problemType } from "../../support/identity";
import { checkSubscribeOnly, collectEvents, slug } from "./events";
import { hubPath, withServiceFixture } from "./fixture";

const origin = "https://go.test";
const infoPath = "/rest/v3/mercure-info";
const links = "/rest/v3/short-urls";
const infoSchema = z.strictObject({
	mercureHubUrl: z.string(),
	token: z.string(),
	jwtExpiration: z.iso.datetime({ offset: true }),
	version: z.enum(["stable", "legacy"]),
});
type Version = z.infer<typeof infoSchema>["version"];
const roles = [
	{ name: "author", flag: "--author-only", scope: { authorOnly: true } },
	{ name: "domain", flag: "--domain-only=links.test", scope: { domain: "links.test" } },
	{ name: "no-orphans", flag: "--no-orphan-visits", scope: { noOrphanVisits: true } },
];

function equal(label: string, actual: unknown, expected: unknown) {
	if (!Bun.deepEquals(actual, expected, true)) throw new Error(`${label}: comparison failed`);
}

type Send = (
	path: string,
	options?: { method?: string; status?: number; key?: string | null; data?: unknown },
) => Promise<Response>;
type ScopedKey = { name: string; key: string };

function client(name: string, base: URL, apiKey: string): Send {
	return async (path, { method = "GET", status = 200, key = apiKey, data } = {}) => {
		const headers = new Headers({
			Host: "go.test",
			"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0",
		});
		if (key && path.startsWith("/rest/")) headers.set("X-Api-Key", key);
		if (data !== undefined) headers.set("Content-Type", "application/json");
		const response = await fetch(new URL(path, base), {
			method,
			headers,
			body: JSON.stringify(data),
			proxy: false,
			redirect: "manual",
			signal: AbortSignal.any([interrupted.signal, AbortSignal.timeout(4500)]),
		});
		if (response.status !== status) {
			await response.body?.cancel();
			throw new Error(`${name} ${method} ${path}: expected HTTP ${status}, received ${response.status}`);
		}
		return response;
	};
}

type FixtureOrigins = { http: string; https: string };

async function readJson(response: Response): Promise<unknown> {
	return response.json().catch(() => {
		throw new Error(`Invalid fixture JSON (HTTP ${response.status})`);
	});
}

async function checkInfo(send: Send, endpoint: string, secret: string, version: Version, key?: string) {
	const earliest = Math.floor(Date.now() / 1000);
	const response = await send(infoPath, { key });
	equal(
		"Mercure info media type",
		response.headers.get("content-type")?.split(";", 1)[0],
		"application/json",
	);
	const body = await readJson(response);
	const signature =
		key === undefined ? observeResponse("mercureInfo", 200, "application/json", body) : undefined;
	const result = infoSchema.safeParse(body);
	if (!result.success) throw new Error("Invalid Mercure information response");
	const info = result.data;
	equal("Mercure hub URL", info.mercureHubUrl, endpoint);
	equal("Mercure protocol version", info.version, version);
	const stable = version === "stable";
	const verify = await jwtVerify(info.token, new TextEncoder().encode(secret), {
		algorithms: ["HS256"],
		issuer: "Shlink",
		audience: stable ? endpoint : undefined,
		typ: stable ? "at+jwt" : "JWT",
		requiredClaims: ["iat", "exp"],
	}).catch(() => {
		throw new Error("Mercure subscription JWT verification failed");
	});
	const { iat, exp, ...claims } = verify.payload;
	if (
		iat === undefined ||
		exp === undefined ||
		!Number.isInteger(iat) ||
		iat < earliest - 1 ||
		iat > Date.now() / 1000 + 1 ||
		Math.abs(exp - iat - 86_400) > 1 ||
		Date.parse(info.jwtExpiration) !== exp * 1000
	)
		throw new Error("Mercure subscription JWT lifetime or expiration field is incorrect");
	equal(
		"Mercure subscription grants",
		claims,
		stable
			? {
					iss: "Shlink",
					aud: endpoint,
					authorization_details: [
						{
							type: "https://mercure.rocks/authorization-detail",
							actions: ["subscribe"],
							topics: [{ match: "*" }],
						},
					],
				}
			: { iss: "Shlink", mercure: { subscribe: ["*"] } },
	);
	return { signature, token: info.token, claims, header: verify.protectedHeader };
}

async function checkTitles(send: Send, { http, https }: FixtureOrigins) {
	const output: (string | null)[] = [];
	const titleSchema = z.object({ title: z.string().nullable(), longUrl: z.string() });
	const path = `${links}/tls-title`;
	async function title(request: Promise<Response>, longUrl: string) {
		const result = titleSchema.safeParse(await readJson(await request));
		if (!result.success) throw new Error("Invalid titled short URL response");
		equal("Saved title destination", result.data.longUrl, longUrl);
		output.push(result.data.title);
	}
	const httpPage = `${http}/http-title`;
	const start = `${https}/start`;
	const replacement = `${https}/replacement`;
	const missing = `${https}/missing`;
	await title(
		send(links, { method: "POST", data: { longUrl: httpPage, customSlug: "http-title" } }),
		httpPage,
	);
	await title(send(links, { method: "POST", data: { longUrl: start, customSlug: "tls-title" } }), start);
	await title(send(path), start);
	await title(send(path, { method: "PATCH", data: { longUrl: replacement } }), replacement);
	await title(send(path, { method: "PATCH", data: { longUrl: missing } }), missing);
	await title(send(path, { method: "PATCH", data: { longUrl: start, title: "Manual" } }), start);
	return output;
}

export async function issueRestricted(container: string) {
	const keys = [];
	for (const { name, flag, scope } of roles) {
		const output = await localDocker(
			"exec",
			container,
			"shlink",
			"api-key:generate",
			"--no-ansi",
			"--name",
			name,
			flag,
		);
		const key = output.match(/\b[a-f0-9-]{36}\b/i)?.[0];
		if (!key) throw new Error(`Could not issue ${name} fixture credential`);
		keys.push({ name, key, ...scope });
	}
	return keys;
}

type ScopeSummary = {
	unauthorized: { missing: number; invalid: number };
	restricted: { exception: string; roles: string[]; shlink: number; ziptwig: number };
};
type ModeSummary = {
	version: Version;
	titleObservations: number;
	sseTopics: number;
	subscriberPublication: number;
	access: ScopeSummary;
	privatePublisher: boolean;
	instances: number;
};

async function compareScope(
	expected: Send,
	native: Send,
	keys: ScopedKey[],
	endpoint: string,
	secret: string,
	version: Version,
): Promise<ScopeSummary> {
	async function checkDenial(
		send: Send,
		brand: Brand,
		status: number,
		kind: string,
		key: string | null,
	) {
		const response = await send(infoPath, { status, key });
		const denied = z
			.looseObject({ status: z.literal(status), type: z.literal(problemType(brand, kind)) })
			.safeParse(await readJson(response));
		equal(
			"Mercure denial media type",
			response.headers.get("content-type")?.split(";", 1)[0],
			"application/problem+json",
		);
		if (!denied.success || "token" in denied.data || "jwt" in denied.data)
			throw new Error(`Invalid Mercure denial (${kind})`);
	}
	const invalid = crypto.randomUUID();
	for (const [send, brand] of [
		[expected, "Shlink"],
		[native, "ZipTwig"],
	] as const) {
		await checkDenial(send, brand, 401, "missing-authentication", null);
		await checkDenial(send, brand, 401, "invalid-api-key", invalid);
	}
	for (const { key } of keys) {
		await checkDenial(native, "ZipTwig", 403, "forbidden", key);
		await checkInfo(expected, endpoint, secret, version, key);
	}
	return {
		unauthorized: { missing: 401, invalid: 401 },
		restricted: {
			exception: "scoped-mercure",
			roles: keys.map(({ name }) => name),
			shlink: 200,
			ziptwig: 403,
		},
	};
}

async function published(
	send: Send,
	endpoint: string,
	token: string,
	ca: string,
	https: string,
	version: Version,
	privatePublisher: boolean,
	visitor: Send = send,
) {
	const destination = `${https}/page`;
	const earliest = Date.now();
	const events = await collectEvents(
		endpoint,
		token,
		ca,
		version,
		async () => {
			const created = await send(links, {
				method: "POST",
				data: { longUrl: destination, customSlug: slug },
			});
			await created.body?.cancel();
		},
		async () => {
			const redirect = await visitor(`/${slug}?source=services`, { status: 302, key: null });
			equal("Tracked redirect", redirect.headers.get("location"), `${destination}?source=services`);
			await redirect.body?.cancel();
			await (await visitor("/services-missing", { status: 404, key: null })).body?.cancel();
		},
		privatePublisher,
	);
	function timestamp(value: string) {
		const date = Date.parse(value);
		if (!Number.isFinite(date) || date < earliest - 1000 || date > Date.now() + 1000)
			throw new Error("Mercure event timestamp was outside the fixture window");
		return "<fixture timestamp>";
	}
	for (const { shortUrl, visit } of events) {
		if (shortUrl) {
			equal("Mercure event destination", shortUrl.longUrl, destination);
			equal("Mercure event resolved title", shortUrl.title, "TLS & 🚀");
			shortUrl.longUrl = "/page";
			shortUrl.dateCreated = timestamp(shortUrl.dateCreated);
		}
		if (visit) {
			equal(
				"Mercure visited path",
				new URL(visit.visitedUrl).pathname,
				shortUrl ? `/${slug}` : "/services-missing",
			);
			equal(
				"Mercure event redirect",
				visit.redirectUrl,
				shortUrl ? `${destination}?source=services` : null,
			);
			if (shortUrl) visit.redirectUrl = "/page?source=services";
			visit.date = timestamp(visit.date);
		}
	}
	return events;
}

function compareEvent(label: string, actual: unknown, expected: unknown) {
	if (Bun.deepEquals(actual, expected, true)) return;
	if (actual && typeof actual === "object" && expected && typeof expected === "object") {
		const fields = new Set([...Object.keys(actual), ...Object.keys(expected)]);
		for (const field of fields)
			compareEvent(`${label}.${field}`, Reflect.get(actual, field), Reflect.get(expected, field));
	}
	throw new Error(`${label}: event payload mismatch`);
}

async function compareMode(version: Version, results: ModeSummary[], privatePublisher = false) {
	const apiKey = crypto.randomUUID();
	const secret = randomBytes(32).toString("base64url");
	await withServiceFixture(
		secret,
		async (fixture) => {
			// Stable tokens bind the audience to the exact hub URL; rewriting
			// the path inside Caddy would invalidate the publisher's audience.
			const publicHub = privatePublisher
				? fixture.https.replace("127.0.0.1", "localhost")
				: fixture.https;
			const shared = {
				AUTO_RESOLVE_TITLES: "true",
				MERCURE_PUBLIC_HUB_URL: publicHub,
				MERCURE_JWT_SECRET: secret,
				MERCURE_VERSION: version,
				DISABLE_IP_TRACKING: "true",
				...(privatePublisher
					? { REAL_TIME_UPDATES_TOPICS: "NEW_SHORT_URL,NEW_SHORT_URL_VISIT,NEW_ORPHAN_VISIT" }
					: {}),
			};
			const upstreamVars = {
				...shared,
				MERCURE_INTERNAL_HUB_URL: fixture.referenceHttps,
				SKIP_INITIAL_GEOLITE_DOWNLOAD: "true",
			};
			const endpoint = `${publicHub}${hubPath}`;
			const referenceArgs = [
				...fixture.referenceArgs,
				...Object.entries(upstreamVars).flatMap(([name, value]) => ["-e", `${name}=${value}`]),
			];
			await withReference(apiKey, referenceArgs, async (reference, container) => {
				const shlink = client("Shlink", reference, apiKey);
				const keys = await issueRestricted(container);
				const env = {
					...shared,
					MERCURE_INTERNAL_HUB_URL: privatePublisher ? fixture.https : "",
					NODE_EXTRA_CA_CERTS: fixture.caPath,
					API_KEY: apiKey,
					API_KEYS: JSON.stringify(keys),
					DEFAULT_ORIGIN: origin,
					PORT: "0",
					SQLITE_PATH: "services.sqlite",
					TITLE_ALLOWED_ORIGINS: `${fixture.http},${fixture.https}`,
					TITLE_ALLOW_LOOPBACK: "true",
				};
				await withServer(fixture.dir, env, async (base) => {
					const native = client("ZipTwig", base, apiKey);
					const [expected, actual] = await Promise.all([
						checkInfo(shlink, endpoint, secret, version),
						checkInfo(native, endpoint, secret, version),
					]);
					equal("Mercure raw response drift signature", actual.signature, expected.signature);
					equal(
						"Mercure signed subscription grants",
						[actual.header, actual.claims],
						[expected.header, expected.claims],
					);
					const access = await compareScope(shlink, native, keys, endpoint, secret, version);
					await Promise.all(
						[expected.token, actual.token].map((token) =>
							// A public subscriber token has the wrong audience for a private publisher.
							checkSubscribeOnly(
								`${fixture.https}${hubPath}`,
								token,
								fixture.ca,
								privatePublisher ? 401 : 403,
							),
						),
					);
					const [titleReference, titleNative] = await Promise.all([
						checkTitles(shlink, { http: fixture.referenceHttp, https: fixture.referenceHttps }),
						checkTitles(native, fixture),
					]);
					equal("Reference title fixtures", titleReference, [
						"HTTP & HTML",
						"TLS & 🚀",
						"TLS & 🚀",
						"Replacement",
						"Replacement",
						"Manual",
					]);
					equal("Resolved titles", titleNative, titleReference);
					const referenceEvents = await published(
						shlink,
						endpoint,
						expected.token,
						fixture.ca,
						fixture.referenceHttps,
						version,
						privatePublisher,
					);
					// The subscriber and visitor use one process, creation uses another.
					const nativeEvents = await withServer(fixture.dir, env, (peer) =>
						published(
							client("ZipTwig peer", peer, apiKey),
							endpoint,
							actual.token,
							fixture.ca,
							fixture.https,
							version,
							privatePublisher,
							native,
						),
					);
					compareEvent("Published Mercure event payloads", nativeEvents, referenceEvents);
					results.push({
						version,
						privatePublisher,
						instances: 2,
						titleObservations: titleNative.length,
						sseTopics: nativeEvents.length,
						subscriberPublication: privatePublisher ? 401 : 403,
						access,
					});
				});
			});
		},
		version,
		privatePublisher,
	);
}

export async function compareServices() {
	const results: ModeSummary[] = [];
	for (const version of ["stable", "legacy"] as const) await compareMode(version, results);
	await compareMode("stable", results, true);
	return results;
}

if (import.meta.main) console.log(JSON.stringify(await compareServices(), null, 2));
