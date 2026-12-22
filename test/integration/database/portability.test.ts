import { expect, it } from "bun:test";
import { createTestClient } from "../../support/client";
import { readVisits } from "../../support/responses";

const { api, request, visit } = createTestClient();

it("Equivalent authorities: redirect on the default port without crossing into another port", async () => {
	for (const [domain, longUrl] of [
		["alt.test:443", "https://secure.test"],
		["alt.test:8443", "https://other.test"],
	]) {
		expect((await api("/short-urls", "POST", { domain, longUrl, customSlug: "port" })).status).toBe(200);
		expect((await visit(`https://${domain}/port`)).headers.get("location")).toBe(longUrl);
	}
	expect((await api("/short-urls/port?domain=alt.test")).status).toBe(200);
});

it("Private tracking: record the count without storing identifying fields", async () => {
	await request(
		"/missing",
		{
			headers: { "User-Agent": "Googlebot/2.1", Referer: "https://private.test" },
			cf: { country: "PL", city: "Warsaw" },
		},
		{ DISABLE_UA_TRACKING: "true", DISABLE_IP_TRACKING: "true", DISABLE_REFERRER_TRACKING: "true" },
	);
	const visits = await readVisits(await api("/visits/orphan"));
	expect(visits.data).toMatchObject([
		{ userAgent: "", referer: "", potentialBot: true, visitLocation: null },
	]);
});

it("Large report: stable newest-first pagination across a concurrent insertion", async () => {
	const size = 520;
	for (let i = 1; i <= size; i++) await visit(`/unknown-${i}`);
	const report = await api("/visits/orphan");
	await visit("/later");
	const visits = await readVisits(report);
	expect(visits.pagination).toMatchObject({
		itemsPerPage: size,
		itemsInCurrentPage: size,
		totalItems: size,
	});
	expect(visits.data.map((v) => v.visitedUrl)).toEqual(
		Array.from({ length: size }, (_, i) => `https://go.test/unknown-${size - i}`),
	);
});
