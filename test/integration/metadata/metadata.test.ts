import { expect, it } from "bun:test";
import { loadGeoIp } from "../../../src/infrastructure/bun/visits/geo-ip";
import { createTestClient } from "../../support/client";
import { readVisits } from "../../support/responses";

const { api, request, visit } = createTestClient();

// Synthetic MMDB with IPv4 and IPv6 records for documentation-only addresses.
const database = new URL("../../support/fixtures/metadata.mmdb", import.meta.url);

it("classifies crawler traffic like Shlink without counting ordinary user agents as bots", async () => {
	const slug = "crawler-metadata";
	expect(
		(await api("/short-urls", "POST", { customSlug: slug, longUrl: "https://dest.test/" })).status,
	).toBe(200);
	const agents = {
		"": false,
		"Mozilla/5.0": false,
		"MyTestAgent/1.2": false,
		"Instagram 375.0.0.0.86": false,
		"Deno/2.1.0": false,
		"cf-facebook": true,
		"centuryb.o.t9[at]gmail.com": true,
		"centuryb.o.t9agmailXcom": false,
		"curl/8.5.0": true,
		"Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)": true,
		"OAI-SearchBot": true,
	};
	for (const agent of Object.keys(agents)) {
		expect((await visit(`/${slug}`, { "User-Agent": agent })).status).toBe(302);
	}
	const visits = await readVisits(await api(`/short-urls/${slug}/visits`));
	const flags = Object.fromEntries(
		visits.data.map(({ userAgent, potentialBot }) => [userAgent, potentialBot]),
	);
	expect(flags).toEqual(agents);
	expect(await (await api(`/short-urls/${slug}`)).json()).toMatchObject({
		visitsSummary: { total: 11, bots: 5, nonBots: 6 },
	});
});

it("routes by the supported browser and device, not browser compatibility tokens", async () => {
	const slug = "browser-and-device";
	const fallback = "https://dest.test/default";
	const expected = "https://dest.test/selected";
	expect((await api("/short-urls", "POST", { customSlug: slug, longUrl: fallback })).status).toBe(200);
	const rule = (type: "browser" | "device", matchValue: string) => ({
		type,
		matchValue,
	});
	const configure = (type: "browser" | "device", value: string) =>
		api(`/short-urls/${slug}/redirect-rules`, "PATCH", {
			redirectRules: [{ longUrl: expected, conditions: [rule(type, value)] }],
		});
	const chromium = "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
	const phone = "Mozilla/5.0 (Windows Phone 10.0; Android 6.0.1; Microsoft; Lumia 950 XL)";
	const headset = "Mozilla/5.0 (Linux; Android 12; Quest 3)";
	expect((await configure("browser", "chrome")).status).toBe(200);
	expect(
		(await visit(`/${slug}`, { "User-Agent": `${headset} ${chromium} OculusBrowser/33.0` })).headers.get(
			"Location",
		),
	).toBe(fallback);
	expect(
		(await visit(`/${slug}`, { "User-Agent": `${headset} ${chromium}` })).headers.get("Location"),
	).toBe(expected);
	expect((await configure("device", "mobile")).status).toBe(200);
	expect(
		(await visit(`/${slug}`, { "User-Agent": `${phone} ${chromium} Edge/15.15063` })).headers.get(
			"Location",
		),
	).toBe(fallback);
	expect(
		(await visit(`/${slug}`, { "User-Agent": `${headset} ${chromium}` })).headers.get("Location"),
	).toBe(expected);
});

it("detects crawlers beyond the saved header without inventing an end of the user agent", async () => {
	const slug = "crawler-header-length";
	expect(
		(await api("/short-urls", "POST", { customSlug: slug, longUrl: "https://dest.test/" })).status,
	).toBe(200);
	const cases = [
		{ agent: `${"q".repeat(2050)} Googlebot`, stored: "q".repeat(512), bot: true },
		{ agent: `${"q".repeat(2039)}DebugBear user`, stored: "q".repeat(512), bot: false },
		{
			agent: "\xc2\xa0Amazon Simple Notification Service Agent\xc2\xa0",
			stored: "\u00a0Amazon Simple Notification Service Agent\u00a0",
			bot: false,
		},
	];
	for (const [index, { agent }] of cases.entries()) {
		expect((await visit(`/${slug}?case=${index}`, { "User-Agent": agent })).status).toBe(302);
	}
	const { data } = await readVisits(await api(`/short-urls/${slug}/visits`));
	expect(data.toSorted((a, b) => a.visitedUrl.localeCompare(b.visitedUrl))).toMatchObject(
		cases.map(({ stored, bot }) => ({ userAgent: stored, potentialBot: bot })),
	);
});

