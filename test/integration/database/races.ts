import { deepStrictEqual, equal, match, ok } from "node:assert/strict";
import { z } from "zod";
import { observeResponse } from "../../support/contract";
import { interrupted } from "../../support/harness/reference";
import { type Brand, problemType } from "../../support/identity";

const api = "/rest/v3/short-urls";
const browserAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0";
const summary = z.strictObject({ total: z.number(), nonBots: z.number(), bots: z.number() });
const link = z.object({
	shortCode: z.string(),
	shortUrl: z.string(),
	longUrl: z.string(),
	dateCreated: z.string(),
	domain: z.null(),
	title: z.string().nullable(),
	forwardQuery: z.boolean(),
	meta: z.strictObject({ maxVisits: z.number().nullable(), validSince: z.null(), validUntil: z.null() }),
	visitsSummary: summary,
	tags: z.tuple([]),
	crawlable: z.literal(false),
	hasRedirectRules: z.literal(false),
});
const pagination = z.object({ totalItems: z.number() });
const links = z.object({ shortUrls: z.object({ data: z.array(link), pagination }) });
const visits = z.object({
	visits: z.object({
		data: z.array(
			z.object({
				date: z.string(),
				referer: z.literal(""),
				potentialBot: z.literal(false),
				userAgent: z.literal(browserAgent),
				visitedUrl: z.string(),
				redirectUrl: z.string(),
			}),
		),
		pagination,
	}),
});

type Link = z.infer<typeof link>;
type Reply = { status: number; type: string | undefined; location: string | null; body: unknown };

function client(base: URL, apiKey: string) {
	return async (path: string, operation?: string, method = "GET", data?: object) => {
		const headers = new Headers({ Host: "go.test", "User-Agent": browserAgent });
		if (operation) headers.set("X-Api-Key", apiKey);
		if (data) headers.set("Content-Type", "application/json");
		const response = await fetch(new URL(path, base), {
			method,
			headers,
			body: data && JSON.stringify(data),
			proxy: false,
			redirect: "manual",
			keepalive: false,
			signal: AbortSignal.any([interrupted.signal, AbortSignal.timeout(5000)]),
		});
		const type = response.headers.get("content-type")?.split(";", 1)[0];
		const location = response.headers.get("location");
		const body: unknown = type?.endsWith("json") ? await response.json() : await response.text();
		if (operation) observeResponse(operation, response.status, type, body);
		return { status: response.status, type, location, body };
	};
}

