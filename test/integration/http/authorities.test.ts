import { expect, test } from "bun:test";
import worker from "../../../src/adapters/http/router";
import { localBinding, openDatabase } from "../../../src/infrastructure/bun/database/sqlite";
import { defaults } from "../../../src/runtime/settings";
import { createTestClient } from "../../support/client";
import { readVisits } from "../../support/responses";

const { api, request, visit } = createTestClient();

const links = "/short-urls";
const filters = ["/visits/non-orphan", "/tags/shared/visits"];
const destination = "https://destination.test/resource";
const domainQuery = (domain: string) => `?${new URLSearchParams({ domain })}`;

function create(customSlug: string, domain?: string) {
	return api(links, "POST", { domain, customSlug, longUrl: destination, tags: ["shared"] });
}

test("creates and resolves safe authorities accepted by Shlink 5.2.1", async () => {
	for (const [input, host] of [
		["links._test", "links._test"],
		["links.test///", "links.test"],
		["192.0.2.10:8443", "192.0.2.10:8443"],
	]) {
		const response = await create("safe-host", input);
		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({
			domain: host,
			shortUrl: `https://${host}/safe-host`,
		});
		expect((await visit(`https://${host}/safe-host`)).headers.get("Location")).toBe(destination);
	}
});

test("rejects malformed or ambiguous write authorities instead of choosing a different host", async () => {
	for (const domain of [
		"links.test/path",
		"links.test?query",
		"links.test\\",
		"user@links.test",
		"links.%74est",
		" links.test ",
		"links.test:0443",
		"links.test:65536",
		"links.test.",
		"links.éé",
		"links.aa+",
		"192.0.2.010",
		"link--name--again.test",
	]) {
		for (const [path, method] of [
			[links, "POST"],
			["/domains/redirects", "PATCH"],
		]) {
			const response = await api(path, method, { domain, longUrl: destination });
			expect(response.status).toBe(400);
			expect(await response.json()).toMatchObject({ invalidElements: ["domain"] });
		}
	}
});

test("canonicalizes authority filters without matching a different port or the implicit default", async () => {
	for (const [code, host] of [
		["standard", "reports.test"],
		["alternate", "reports.test:8443"],
		["defaulted", "go.test"],
	]) {
		expect((await create(code, host)).status).toBe(200);
		expect((await visit(`https://${host}/${code}`)).status).toBe(302);
	}

	for (const { authority, code, urls } of [
		{ authority: "REPORTS.Test:443", code: "standard", urls: ["https://reports.test/standard"] },
		{
			authority: "reports.test:8443",
			code: "alternate",
			urls: ["https://reports.test:8443/alternate"],
		},
		{ authority: "DEFAULT", code: "defaulted", urls: ["https://go.test/defaulted"] },
		{ authority: "GO.TEST:443", code: null, urls: [] },
		{ authority: "", code: null, urls: [] },
		{ authority: "reports.test:0443", code: null, urls: [] },
	]) {
		const query = domainQuery(authority);
		const list = await api(links + query);
		expect(await list.json()).toMatchObject({
			shortUrls: { data: code ? [{ shortCode: code }] : [], pagination: { totalItems: urls.length } },
		});
		for (const path of filters) {
			const { data } = await readVisits(await api(path + query));
			expect(data.map((row) => row.visitedUrl)).toEqual(urls);
		}
	}
	const trimmed = await api(links + domainQuery(" \treports.test\n"));
	expect(await trimmed.json()).toMatchObject({ shortUrls: { data: [{ shortCode: "standard" }] } });
	const report = await readVisits(await api("/domains/REPORTS.Test:443/visits"));
	expect(report.data.map((row) => row.visitedUrl)).toEqual(["https://reports.test/standard"]);
	for (const method of ["GET", "PATCH", "DELETE"]) {
		const response = await api(
			`${links}/defaulted${domainQuery("")}`,
			method,
			method === "PATCH" ? {} : undefined,
		);
		expect(response.status).toBe(404);
		expect(await response.json()).toMatchObject({ shortCode: "defaulted", domain: "" });
	}
	expect((await api(`${links}/defaulted`)).status).toBe(200);
});

test("supports only the canonical host of a scope, including redirect edits and exact link queries", async () => {
	const name = "scoped-authority";
	const key = "test-scoped-authority-".repeat(2);
	const options = { API_KEYS: JSON.stringify([{ name, key, domain: "sCoPe._TeSt:443" }]) };
	function scoped(path: string, method = "GET", data?: unknown) {
		return request(
			`/rest/v3${path}`,
			{
				method,
				headers: { "X-Api-Key": key, "Content-Type": "application/json" },
				body: JSON.stringify(data),
			},
			options,
		);
	}

	const created = await scoped(links, "POST", {
		longUrl: destination,
		customSlug: "shared-code",
		domain: "different.test",
	});
	expect(created.status).toBe(200);
	expect(await created.json()).toMatchObject({ domain: "scope._test" });
	expect((await create("shared-code", "scope._test:8443")).status).toBe(200);
	expect((await scoped(`${links}/shared-code${domainQuery("SCOPE._TEST:443")}`)).status).toBe(200);
	for (const authority of ["scope._test:8443", "scope._test/path", "scope._test:0443"]) {
		expect((await scoped(`${links}/shared-code${domainQuery(authority)}`)).status).toBe(404);
	}
	const patch = { baseUrlRedirect: "https://destination.test/base" };
	expect(
		(await scoped("/domains/redirects", "PATCH", { ...patch, domain: "scope._test:8443" })).status,
	).toBe(404);
	expect(
		(await scoped("/domains/redirects", "PATCH", { ...patch, domain: "SCOPE._TEST:443" })).status,
	).toBe(200);
	expect((await visit("https://scope._test/")).headers.get("Location")).toBe(patch.baseUrlRedirect);
});

test("resolves the configured IP's default port without accepting alternate address spellings", async () => {
	using database = openDatabase();
	const origin = "https://127.0.0.1";
	const headers = { "X-Api-Key": "local-test-key", "Content-Type": "application/json" };
	const env = {
		...defaults,
		DEFAULT_ORIGIN: origin,
		DB: localBinding(database),
		API_KEY: "local-test-key",
	};
	const send = (path: string, init?: RequestInit) =>
		worker.fetch(new Request(`${origin}/rest/v3${path}`, { headers, ...init }), env);
	const created = await send(links, {
		method: "POST",
		body: JSON.stringify({ customSlug: "ip-host", longUrl: destination }),
	});
	expect(created.status).toBe(200);
	const path = `${links}/ip-host`;
	expect((await send(path + domainQuery("127.0.0.1:443"))).status).toBe(200);
	for (const ambiguous of ["127.0.00.01:443", "127.0.0.1:8443"]) {
		expect((await send(path + domainQuery(ambiguous))).status).toBe(404);
	}
});