it("reports UTF-8 header bytes within the upstream limit and keeps a split sequence JSON-safe", async () => {
	const slug = "utf8-visitor-headers";
	expect(
		(await api("/short-urls", "POST", { customSlug: slug, longUrl: "https://dest.test/" })).status,
	).toBe(200);
	const referer = `https://source.test/${"\xc3\xa9".repeat(501)}XYtail`;
	await visit(`/${slug}?case=1`, { "User-Agent": `${"\xc3\xa9".repeat(255)}XYtail`, Referer: referer });
	await visit(`/${slug}?case=2`, { "User-Agent": `${"q".repeat(511)}\xc3\xa9` });
	const { data } = await readVisits(await api(`/short-urls/${slug}/visits`));
	expect(data.toSorted((a, b) => a.visitedUrl.localeCompare(b.visitedUrl))).toMatchObject([
		{ userAgent: `${"é".repeat(255)}XY`, referer: `https://source.test/${"é".repeat(501)}XY` },
		{ userAgent: `${"q".repeat(511)}�`, referer: "" },
	]);
});

it("honors PHP-style tracking opt-outs without suppressing unrelated query keys", async () => {
	const slug = "tracking-opt-out";
	expect(
		(await api("/short-urls", "POST", { customSlug: slug, longUrl: "https://dest.test/" })).status,
	).toBe(200);
	for (const query of [
		"no_track",
		"no_track[]=1",
		"no.track=1",
		"no%5Btrack=1",
		"no_track%00x=1",
		"no_track_2=1",
	]) {
		const response = await request(
			`/${slug}?${query}`,
			{ redirect: "manual" },
			{ DISABLE_TRACK_PARAM: "no_track" },
		);
		expect(response.status).toBe(302);
	}
	const { data } = await readVisits(await api(`/short-urls/${slug}/visits`));
	expect(data.map(({ visitedUrl }) => visitedUrl)).toEqual([`https://go.test/${slug}?no_track_2=1`]);
});

it("uses the same geolocation for redirect conditions and the visit report", async () => {
	const slug = "located-visit";
	const longUrl = "https://dest.test/default";
	const localUrl = "https://dest.test/local";
	expect((await api("/short-urls", "POST", { customSlug: slug, longUrl })).status).toBe(200);
	expect(
		(
			await api(`/short-urls/${slug}/redirect-rules`, "POST", {
				redirectRules: [
					{
						longUrl: localUrl,
						conditions: [
							{ type: "geolocation-country-code", matchValue: "CA" },
							{ type: "geolocation-city-name", matchValue: "Montréal" },
						],
					},
				],
			})
		).status,
	).toBe(200);

	const locate = await loadGeoIp(database);
	const headers = { "CF-Connecting-IP": "203.0.113.7", "X-Forwarded-For": "198.51.100.1" };
	const response = await request(`/${slug}`, {
		cf: locate(new Request("https://go.test", { headers })),
		redirect: "manual",
	});
	expect(response.headers.get("Location")).toBe(localUrl);
	expect(await (await api(`/short-urls/${slug}/visits`)).json()).toMatchObject({
		visits: {
			data: [
				{
					redirectUrl: localUrl,
					visitLocation: {
						countryCode: "CA",
						countryName: "Canada (fixture)",
						regionName: "Quebec",
						cityName: "Montréal",
						latitude: 45.5019,
						longitude: -73.5674,
						timezone: "America/Toronto",
						isEmpty: false,
					},
				},
			],
		},
	});
});

it("matches Cloudflare coordinate normalization using only trusted provider fields", async () => {
	const slug = "normalized-coordinates";
	expect(
		(await api("/short-urls", "POST", { customSlug: slug, longUrl: "https://dest.test/" })).status,
	).toBe(200);
	const cases = [
		{
			cf: { country: "CA", city: "Montréal", latitude: "99", longitude: "-181" },
			location: {
				countryCode: "CA",
				countryName: "Canada",
				cityName: "Montréal",
				latitude: 90,
				longitude: -180,
			},
		},
		{
			cf: { country: "AA" },
			location: { countryCode: "AA", countryName: "AA", isEmpty: false },
		},
		{
			cf: { country: "T1", city: "Tor", latitude: "0x10", longitude: "1e999" },
			location: { countryCode: "", countryName: "", cityName: "Tor", latitude: 0, longitude: 180 },
		},
		{
			cf: { country: "ca", city: "Invalid" },
			location: { countryCode: "", cityName: "", isEmpty: true },
		},
		{
			cf: undefined,
			location: { countryCode: "", cityName: "", isEmpty: true },
		},
	];
	for (const [index, { cf }] of cases.entries()) {
		const response = await request(`/${slug}?case=${index}`, {
			cf,
			headers: { "CF-IPCountry": "GB", "CF-IPCity": "Spoofed", "X-Forwarded-For": "203.0.113.7" },
			redirect: "manual",
		});
		expect(response.status).toBe(302);
	}
	const { data } = await readVisits(await api(`/short-urls/${slug}/visits`));
	expect(data.toSorted((a, b) => a.visitedUrl.localeCompare(b.visitedUrl))).toMatchObject(
		cases.map(({ location }) => ({ visitLocation: location })),
	);
});