async function run(
	base: URL,
	apiKey: string,
	namespace: string,
	brand: Brand,
	allowUpstreamRace: boolean,
) {
	const request = client(base, apiKey);
	const start = Date.now();
	function date(value: string) {
		match(value, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+00:00$/);
		const time = Date.parse(value);
		ok(time >= start - 5000 && time <= Date.now() + 5000, "Unexpected race fixture timestamp");
	}
	function json(reply: Reply) {
		deepStrictEqual([reply.status, reply.type, reply.location], [200, "application/json", null]);
		return reply.body;
	}
	function readLink(body: unknown, longUrl: string, code: string, total = 0, max: number | null = null) {
		const record = link.parse(body);
		date(record.dateCreated);
		equal(record.shortCode, code);
		equal(record.shortUrl, `https://go.test/${code}`);
		equal(record.longUrl, longUrl);
		equal(record.meta.maxVisits, max);
		deepStrictEqual(record.visitsSummary, { total, nonBots: total, bots: 0 });
		return record;
	}
	const create = (data: object) => request(api, "createShortUrl", "POST", data);
	const get = (code: string) => request(`${api}/${code}`, "getShortUrl");
	async function find(term: string) {
		const reply = await request(`${api}?${new URLSearchParams({ searchTerm: term })}`, "listShortUrls");
		const page = links.parse(json(reply)).shortUrls;
		equal(page.pagination.totalItems, page.data.length);
		return page.data;
	}
	function plain(r: Link) {
		deepStrictEqual([r.title, r.forwardQuery], [null, true]);
		return r;
	}

	const slug = `${namespace}-collision`;
	const payloads = ["a", "b"].map((suffix) => ({
		customSlug: slug,
		longUrl: `https://race.test/${slug}-${suffix}`,
	}));
	const collision = await Promise.all(payloads.map(create));
	const collisionStatuses = collision.map(({ status }) => status).sort();
	const duplicateSlug = collisionStatuses.every((status) => status === 200);
	deepStrictEqual(collisionStatuses, allowUpstreamRace && duplicateSlug ? [200, 200] : [200, 400]);
	const created = collision.flatMap((reply, i) => {
		if (reply.status === 200) return [plain(readLink(json(reply), payloads[i].longUrl, slug))];
		deepStrictEqual(reply, {
			status: 400,
			type: "application/problem+json",
			location: null,
			body: {
				customSlug: slug,
				title: "Invalid custom slug",
				type: problemType(brand, "non-unique-slug"),
				status: 400,
				detail: `Provided slug "${slug}" is already in use.`,
			},
		});
		return [];
	});
	const byUrl = (a: Link, b: Link) => a.longUrl.localeCompare(b.longUrl);
	deepStrictEqual(
		(await find(slug)).sort(byUrl),
		created.sort(byUrl),
		"Persisted custom slug creations",
	);
	if (!duplicateSlug) deepStrictEqual(link.parse(json(await get(slug))), created[0]);

	const reuseTerm = `${namespace}-reuse`;
	const reuseInput = { longUrl: `https://race.test/${reuseTerm}`, findIfExists: true };
	const reused = (await Promise.all([create(reuseInput), create(reuseInput)])).map((reply) => {
		const body = json(reply);
		const { shortCode } = link.parse(body);
		match(shortCode, /^[a-zA-Z0-9]{5}$/);
		return plain(readLink(body, reuseInput.longUrl, shortCode));
	});
	if (reused[0].shortCode === reused[1].shortCode) deepStrictEqual(reused[0], reused[1]);
	const byCode = (a: Link, b: Link) => a.shortCode.localeCompare(b.shortCode);
	const distinct = [...new Map(reused.map((r) => [r.shortCode, r])).values()].sort(byCode);
	if (!allowUpstreamRace) equal(distinct.length, 1, "Equivalent requests created distinct short codes");
	const again = link.parse(json(await create(reuseInput)));
	deepStrictEqual(
		again,
		distinct.find((record) => record.shortCode === again.shortCode),
	);
	deepStrictEqual((await find(reuseTerm)).sort(byCode), distinct, "Persisted generated creations");

	const mut = `${namespace}-edit`;
	const mutUrl = `https://race.test/${mut}`;
	const seed = plain(readLink(json(await create({ customSlug: mut, longUrl: mutUrl })), mutUrl, mut));
	const edit = (data: object) => request(`${api}/${mut}`, "editShortUrl", "PATCH", data);
	const [one, two] = (
		await Promise.all([edit({ title: "Changed" }), edit({ forwardQuery: false })])
	).map((reply) => readLink(json(reply), mutUrl, mut));
	equal(one.title, "Changed");
	equal(two.forwardQuery, false);
	ok(two.title === null || two.title === "Changed", "Unexpected competing edit title");
	const observedOtherEdit = Number(!one.forwardQuery) + Number(two.title === "Changed");
	const staleEditResponses = observedOtherEdit === 0;
	if (!allowUpstreamRace || !staleEditResponses) {
		equal(observedOtherEdit, 1, "The concurrent edit responses must reflect a possible serial order");
	}
	equal(one.dateCreated, seed.dateCreated);
	equal(two.dateCreated, seed.dateCreated);
	deepStrictEqual(link.parse(json(await get(mut))), { ...seed, title: "Changed", forwardQuery: false });

	const limited = `${namespace}-limit`;
	const limitUrl = `https://race.test/${limited}`;
	plain(
		readLink(
			json(await create({ customSlug: limited, longUrl: limitUrl, maxVisits: 1 })),
			limitUrl,
			limited,
			0,
			1,
		),
	);
	const limitedPaths = ["a", "b"].map((id) => `/${limited}?attempt=${id}`);
	const result = await Promise.all(limitedPaths.map((path) => request(path)));
	const admitted = result.flatMap((reply, i) => {
		if (reply.status !== 302) {
			deepStrictEqual([reply.status, reply.type, reply.location], [404, "text/html", null]);
			return [];
		}
		const path = limitedPaths[i];
		const destination = `${limitUrl}${new URL(path, base).search}`;
		deepStrictEqual(reply, { status: 302, type: undefined, location: destination, body: "" });
		return [{ visitedUrl: `http://go.test${path}`, redirectUrl: destination }];
	});
	if (allowUpstreamRace)
		ok(admitted.length === 1 || admitted.length === 2, "No clients admitted for final visit");
	else equal(admitted.length, 1, "Exactly one client must receive the final visit");
	const exhausted = await request(`/${limited}?attempt=after`);
	deepStrictEqual([exhausted.status, exhausted.type, exhausted.location], [404, "text/html", null]);
	plain(readLink(json(await get(limited)), limitUrl, limited, admitted.length, 1));
	const report = await request(`${api}/${limited}/visits`, "getShortUrlVisits");
	const page = visits.parse(json(report)).visits;
	equal(page.pagination.totalItems, admitted.length);
	const persisted = page.data.map(({ date: timestamp, visitedUrl, redirectUrl }) => {
		date(timestamp);
		return { visitedUrl, redirectUrl };
	});
	deepStrictEqual(
		persisted.sort((a, b) => a.visitedUrl.localeCompare(b.visitedUrl)),
		admitted,
	);
	return {
		collisionStatuses,
		generated: distinct.length,
		editsPersisted: 2,
		staleEditResponses,
		finalVisits: admitted.length,
	};
}

export async function compareRaces(
	reference: URL,
	targets: Record<string, URL>,
	apiKey: string,
	dialect: "sqlite" | "postgres" = "sqlite",
) {
	const targetEntries = Object.entries(targets);
	const rounds = [];
	for (let round = 0; round < 4; round++) {
		const namespace = `race-${crypto.randomUUID()}`;
		const [upstream, ...outcomes] = await Promise.all([
			run(reference, apiKey, namespace, "Shlink", dialect === "postgres"),
			...targetEntries.map(([, base]) => run(base, apiKey, namespace, "ZipTwig", false)),
		]);
		const deviations = [
			...(upstream.collisionStatuses[1] === 200 ? ["duplicate-default-slug"] : []),
			...(upstream.generated === 2 ? ["duplicate-generated-reuse"] : []),
			...(upstream.staleEditResponses ? ["stale-edit-responses"] : []),
			...(upstream.finalVisits === 2 ? ["excess-final-visit"] : []),
		];
		rounds.push({
			upstream,
			deviations,
			targets: Object.fromEntries(outcomes.map((outcome, i) => [targetEntries[i][0], outcome])),
		});
	}
	return { reference: dialect, concurrentClients: 2, rounds };
}
