import { expect, it } from "bun:test";
import { createTestClient } from "../../support/client";
import { readVisits } from "../../support/responses";

const { api, visit } = createTestClient();

const human = {
	"user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0",
};
const bot = { "user-agent": "Googlebot/2.1 (+http://www.google.com/bot.html)" };

async function create(customSlug: string, tags: string[]) {
	const response = await api("/short-urls", "POST", {
		customSlug,
		tags,
		longUrl: `https://example.org/${customSlug}`,
	});
	expect(response.status).toBe(200);
}

it("renames tags without merging conflicts and deletes memberships, not links or visits", async () => {
	await create("report-a", ["report-keep", "report-old", "other"]);
	await create("report-b", ["report-old"]);
	await visit("/report-a", human);
	await visit("/report-b", bot);

	const conflict = await api("/tags", "PUT", { oldName: "report-old", newName: "report-keep" });
	expect(conflict.status).toBe(409);
	expect(await conflict.json()).toMatchObject({
		oldName: "report-old",
		newName: "report-keep",
		title: "Tag conflict",
	});
	expect((await api("/tags", "PUT", { oldName: "report-old", newName: "Report New" })).status).toBe(204);
	expect(await (await api("/short-urls/report-a")).json()).toMatchObject({
		tags: ["Report New", "other", "report-keep"],
	});
	expect(
		await (await api("/tags/stats?searchTerm=report&orderBy=visits-DESC&itemsPerPage=1")).json(),
	).toMatchObject({
		tags: {
			data: [{ tag: "Report New", shortUrlsCount: 2, visitsSummary: { total: 2, bots: 1, nonBots: 1 } }],
			pagination: { totalItems: 2, pagesCount: 2 },
		},
	});
	expect(
		await (await api("/tags/Report%20New/visits?domain=DEFAULT&excludeBots=true")).json(),
	).toMatchObject({
		visits: { data: [{ visitedUrl: "https://go.test/report-a", potentialBot: false }] },
	});
	expect((await api("/tags/report-old/visits")).status).toBe(404);
	expect((await api("/tags?tags[]=Report%20New&tags[]=report-missing", "DELETE")).status).toBe(204);
	expect(await (await api("/tags?searchTerm=report")).json()).toMatchObject({
		tags: { data: ["report-keep"] },
	});
	expect(await (await api("/short-urls/report-a")).json()).toMatchObject({
		tags: ["other", "report-keep"],
		visitsSummary: { total: 1 },
	});
	expect(await (await api("/short-urls/report-b")).json()).toMatchObject({
		tags: [],
		visitsSummary: { total: 1 },
	});
});

it("keeps unused tags and orders equal counts by name before pagination", async () => {
	await create("detached", ["detached-b", "detached-a"]);
	expect((await api("/short-urls/detached", "DELETE")).status).toBe(204);
	expect(
		await (
			await api("/tags/stats?searchTerm=detached&orderBy=shortUrlsCount-DESC&page=2&itemsPerPage=1")
		).json(),
	).toMatchObject({
		tags: {
			data: [{ tag: "detached-b", shortUrlsCount: 0, visitsSummary: { total: 0, bots: 0, nonBots: 0 } }],
		},
	});
});

it("filters tag and orphan reports with search terms beyond SQLite's LIKE limit", async () => {
	await create("long-report-filter", ["prefix"]);
	await visit("/missing-prefix", human);
	const term = `prefix${"x".repeat(50_001)}`;
	for (const [path, key] of [
		[`/tags?searchTerm=${term}`, "tags"],
		[`/tags/stats?searchTerm=${term}`, "tags"],
		[`/visits/orphan?domain=${term}`, "visits"],
	] as const) {
		const response = await api(path);
		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({
			[key]: { data: [], pagination: { totalItems: 0 } },
		});
	}
});

it("patches the same domain across equivalent HTTPS authorities and clears explicit nulls", async () => {
	const domain = "redirects.test";
	const redirects = (fields: Record<string, unknown>, authority = domain) =>
		api("/domains/redirects", "PATCH", { domain: authority, ...fields });
	await redirects(
		{
			baseUrlRedirect: "https://example.org/base",
			regular404Redirect: "https://example.org/error",
		},
		"Redirects.Test:443///",
	);
	const changed = await redirects({ baseUrlRedirect: null });
	expect(await changed.json()).toEqual({
		baseUrlRedirect: null,
		regular404Redirect: "https://example.org/error",
		invalidShortUrlRedirect: null,
	});
	expect(await (await api("/domains")).json()).toMatchObject({
		domains: {
			data: [
				{ domain: "go.test", isDefault: true },
				{ domain, isDefault: false, redirects: { regular404Redirect: "https://example.org/error" } },
			],
		},
	});
	await redirects({ regular404Redirect: null });
	expect(await (await api("/domains")).json()).toMatchObject({
		domains: { data: [{ domain: "go.test" }] },
	});
	expect((await api("/domains/Redirects.Test:443/visits")).status).toBe(200);
	expect((await api("/domains/not-configured.test/visits")).status).toBe(404);
});

