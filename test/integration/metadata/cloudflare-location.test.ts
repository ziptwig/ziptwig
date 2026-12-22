import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { serverGeoIp } from "../../../src/infrastructure/bun/visits/server-geo";
import { withServer } from "../../support/harness/fixtures";

const key = crypto.randomUUID();
const headers = { "X-Api-Key": key, "Content-Type": "application/json", Host: "go.test" };
const visitor = {
	Host: "go.test",
	"CF-Connecting-IP": "2001:db8::7",
	"CF-IPCountry": "PL",
	"CF-IPCity": "Warsaw",
	"CF-Region": "Mazovia",
	"CF-IPLatitude": "52.23",
	"CF-IPLongitude": "21.01",
	"CF-Timezone": "Europe/Warsaw",
};
const target = "https://dest.test/poland";
const fallback = "https://dest.test/default";
const runtime = Bun.env.ZIPTWIG_TEST_BINARY ? "binary" : "source";

async function check(
	settings: Record<string, string>,
	fields: Record<string, string>,
	destination: string,
	location: object | null,
) {
	const dir = await mkdtemp(join(tmpdir(), "ziptwig-location-"));
	try {
		await withServer(
			dir,
			{
				PORT: "0",
				SQLITE_PATH: ":memory:",
				DEFAULT_ORIGIN: "https://go.test",
				API_KEY: key,
				TRUST_CF_CONNECTING_IP: "true",
				GEOLOCATION_STRATEGIES: "cloudflare",
				...settings,
			},
			async (base) => {
				const api = new URL("/rest/v3/short-urls", base);
				for (const [url, body] of [
					[api, { longUrl: fallback, customSlug: "city" }],
					[
						new URL(`${api}/city/redirect-rules`),
						{
							redirectRules: [
								{
									longUrl: target,
									conditions: [{ type: "geolocation-country-code", matchValue: "PL" }],
								},
							],
						},
					],
				] as const) {
					const response = await fetch(url, { method: "POST", headers, body: JSON.stringify(body) });
					expect(response.status).toBe(200);
					await response.body?.cancel();
				}
				const redirect = await fetch(new URL("/city", base), {
					headers: { ...visitor, ...fields },
					redirect: "manual",
				});
				expect(redirect.headers.get("location")).toBe(destination);
				await redirect.body?.cancel();
				const report = await fetch(new URL(`${api}/city/visits`), { headers });
				const { visits } = z
					.object({ visits: z.object({ data: z.array(z.object({ visitLocation: z.unknown() })) }) })
					.parse(await report.json());
				if (location === null) expect(visits.data[0]?.visitLocation).toBeNull();
				else expect(visits.data[0]?.visitLocation).toMatchObject(location);
			},
			runtime,
		);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

test("trusted Cloudflare headers drive both rules and reports", () =>
	check({}, {}, target, {
		countryCode: "PL",
		countryName: "Poland",
		regionName: "Mazovia",
		cityName: "Warsaw",
		latitude: 52.23,
		longitude: 21.01,
		timezone: "Europe/Warsaw",
		isEmpty: false,
	}));
test.each(["XX", "T1"])("%s preserves other location fields without a country", (code) =>
	check({}, { "CF-IPCountry": code }, fallback, {
		countryCode: "",
		countryName: "",
		cityName: "Warsaw",
	}),
);
test.each(["pl", "", "PL, US"])("invalid country %s rejects other location headers", (code) =>
	check({}, { "CF-IPCountry": code }, fallback, { isEmpty: true }),
);
test("trusting the connecting address alone does not enable headers", () =>
	check({ GEOLOCATION_STRATEGIES: "" }, {}, fallback, { isEmpty: true }));
test("ignores headers without a trusted proxy", () =>
	check({ TRUST_CF_CONNECTING_IP: "false" }, {}, fallback, { isEmpty: true }));
test("IP opt-out suppresses header geolocation", () =>
	check({ DISABLE_IP_TRACKING: "true" }, {}, fallback, null));

const file = Bun.fileURLToPath(new URL("../../support/fixtures/metadata.mmdb", import.meta.url));
const localFirst = { GEOLITE_DB_PATH: file, GEOLOCATION_STRATEGIES: "geolite2,cloudflare" };
const edgeFirst = { GEOLITE_DB_PATH: file, GEOLOCATION_STRATEGIES: " cloudflare, geolite2 " };
const local = { countryCode: "CA", cityName: "Montréal" };
const edge = { countryCode: "PL", cityName: "Warsaw" };

test("ordered strategies use only the first matching location", async () => {
	await check(edgeFirst, { "CF-IPCity": "" }, target, { countryCode: "PL", cityName: "" });
	await check(localFirst, {}, fallback, local);
});
test("falls through missing country and missing database records in either direction", async () => {
	await check(edgeFirst, { "CF-IPCountry": "invalid" }, fallback, local);
	await check(localFirst, { "CF-Connecting-IP": "192.0.2.254" }, target, edge);
});
test("an unavailable local reader does not block the trusted fallback", async () => {
	await check({ ...localFirst, GEOLITE_DB_PATH: `${file}.missing` }, {}, target, edge);
	await check({ GEOLOCATION_STRATEGIES: "geolite2,cloudflare" }, {}, target, edge);
});
test("does not load an excluded local provider or use untrusted headers as a fallback", async () => {
	await check({ GEOLITE_DB_PATH: `${file}.missing` }, {}, target, edge);
	await check({ ...localFirst, TRUST_CF_CONNECTING_IP: "false" }, {}, fallback, { isEmpty: true });
});
test("rejects unknown geolocation strategies before starting a provider", async () => {
	await expect(serverGeoIp({ GEOLOCATION_STRATEGIES: "geolite2,invalid" })).rejects.toThrow(
		"GEOLOCATION_STRATEGIES",
	);
});
