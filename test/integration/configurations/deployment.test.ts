import { expect, it } from "bun:test";
import { createTestClient } from "../../support/client";

const { request } = createTestClient();

const headers = { "X-Api-Key": "local-test-key", "Content-Type": "application/json" };
const mount = { BASE_PATH: "/team/go" };
it("keeps the public mount in links and visit URLs, not in resource identities", async () => {
	const path = "/team/go/rest/v3/short-urls";
	const created = await request(
		path,
		{
			method: "POST",
			headers,
			body: JSON.stringify({ customSlug: "abc", longUrl: "https://dest.test/" }),
		},
		mount,
	);
	expect(created.status).toBe(200);
	expect(await created.json()).toMatchObject({
		shortCode: "abc",
		shortUrl: "https://go.test/team/go/abc",
	});
	for (const outside of [
		"/rest/health",
		"/team/goofy/rest/health",
		"/team%2Fgo/rest/health",
		"/abc",
		"/abc/track",
		"/robots.txt",
	]) {
		expect((await request(outside, { headers }, mount)).status).toBe(404);
	}
	expect((await request(`${path}/abc`, {}, mount)).status).toBe(401);
	expect((await request("/team/go/abc?a=b", {}, mount)).headers.get("Location")).toBe(
		"https://dest.test/?a=b",
	);
	const visits = await request(`${path}/abc/visits`, { headers }, mount);
	expect(await visits.json()).toMatchObject({
		visits: { data: [{ visitedUrl: "https://go.test/team/go/abc?a=b" }] },
	});
});

it("distinguishes configured origins on preflights, errors and cache variants", async () => {
	const options = {
		CORS_ALLOW_ORIGIN: "https://other.test, https://ui.test",
		CORS_ALLOW_CREDENTIALS: "true",
		CORS_MAX_AGE: "42",
	};
	for (const origin of ["https://ui.test", "https://ui.test.evil.test", "null"]) {
		for (const method of ["OPTIONS", "GET"]) {
			const response = await request(
				"/rest/v3/short-urls",
				{ method, headers: { origin, "Access-Control-Request-Headers": "x-api-key" } },
				options,
			);
			expect(response.status).toBe(method === "OPTIONS" ? 204 : 401);
			expect(response.headers.get("Access-Control-Allow-Origin")).toBe(
				origin === "https://ui.test" ? origin : null,
			);
			expect(response.headers.get("Vary")).toContain("Origin");
			if (method === "OPTIONS") expect(response.headers.get("Access-Control-Max-Age")).toBe("42");
		}
	}
});