it("rejects unsafe redirects before applying any part of a domain patch", async () => {
	const response = await api("/domains/redirects", "PATCH", {
		domain: "unsafe.test",
		baseUrlRedirect: "https://example.org/",
		regular404Redirect: "javaScript:alert(1)",
		invalidShortUrlRedirect: "/path\r\nX-Test: value",
	});
	expect(response.status).toBe(400);
	expect(await response.json()).toMatchObject({
		invalidElements: ["regular404Redirect", "invalidShortUrlRedirect"],
	});
	expect((await api("/domains/unsafe.test/visits")).status).toBe(404);
});

it("deletes only the selected traffic and updates summaries, even when a link has multiple visits", async () => {
	await create("tracked", ["shared"]);
	await create("retained", ["shared"]);
	await visit("/tracked", bot);
	await visit("/tracked", human);
	await visit("/retained", human);
	await visit("/not-a-link", bot);
	await visit("/", human);

	expect(await (await api("/short-urls/tracked/visits", "DELETE")).json()).toEqual({ deletedVisits: 2 });
	expect(await (await api("/short-urls/tracked/visits", "DELETE")).json()).toEqual({ deletedVisits: 0 });
	expect(await (await api("/tags/stats?searchTerm=shared")).json()).toMatchObject({
		tags: { data: [{ shortUrlsCount: 2, visitsSummary: { total: 1, bots: 0, nonBots: 1 } }] },
	});
	expect(await (await api("/visits")).json()).toEqual({
		visits: {
			nonOrphanVisits: { total: 1, bots: 0, nonBots: 1 },
			orphanVisits: { total: 2, bots: 1, nonBots: 1 },
		},
	});
	expect(await (await api("/visits/orphan?domain=DEFAULT&type=invalid_short_url")).json()).toMatchObject(
		{
			visits: {
				data: [
					{ visitedUrl: "https://go.test/not-a-link", type: "invalid_short_url", potentialBot: true },
				],
			},
		},
	);
	expect((await api("/visits/orphan?type=valid_short_url")).status).toBe(400);
	expect(await (await api("/visits/orphan", "DELETE")).json()).toEqual({ deletedVisits: 2 });
	expect(await (await api("/visits")).json()).toMatchObject({
		visits: { orphanVisits: { total: 0 }, nonOrphanVisits: { total: 1 } },
	});
	expect(await (await api("/domains/go.test/visits")).json()).toMatchObject({
		visits: { data: [{ visitedUrl: "https://go.test/retained" }] },
	});
});

it("applies inclusive date bounds and bot filters before paging newest-first", async () => {
	await create("chronology", []);
	await visit("/chronology?seq=1", human);
	await visit("/chronology?seq=2", human);
	await visit("/chronology?seq=3", bot);
	const latest = await api("/visits/non-orphan?domain=DEFAULT&itemsPerPage=1&excludeBots=true");
	const visits = await readVisits(latest);
	expect(visits).toMatchObject({
		data: [
			{
				visitedUrl: "https://go.test/chronology?seq=2",
				redirectUrl: "https://example.org/chronology?seq=2",
			},
		],
		pagination: { currentPage: 1, totalItems: 2, pagesCount: 2 },
	});
	const date = encodeURIComponent(visits.data[0].date);
	const bounded = await api(
		`/short-urls/chronology/visits?startDate=${date}&endDate=${date}&excludeBots=true&itemsPerPage=1`,
	);
	expect(await bounded.json()).toMatchObject({
		visits: { data: [{ visitedUrl: "https://go.test/chronology?seq=2" }] },
	});
	expect(await (await api("/visits/non-orphan?endDate=2000-01-01")).json()).toMatchObject({
		visits: { data: [] },
	});
});

it("returns visiting order and pagination across report stream chunks", async () => {
	await create("report-stream", []);
	const count = 513;
	for (let seq = 0; seq < count; seq++) await visit(`/report-stream?seq=${seq}`, human);
	const response = await api("/short-urls/report-stream/visits");
	const visits = await readVisits(response);
	expect(visits.data.map(({ visitedUrl }) => visitedUrl)).toEqual(
		Array.from(
			{ length: count },
			(_, index) => `https://go.test/report-stream?seq=${count - index - 1}`,
		),
	);
	expect(visits.data[0]).not.toHaveProperty("id");
	expect(visits.pagination).toMatchObject({
		currentPage: 1,
		totalItems: count,
		itemsInCurrentPage: count,
	});
});
