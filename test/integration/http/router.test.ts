import { expect, it } from "bun:test";
import { version } from "../../../package.json";
import { createTestClient } from "../../support/client";

const { api, request } = createTestClient();

it.each(["/rest/health", "/rest/v1/health", "/rest/v2/health", "/rest/v3/health"])(
	"discovers %s without credentials",
	async (path) => {
		const response = await request(path);
		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toBe("application/health+json");
		expect(await response.json()).toEqual({
			status: "pass",
			version,
			shlinkVersion: "5.2.1",
			links: { about: "https://ziptwig.dev", project: "https://ziptwig.dev" },
		});
	},
);

it("preflights creation without allowing unauthenticated writes", async () => {
	const url = "/rest/v3/short-urls";
	const preflight = await request(url, {
		method: "OPTIONS",
		headers: {
			Origin: "https://app.shlink.io",
			"Access-Control-Request-Headers": "X-Api-Key, Content-Type",
		},
	});
	expect(preflight.status).toBe(204);
	expect(preflight.headers.get("access-control-allow-methods")).toBe("GET,POST");
	expect(preflight.headers.get("access-control-allow-headers")).toBe("X-Api-Key, Content-Type");
	for (const [key, slug] of [
		["", "missing-authentication"],
		["incorrect", "invalid-api-key"],
	]) {
		const response = await request(url, {
			method: "POST",
			headers: { "X-Api-Key": key },
			body: JSON.stringify({ longUrl: "https://secret.test", customSlug: "private" }),
		});
		expect(response.status).toBe(401);
		expect(response.headers.get("content-type")).toBe("application/problem+json");
		expect(await response.json()).toMatchObject({ type: `https://ziptwig.dev/api/error/${slug}` });
	}
	expect((await api("/short-urls/private")).status).toBe(404);
});

it("keeps access and size errors distinct under text negotiation without echoing credentials", async () => {
	const headers = { Accept: "text/plain", "X-Api-Key": "local-test-key" };
	const denied = await request("/rest/v3/short-urls/shorten?apiKey=wrong&apiKey=local-test-key", {
		headers,
	});
	expect(denied.status).toBe(401);
	expect(await denied.text()).toBe("An unexpected error occurred");
	const oversized = await request("/rest/v3/short-urls", {
		method: "POST",
		headers,
		body: " ".repeat(2_000_001),
	});
	expect(oversized.status).toBe(413);
	expect(await oversized.text()).toBe("An unexpected error occurred");
});

it("requires a query key for single-step shortening, even with an authorized header", async () => {
	const path = "/short-urls/shorten?format=txt&longUrl=https%3A%2F%2Fexample.com";
	expect(await (await api(path)).json()).toMatchObject({ status: 401, param: "apiKey" });
	const response = await request(`/rest/v1${path}&apiKey=local-test-key`);
	expect(response.headers.get("content-type")).toStartWith("text/plain");
	const short = new URL(await response.text());
	expect(short.origin).toBe("https://go.test");
	expect((await request(short.pathname)).headers.get("location")).toBe("https://example.com");
});

it("keeps scalar and bracketed credentials out of unknown-route errors", async () => {
	for (const query of [
		"apiKey=secret",
		"apiKey%5B%5D=secret",
		"apiKey[x]=secret&apiKey=other",
		"+apiKey=secret",
		"apiKey%00x=secret",
	]) {
		const response = await request(`/rest/v4/short-urls/shorten?${query}`);
		expect(response.status).toBe(404);
		expect(await response.text()).not.toMatch(/secret|other/);
	}
});

it("normalizes leading ASCII spaces only on scalar report filters and keeps the last value", async () => {
	for (const customSlug of ["alpha", "beta"]) {
		await api("/short-urls", "POST", { customSlug, longUrl: `https://dest.test/${customSlug}` });
	}
	for (const query of [
		"%20searchTerm=alpha",
		"searchTerm=beta&++searchTerm=alpha",
		"+searchTerm=beta&searchTerm=alpha",
	]) {
		expect(await (await api(`/short-urls?${query}`)).json()).toMatchObject({
			shortUrls: { data: [{ shortCode: "alpha" }], pagination: { totalItems: 1 } },
		});
	}
	for (const query of [
		"+apiKey=local-test-key",
		"apiKey=local-test-key&+apiKey=x",
		"apiKey%00x=y&apiKey=local-test-key",
	]) {
		expect((await api(`/short-urls/shorten?${query}&longUrl=https://dest.test`)).status).toBe(401);
	}
});

it.each([
	["application/json;charset=utf-8", 500, "text/plain"],
	["application/json;profile=v1,application/xml;q=.01", 404, "application/problem+xml"],
	["application/xml;q=.2,application/xml;q=.9,application/json;q=.5", 404, "application/problem+json"],
	["application/vnd.example+xml, application/json;q=.1", 404, "application/problem+xml"],
] as const)("negotiates missing resources for %s", async (Accept, status, type) => {
	const response = await request("/rest/v3/short-urls/not-here", {
		headers: { Accept, "X-Api-Key": "local-test-key" },
	});
	expect(response.status).toBe(status);
	expect(response.headers.get("content-type")?.split(";")[0]).toBe(type);
});

it("returns a problem for malformed JSON and rejects unknown API versions", async () => {
	const bad = await request("/rest/v2/short-urls", {
		method: "POST",
		headers: { "X-Api-Key": "local-test-key" },
		body: "{",
	});
	expect(await bad.json()).toMatchObject({
		status: 400,
		type: "https://ziptwig.dev/api/error/malformed-request-body",
	});
	expect((await request("/rest/v4/short-urls")).status).toBe(404);
});

it("applies Shlink's JSON limits without accepting corrupt strings or counting quoted brackets", async () => {
	const send = (body: string | Uint8Array<ArrayBuffer>) =>
		request("/rest/v3/short-urls", {
			method: "POST",
			headers: { "X-Api-Key": "local-test-key", "Content-Type": "application/json" },
			body,
		});
	const nested = (n: number) => "[".repeat(n) + "]".repeat(n);
	for (const body of [nested(512), '{"title":"\\ud800"}', "\uFEFF{}", new Uint8Array([34, 255, 34])]) {
		const response = await send(body);
		expect(response.status).toBe(400);
		expect(await response.json()).toMatchObject({
			type: "https://ziptwig.dev/api/error/malformed-request-body",
		});
	}
	expect(await (await send(nested(511))).json()).toMatchObject({ invalidElements: ["longUrl"] });
	expect((await send("true")).status).toBe(500);
	const input = JSON.stringify({ longUrl: "https://dest.test", title: `"\\${nested(512)}` });
	expect((await send(input.padEnd(2_000_000))).status).toBe(200);
	expect((await send(input.padEnd(2_000_001))).status).toBe(413);
});

it("retains the first submitted tag key after normalization and leaves string contents untouched", async () => {
	const response = await request("/rest/v3/short-urls", {
		method: "POST",
		headers: { "X-Api-Key": "local-test-key", "Content-Type": "application/json" },
		body: String.raw`{"longUrl":"https://dest.test","tags":{"4":"red","0":"RED","2":"blue"},"title":"\"1\":{},\\"}`,
	});
	expect(await response.json()).toMatchObject({ tags: { 4: "red", 2: "blue" }, title: '"1":{},\\' });
});

it("reports an unconfigured Mercure integration to authorized clients only", async () => {
	expect((await request("/rest/v3/mercure-info")).status).toBe(401);
	expect(await (await api("/mercure-info")).json()).toMatchObject({
		status: 501,
		type: "https://ziptwig.dev/api/error/mercure-not-configured",
	});
});
