import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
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
