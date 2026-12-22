import { expect, it } from "bun:test";
import { createTestClient } from "../../../support/client";
import { shortLink } from "../../../support/responses";

const { api, request, visit } = createTestClient();

const longUrl = "https://destination.test/links";

function create(fields: Record<string, unknown>) {
	return api("/short-urls", "POST", { longUrl, ...fields });
}

it("allows one concurrent writer for a custom slug within a domain", async () => {
	const input = { pathPrefix: "sale-", customSlug: "new deal", domain: "store.test" };
	const responses = await Promise.all([create(input), create(input)]);
	const [created, conflict] = responses.sort((a, b) => a.status - b.status);
	expect(created.status).toBe(200);
	expect(conflict.status).toBe(400);
	expect(await conflict.json()).toMatchObject({
		type: "https://ziptwig.org/api/error/non-unique-slug",
		customSlug: "sale-new-deal",
		domain: "store.test",
	});
});

it("edits and deletes only the selected domain and clears only explicit nullable fields", async () => {
	await create({ customSlug: "shared", domain: "go.test" });
	const created = await create({
		customSlug: "shared",
		domain: "second.test",
		validSince: "2024-01-02T03:04:05+04:00",
		maxVisits: 3,
		title: "Second",
		tags: ["Featured"],
		forwardQuery: false,
	});
	expect(await created.json()).toMatchObject({ shortUrl: "https://second.test/shared" });
	const path = "/short-urls/shared?domain=second.test";
	const edit = await api(path, "PATCH", {
		longUrl: "https://new.test/",
		title: null,
		maxVisits: null,
		tags: [],
	});
	expect(await edit.json()).toMatchObject({
		longUrl: "https://new.test/",
		title: null,
		tags: [],
		forwardQuery: false,
		meta: { maxVisits: null, validSince: "2024-01-01T23:04:05+00:00" },
	});
	expect((await api(path, "DELETE")).status).toBe(204);
	expect((await api(path)).status).toBe(404);
	expect(await (await api("/short-urls/shared")).json()).toMatchObject({ longUrl, domain: null });
});

it("reuses the oldest match, treating nonempty tags as an exact set and omitted constraints as wildcards", async () => {
	await create({ customSlug: "old", tags: ["Red", "Hot"], maxVisits: 2, title: "First" });
	await create({ customSlug: "new", tags: ["red"], maxVisits: 1 });
	const reuse = async (fields: Record<string, unknown>) =>
		(await create({ findIfExists: true, ...fields })).json();
	expect(await reuse({ tags: ["hot", "red"], title: "Ignored" })).toMatchObject({
		shortCode: "old",
		title: "First",
	});
	expect(await reuse({ tags: ["red"] })).toMatchObject({ shortCode: "new" });
	expect(await reuse({ maxVisits: 1 })).toMatchObject({ shortCode: "new" });
	expect(await reuse({})).toMatchObject({ shortCode: "old" });
});

it("preserves supplied tag order on writes but sorts tags when reading or reusing a link", async () => {
	const path = "/short-urls/tag-order";
	const created = await create({ customSlug: "tag-order", tags: ["zulu", "alpha"] });
	expect(await created.json()).toMatchObject({ tags: ["zulu", "alpha"] });
	expect(await (await api(path)).json()).toMatchObject({ tags: ["alpha", "zulu"] });
	expect(await (await create({ findIfExists: true })).json()).toMatchObject({
		shortCode: "tag-order",
		tags: ["alpha", "zulu"],
	});
	const edited = await api(path, "PATCH", { tags: ["two", "one"] });
	expect(await edited.json()).toMatchObject({ tags: ["two", "one"] });
	expect(await (await api(path, "PATCH", { crawlable: true })).json()).toMatchObject({
		tags: ["one", "two"],
	});
	expect(await (await api("/short-urls")).json()).toMatchObject({
		shortUrls: { data: [{ tags: ["one", "two"] }] },
	});
});

