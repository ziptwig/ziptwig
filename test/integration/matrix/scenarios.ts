import { z } from "zod";
import { clientCases, clientRules } from "../../support/fixtures/user-agents";
import { equal, type matrixClient } from "./client";
import type { Keys } from "./settings";

const shortCodeSchema = z.object({ shortCode: z.string() });
const linkPage = z.object({ shortUrls: z.object({ data: z.array(shortCodeSchema) }) });
const visitPage = z.object({ visits: z.object({ data: z.array(z.unknown()) }) });
const removedVisits = z.object({ deletedVisits: z.number() });

export async function fixedCases(
	check: ReturnType<typeof matrixClient>["check"],
	{ owner, team, expired }: Keys,
) {
	await check("health");
	await check("mercureInfo", { status: 501 });
	await check("listShortUrls", { key: null, status: 401 });
	await check("listShortUrls", { key: "wrong", status: 401 });
	await check("shortenUrl", { status: 401, query: { longUrl: "https://dest.test/other" } });
	await check("createShortUrl", { data: "{", status: 400 });
	await check("createShortUrl", { data: '{"title":"\\ud800"}', status: 400 });
	await check("createShortUrl", { data: "[".repeat(512) + "]".repeat(512), status: 400 });
	await check("createShortUrl", { data: "[".repeat(511) + "]".repeat(511), status: 400 });
	await check("createShortUrl", { data: "true", status: 500 });
	await check("createShortUrl", { data: {}, status: 400 });
	await check("listTags", { key: expired, status: 401 });
	await check("shortenUrl", {
		key: null,
		query: { apiKey: expired, longUrl: "https://dest.test" },
		status: 401,
	});
	await check("listShortUrls", { query: { orderBy: "bad" }, status: 400 });
	await check("listShortUrls", { query: { startDate: "bad" }, status: 500 });
	await check("getNonOrphanVisits", { query: { endDate: "bad" }, status: 500 });
	await check("createShortUrl", {
		data: { longUrl: "https://dest.test", validSince: "bad" },
		status: 500,
	});
	await check("createShortUrl", {
		data: { longUrl: "https://dest.test", tags: ["ok", null], title: false, forwardQuery: null },
		status: 400,
	});

	const link = {
		customSlug: "campaign",
		longUrl: "https://dest.test/start",
		tags: ["before"],
		title: "Original",
		maxVisits: 5,
		redirectRules: [{ longUrl: "https://dest.test/ignored", conditions: [] }],
	};
	await check("createShortUrl", { data: link });
	await check("getShortUrl", { query: { domain: "" }, status: 404 });
	for (const domain of [
		" links.test ",
		"links.test:0443",
		"links.test:65536",
		"user@links.test",
		"link--name--again.test",
	]) {
		await check("createShortUrl", { data: { longUrl: link.longUrl, domain }, status: 400 });
	}
	const customDomain = "links._test";
	await check("createShortUrl", { data: { ...link, domain: customDomain } });
	await check("getShortUrl", { query: { domain: customDomain } });
	await check("listShortUrls", { query: { domain: ` \t${customDomain}\n` } });
	await check("deleteShortUrl", { query: { domain: customDomain }, status: 204 });
	await check("createShortUrl", { data: link, status: 400 });
	await check("editShortUrl", { data: { title: "Updated", crawlable: true } });
	await check("renameTag", { status: 204, data: { oldName: "before", newName: "after" } });
	await check("listTags");
	const list = await check("listShortUrls", {
		query: { "tags[]": "after", itemsPerPage: "1" },
	});
	equal("Filtered link", "campaign", linkPage.parse(list.body).shortUrls.data[0]?.shortCode);
	await check("editShortUrl", { data: { tags: ["Red", "red", "Blue"] } });
	await check("getShortUrl");
	await check("editShortUrl", { data: '{"tags":{"4":"red","0":"RED","2":"blue"}}' });
	await check("getShortUrl");
	await check("editShortUrl", { data: { tags: { first: "after" } } });

	const rule = {
		longUrl: "https://dest.test/special?utm=one#link",
		conditions: [{ type: "query-param", matchKey: "src", matchValue: "mail" }],
	};
	await check("setShortUrlRedirectRules", {
		data: {
			redirectRules: [
				{ conditions: [{ type: "invalid", matchKey: [], matchValue: false }] },
				{ longUrl: "invalid", conditions: [{ type: "query-param", matchValue: "" }] },
			],
		},
		status: 400,
	});
	await check("setShortUrlRedirectRules", {
		data: { redirectRules: { 1: rule, 3: { ...rule, longUrl: "https://dest.test/other" } } },
	});
	await check("listShortUrlRedirectRules");
	// A JavaScript object literal would silently sort the submitted keys before sending.
	await check("setShortUrlRedirectRules", {
		data: String.raw`{"redirectRules":{
			"\u0033":{"longUrl":"https://dest.test/three","conditions":{
				"4":{"type":"query-param","matchKey":"a","matchValue":"x"},
				"1":{"type":"query-param","matchKey":"q","matchValue":"1"}}},
			"1":{"longUrl":"https://dest.test/one","conditions":[{"type":"browser","matchValue":"chrome"}]}
		}}`,
	});
	await check("setShortUrlRedirectRules", {
		data: '{"redirectRules":{"3":false,"1":true,"0":false}}',
		status: 400,
	});
	await check("listShortUrlRedirectRules");
	await check("setShortUrlRedirectRules", { data: {} });
	await check("listShortUrlRedirectRules");
	await check("setShortUrlRedirectRules", { data: { redirectRules: [rule] } });
	await check("listShortUrlRedirectRules");
	await check("getShortUrl");
	for (const version of ["1", "2"]) await check("getShortUrl", { params: { version } });
	for (const id of [
		"getShortUrl",
		"getShortUrlVisits",
		"listShortUrlRedirectRules",
		"deleteShortUrlVisits",
		"deleteShortUrl",
	]) {
		await check(id, { key: owner, status: 404 });
	}
	await check("editShortUrl", { key: owner, data: { title: "Not mine" }, status: 404 });
	await check("setShortUrlRedirectRules", { key: owner, data: { redirectRules: [] }, status: 404 });
	await check("deleteTags", { key: team, query: { "tags[]": "after" }, status: 403 });
	await check("renameTag", { key: owner, data: { oldName: "after", newName: "other" }, status: 403 });
	await check("setDomainRedirects", { key: team, data: { domain: "other.test" }, status: 404 });
	const redirect = await check("shortUrl", { status: 302, query: { src: "mail" } });
	equal("Matched redirect", "https://dest.test/special?utm=one&src=mail#link", redirect.location);
	const fallback = "https://dest.test/unknown";
	await check("setDomainRedirects", { data: { domain: "go.test", invalidShortUrlRedirect: fallback } });
	await check("listDomains");
	const orphan = await check("shortUrl", { params: { shortCode: "unknown-link" }, status: 302 });
	equal("Domain redirect", fallback, orphan.location);
	await check("getOrphanVisits", { key: owner });
	await check("getGlobalVisits", { key: owner });
	await check("deleteOrphanVisits", { key: owner });
	await check("getTagVisits", { key: owner, status: 404 });
	await check("getNonOrphanVisits", { key: team });

	// Read each scope with one real record so same-second ties cannot affect the result.
	for (const id of [
		"getShortUrlVisits",
		"getTagVisits",
		"getDomainVisits",
		"getNonOrphanVisits",
		"getOrphanVisits",
	]) {
		const report = await check(id);
		equal(`${id} visit count`, 1, visitPage.parse(report.body).visits.data.length);
	}
	await check("getOrphanVisits", { status: 400, query: { type: "valid_short_url" } });
	await check("getTagVisits", { status: 404, params: { tag: "before" } });
	await check("getDomainVisits", { status: 404, params: { domain: "absent.test" } });
	await check("trackShortUrl");
	await check("tagsWithStats");
	await check("getGlobalVisits");
	const removed = await check("deleteShortUrlVisits");
	equal("Redirect and pixel visits removed", 2, removedVisits.parse(removed.body).deletedVisits);
	await check("getGlobalVisits");
	const cleared = await check("deleteOrphanVisits");
	equal("Orphan visit removed", 1, removedVisits.parse(cleared.body).deletedVisits);
	await check("getGlobalVisits");
	const scoped = { shortCode: "owned" };
	const owned = {
		longUrl: "https://dest.test/owned",
		customSlug: scoped.shortCode,
		tags: ["zulu", "after"],
		validSince: 1700000000,
		validUntil: "2099-01-02T03:04:00+04:00",
		title: "  Owner  ",
	};
	await check("createShortUrl", { key: owner, data: owned });
	await check("getShortUrl", { key: owner, params: scoped });
	await check("createShortUrl", { key: team, data: { ...owned, domain: "ignored.test" } });
	await check("getShortUrl", { key: team, params: scoped, status: 404 });
	await check("getShortUrl", { key: team, params: scoped, query: { domain: "links.test" } });
	await check("shortUrl", { params: scoped, agent: "MyTestAgent/1.2", status: 302 });
	for (const key of [owner, team]) {
		for (const id of [
			"listShortUrls",
			"listTags",
			"tagsWithStats",
			"listDomains",
			"getGlobalVisits",
			"getTagVisits",
			"getDomainVisits",
			"getNonOrphanVisits",
		]) {
			await check(id, { key });
		}
	}
	await check("listShortUrls", { query: { apiKeyName: "owner" } });
	await check("listShortUrls", { key: owner, query: { apiKeyName: "team" } });
	await check("editShortUrl", {
		key: owner,
		params: scoped,
		data: { tags: ["zulu", "alpha"], validUntil: null },
	});
	await check("editShortUrl", { key: owner, params: scoped, data: { title: null } });
	for (const [validSince, validUntil] of [
		["Tue, 04 Mar 2025 13:15:00 EST", "2099-W06-2"],
		["2020-03-31 +1 month", "last day of February 2099 18:45 UTC"],
		["2024-03-10 02:30 America/New_York", "2024-10-27 02:30 Europe/Warsaw"],
		["2024-03-01 10:30 next Friday", "2099-12-01T04:30:00Z"],
		["2020-03-31 16:00 Asia/Kathmandu", "2099-12-01T04:30:00Z"],
	]) {
		await check("editShortUrl", { key: owner, params: scoped, data: { validSince, validUntil } });
	}
	await check("setShortUrlRedirectRules", {
		key: owner,
		params: scoped,
		data: { redirectRules: clientRules },
	});
	for (const [agent] of clientCases) {
		await check("shortUrl", { params: scoped, agent, status: 302 });
	}
	await check("deleteShortUrl", { key: owner, params: scoped, status: 204 });
	await check("deleteShortUrl", {
		key: team,
		params: scoped,
		query: { domain: "links.test" },
		status: 204,
	});
	await check("deleteTags", { status: 204, query: { "tags[]": "after" } });
	await check("getShortUrl");
	await check("deleteShortUrl", { status: 204 });
	await check("getShortUrl", { status: 404 });
}
