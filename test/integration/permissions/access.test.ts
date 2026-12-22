import { expect, it } from "bun:test";
import { createTestClient } from "../../support/client";
import { shortLink } from "../../support/responses";

const { api, request, visit } = createTestClient();

const owner = "owner-".repeat(6);
const team = "team-".repeat(7);
const scopedOwner = "scoped-owner-".repeat(4);
const expired = "expired-".repeat(4);
const disabled = "disabled-".repeat(4);
const API_KEYS = JSON.stringify([
	{ name: "writer", key: owner, authorOnly: true, noOrphanVisits: true },
	{ name: "editor", key: team, domain: "links.test" },
	{ name: "domain-writer", key: scopedOwner, authorOnly: true, domain: "links.test" },
	{ name: "former", key: expired, expiresAt: "2000-01-01T00:00:00Z" },
	{ name: "revoked", key: disabled, enabled: false },
]);
function send(key: string, path: string, method = "GET", data?: unknown) {
	return request(
		`/rest/v3${path}`,
		{
			method,
			headers: { "X-Api-Key": key, "Content-Type": "application/json" },
			body: JSON.stringify(data),
		},
		{ API_KEYS },
	);
}
const link = { longUrl: "https://dest.test/one", customSlug: "first", tags: ["private", "common"] };

it("does not reuse or mutate another author's short URL, even by exact slug", async () => {
	await api("/short-urls", "POST", link);
	const own = await send(owner, "/short-urls", "POST", { longUrl: link.longUrl, findIfExists: true });
	expect(own.status).toBe(200);
	const { shortCode } = shortLink.parse(await own.json());
	expect(shortCode).not.toBe("first");
	for (const [path, method, data] of [
		["", "PATCH", { title: "wrong" }],
		["/redirect-rules", "POST", { redirectRules: [] }],
		["/visits", "DELETE"],
		["", "DELETE"],
	] as const) {
		expect((await send(owner, `/short-urls/first${path}`, method, data)).status).toBe(404);
	}
	expect(await (await api("/short-urls/first")).json()).toMatchObject({ title: null });
	expect((await send(owner, `/short-urls/${shortCode}`, "DELETE")).status).toBe(204);
});

it("filters shared tags, domains and traffic before calculating counts", async () => {
	await api("/short-urls", "POST", link);
	await api("/short-urls", "POST", { ...link, domain: "another.test" });
	await send(owner, "/short-urls", "POST", { ...link, customSlug: "mine", tags: ["common"] });
	for (const path of ["/first", "/mine", "/unknown"]) await visit(path);
	const get = async (path: string) => (await send(owner, path)).json();
	expect(await get("/tags/stats")).toMatchObject({
		tags: { data: [{ tag: "common", shortUrlsCount: 1, visitsSummary: { total: 1 } }] },
	});
	expect(await get("/domains")).toMatchObject({ domains: { data: [{ domain: "go.test" }] } });
	expect(await get("/visits")).toMatchObject({
		visits: { nonOrphanVisits: { total: 1 }, orphanVisits: { total: 0 } },
	});
	for (const path of ["/visits/non-orphan", "/tags/common/visits", "/domains/go.test/visits"]) {
		expect(await get(path)).toMatchObject({
			visits: { data: [{ visitedUrl: "https://go.test/mine" }] },
		});
	}
	expect((await send(owner, "/tags/private/visits")).status).toBe(404);
	expect((await send(owner, "/domains/another.test/visits")).status).toBe(404);
	expect(await (await send(owner, "/visits/orphan", "DELETE")).json()).toEqual({ deletedVisits: 0 });
	expect(await (await api("/visits")).json()).toMatchObject({ visits: { orphanVisits: { total: 1 } } });
});

it("forces domain on both creation APIs without granting access to the default domain", async () => {
	await api("/short-urls", "POST", link);
	const created = await send(team, "/short-urls", "POST", { ...link, domain: "override.test" });
	expect(await created.json()).toMatchObject({ shortUrl: "https://links.test/first" });
	const simple = await send(
		team,
		`/short-urls/shorten?apiKey=${team}&longUrl=https://dest.test&format=txt`,
	);
	expect(await simple.text()).toStartWith("https://links.test/");
	expect((await send(team, "/short-urls/first")).status).toBe(404);
	expect((await send(team, "/short-urls/first?domain=links.test")).status).toBe(200);
	expect((await send(team, "/domains/redirects", "PATCH", { domain: "other.test" })).status).toBe(404);
	expect((await send(team, "/tags?tags[]=common", "DELETE")).status).toBe(403);
	expect((await send(team, "/tags", "PUT", { oldName: "common", newName: "gone" })).status).toBe(403);
});

it("refuses expired and disabled keys at both authentication boundaries", async () => {
	for (const key of [expired, disabled]) {
		expect((await send(key, "/tags")).status).toBe(401);
		expect((await send(key, `/short-urls/shorten?apiKey=${key}&longUrl=https://dest.test`)).status).toBe(
			401,
		);
	}
});

it("rejects ambiguous query credentials without issuing a short URL", async () => {
	const queries: [string, string][][] = [
		[
			["apiKey", owner],
			["apiKey", expired],
		],
		[
			["apiKey", expired],
			["apiKey", owner],
		],
		[
			["apiKey", owner],
			["apiKey", team],
		],
		[
			["apiKey", owner],
			["apiKey[]", team],
		],
	];
	for (const values of queries) {
		const query = new URLSearchParams(values);
		query.set("longUrl", "https://dest.test/conflict");
		const response = await send(owner, `/short-urls/shorten?${query}`);
		expect(response.status).toBe(401);
		const denial = await response.text();
		for (const [, key] of values) expect(denial).not.toContain(key);
	}
	expect(await (await api("/short-urls")).json()).toMatchObject({
		shortUrls: { data: [], pagination: { totalItems: 0 } },
	});
});

it("does not grant a Mercure subscription for equal slugs on different domains", async () => {
	const options = {
		API_KEYS,
		MERCURE_PUBLIC_HUB_URL: "https://hub.test",
		MERCURE_JWT_SECRET: "mercure-test-secret".repeat(2),
	};
	const first = await api("/short-urls", "POST", link);
	const second = await send(team, "/short-urls", "POST", link);
	expect(await first.json()).toMatchObject({ shortUrl: "https://go.test/first" });
	expect(await second.json()).toMatchObject({ shortUrl: "https://links.test/first" });
	const token = (key: string) =>
		request("/rest/v3/mercure-info", { headers: { "X-Api-Key": key } }, options);
	expect(await (await token("local-test-key")).json()).toHaveProperty("token");
	for (const key of [owner, team, scopedOwner]) {
		const response = await token(key);
		expect(response.status).toBe(403);
		expect(await response.json()).not.toHaveProperty("token");
	}
});

it("requires ownership for a domain report when a key has both restrictions", async () => {
	await send(team, "/short-urls", "POST", link);
	await visit("https://links.test/first");
	const report = "/domains/links.test/visits";
	expect((await send(scopedOwner, report)).status).toBe(404);
	expect((await send(scopedOwner, "/short-urls", "POST", { ...link, customSlug: "owned" })).status).toBe(
		200,
	);
	expect(await (await send(scopedOwner, report)).json()).toMatchObject({
		visits: { data: [], pagination: { totalItems: 0 } },
	});
	expect((await send(scopedOwner, "/short-urls/owned?domain=links.test", "DELETE")).status).toBe(204);
	expect((await send(scopedOwner, report)).status).toBe(404);
	expect(await (await send(team, report)).json()).toMatchObject({
		visits: { data: [{ visitedUrl: "https://links.test/first" }] },
	});
});