it("does not create two generated links when equivalent reuse requests race", async () => {
	const input = { shortCodeLength: 4, pathPrefix: "gen-", findIfExists: true };
	const [a, b] = await Promise.all([create(input), create(input)]);
	const first = shortLink.parse(await a.json());
	expect(first.shortCode).toMatch(/^gen-[a-zA-Z0-9]{4}$/);
	expect(await b.json()).toMatchObject({ shortCode: first.shortCode });
});

it("applies inclusion and exclusion sets before sorting and counting paginated results", async () => {
	await create({ customSlug: "aa", tags: ["public", "sale", "hidden"] });
	await create({ customSlug: "ab", tags: ["sale"] });
	await create({ customSlug: "ac", tags: ["public", "sale", "hidden", "draft"] });
	await create({ customSlug: "ad", tags: ["public", "sale"] });
	const query =
		"tags[]=public&tags[]=sale&tagsMode=all&excludeTags[]=draft&excludeTags[]=hidden&excludeTagsMode=all";
	const response = await api(`/short-urls?${query}&orderBy=shortCode-DESC&itemsPerPage=1&page=2`);
	expect(await response.json()).toMatchObject({
		shortUrls: {
			data: [{ shortCode: "aa" }],
			pagination: { currentPage: 2, pagesCount: 2, totalItems: 2 },
		},
	});
});

it("excludes expired and exhausted links without hiding links that have not started yet", async () => {
	await create({ customSlug: "past", validUntil: "2000-01-01" });
	await create({ customSlug: "future", validSince: "2100-01-01" });
	await create({ customSlug: "spent", maxVisits: 1 });
	await visit("/spent");
	const response = await api(
		"/short-urls?domain=DEFAULT&excludePastValidUntil=true&excludeMaxVisitsReached=true",
	);
	expect(await response.json()).toMatchObject({ shortUrls: { data: [{ shortCode: "future" }] } });
});

it("rejects malformed creation and sort fields without persisting an invalid link", async () => {
	const bad = await create({ customSlug: "invalid", longUrl: "relative", shortCodeLength: 3 });
	expect(bad.status).toBe(400);
	expect(await bad.json()).toMatchObject({ invalidElements: ["longUrl", "shortCodeLength"] });
	expect((await api("/short-urls/invalid")).status).toBe(404);
	const order = await api("/short-urls?orderBy=title-DESC%20LIMIT%201");
	expect(order.status).toBe(400);
	expect(await order.json()).toMatchObject({ invalidElements: ["orderBy"] });
});

it("searches titles and tags, but counts only non-bot visits when ordering by that field", async () => {
	await create({ customSlug: "tagged", tags: ["Featured"] });
	await create({ customSlug: "titled", title: "Featured story" });
	await create({ customSlug: "unrelated" });
	await visit("/tagged", { "User-Agent": "Googlebot/2.1" });
	await visit("/tagged", { "User-Agent": "Googlebot/2.1" });
	await visit("/titled", { "User-Agent": "Mozilla/5.0" });
	const response = await api("/short-urls?searchTerm=featured&orderBy=nonBotVisits-DESC");
	expect(await response.json()).toMatchObject({
		shortUrls: {
			data: [
				{ shortCode: "titled", visitsSummary: { nonBots: 1 } },
				{ shortCode: "tagged", visitsSummary: { bots: 2, nonBots: 0 } },
			],
			pagination: { totalItems: 2 },
		},
	});
});

it("sorts null and empty titles together with the requested direction breaking ties", async () => {
	await create({ customSlug: "untitled" });
	await create({ customSlug: "named", title: "Named" });
	await create({ customSlug: "empty", title: "" });
	const response = await api("/short-urls?orderBy=title-DESC");
	expect(await response.json()).toMatchObject({
		shortUrls: {
			data: [{ shortCode: "named" }, { shortCode: "empty" }, { shortCode: "untitled" }],
		},
	});
});

it("searches long wildcard patterns with ordered segments and Unicode character widths", async () => {
	const prefix = "Search".repeat(12);
	const suffix = "TAIL".repeat(18);
	const pattern = `${prefix.toLowerCase()}%←_${suffix.toLowerCase()}`;
	for (const [customSlug, title] of [
		["match", `${prefix}gap←😀${suffix}`],
		["wrong-width", `${prefix}gap←😀😀${suffix}`],
		["wrong-order", `←😀${suffix}${prefix}`],
		["retry", `${prefix}←😀wrong←😀${suffix}`],
	]) {
		expect((await create({ customSlug, tags: [title.toLowerCase()], title })).status).toBe(200);
	}
	const query = new URLSearchParams({ searchTerm: pattern, itemsPerPage: "10" });
	expect(await (await api(`/short-urls?${query}&orderBy=shortCode-ASC`)).json()).toMatchObject({
		shortUrls: {
			data: [{ shortCode: "match" }, { shortCode: "retry" }],
			pagination: { totalItems: 2 },
		},
	});
	const tags = [`${prefix}gap←😀${suffix}`, `${prefix}←😀wrong←😀${suffix}`].map((tag) =>
		tag.toLowerCase(),
	);
	expect(await (await api(`/tags?${query}`)).json()).toMatchObject({
		tags: { data: tags, pagination: { totalItems: 2 } },
	});
	expect(await (await api(`/tags/stats?${query}`)).json()).toMatchObject({
		tags: { data: tags.map((tag) => ({ tag, shortUrlsCount: 1 })), pagination: { totalItems: 2 } },
	});
});

it("ignores zero in link search but searches for zero in tag names", async () => {
	await create({ customSlug: "ordinary", tags: ["ordinary"] });
	await create({ customSlug: "zero", tags: ["0"] });
	expect(await (await api("/short-urls?searchTerm=0&orderBy=shortCode-ASC")).json()).toMatchObject({
		shortUrls: {
			data: [{ shortCode: "ordinary" }, { shortCode: "zero" }],
			pagination: { totalItems: 2 },
		},
	});
	expect(await (await api("/tags?searchTerm=0")).json()).toMatchObject({
		tags: { data: ["0"], pagination: { totalItems: 1 } },
	});
});

it("applies wildcard search within key scope before counting or paginating", async () => {
	const key = "test-search-owner".repeat(3);
	expect((await create({ customSlug: "hidden", tags: ["search-private"] })).status).toBe(200);
	const options = { API_KEYS: JSON.stringify([{ name: "search-owner", key, authorOnly: true }]) };
	const send = (path: string, body?: unknown) =>
		request(
			`/rest/v3${path}`,
			{
				method: body ? "POST" : "GET",
				headers: { "X-Api-Key": key, "Content-Type": "application/json" },
				body: JSON.stringify(body),
			},
			options,
		);
	const created = await send("/short-urls", {
		customSlug: "visible",
		longUrl,
		tags: ["search-public", "search-shared"],
	});
	expect(created.status).toBe(200);
	const query = "searchTerm=search-p%&itemsPerPage=1";
	expect(await (await send(`/short-urls?${query}`)).json()).toMatchObject({
		shortUrls: { data: [{ shortCode: "visible" }], pagination: { totalItems: 1 } },
	});
	expect(await (await send(`/tags?${query}`)).json()).toMatchObject({
		tags: { data: ["search-public"], pagination: { totalItems: 1 } },
	});
	expect(await (await send(`/tags/stats?${query}`)).json()).toMatchObject({
		tags: { data: [{ tag: "search-public", shortUrlsCount: 1 }], pagination: { totalItems: 1 } },
	});
});

it("follows a multi-segment short URL whose slug includes a literal percent escape", async () => {
	const options = { MULTI_SEGMENT_SLUGS_ENABLED: "true" };
	const created = await request(
		"/rest/v3/short-urls",
		{
			method: "POST",
			headers: { "X-Api-Key": "local-test-key", "Content-Type": "application/json" },
			body: JSON.stringify({ longUrl, customSlug: "catalog/100%2Fready" }),
		},
		options,
	);
	expect(created.status).toBe(200);
	const link = shortLink.parse(await created.json());
	expect(link).toMatchObject({
		shortCode: "catalog/100%2Fready",
		shortUrl: "https://go.test/catalog/100%252Fready",
	});
	const followed = await request(link.shortUrl, { redirect: "manual" }, options);
	expect(followed.headers.get("Location")).toBe(longUrl);
});
