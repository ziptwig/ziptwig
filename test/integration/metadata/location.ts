import { equal, ok } from "node:assert/strict";
import { chmod, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { withServer } from "../../support/harness/fixtures";
import { interrupted, withReference } from "../../support/harness/reference";
import { geoCases, type LocationKey, locations } from "./location-corpus";

const databaseUrl =
	"https://raw.githubusercontent.com/maxmind/MaxMind-DB/139cf97d91ce0580741f7466a7eb34acc83ae940/test-data/GeoIP2-City-Test.mmdb";
const checksum = "1394af009121820d43b620fea19fc4b6f09141698091c00f70f225a982389035";
const apiKey = crypto.randomUUID();
const slug = "located";
const origin = "https://go.test";
const fallback = "https://dest.test/default";
const emptyLocation = {
	countryCode: "",
	countryName: "",
	regionName: "",
	cityName: "",
	latitude: 0,
	longitude: 0,
	timezone: "",
	isEmpty: true,
};

function cityTarget(countryCode: string, cityName: string) {
	return `https://dest.test/city/${countryCode}/${encodeURIComponent(cityName)}`;
}

function target(key: LocationKey | null) {
	if (key === null) return fallback;
	const { cityName, countryCode } = locations[key];
	if (!countryCode) return fallback;
	return cityName ? cityTarget(countryCode, cityName) : `https://dest.test/country/${countryCode}`;
}

const cityRules = new Map(
	Object.values(locations).flatMap(({ countryCode, cityName }) =>
		cityName
			? ([
					[
						`${countryCode}/${cityName}`,
						{
							longUrl: cityTarget(countryCode, cityName),
							conditions: [
								{ type: "geolocation-country-code", matchValue: countryCode },
								{ type: "geolocation-city-name", matchValue: cityName.toLowerCase() },
							],
						},
					],
				] as const)
			: [],
	),
);
const countryCodes = new Set(
	Object.values(locations)
		.map(({ countryCode }) => countryCode)
		.filter(Boolean),
);

interface LocationSummary {
	requests: number;
	ipv4Inputs: number;
	ipv6Inputs: number;
	cityRedirects: number;
	countryRedirects: number;
	misses: number;
	reports: number;
	optedOut: number;
}
const visitReport = z.object({
	visits: z.object({
		data: z.array(
			z.object({
				visitedUrl: z.string(),
				redirectUrl: z.string(),
				visitLocation: z.object({
					countryCode: z.string(),
					countryName: z.string(),
					regionName: z.string(),
					cityName: z.string(),
					latitude: z.number(),
					longitude: z.number(),
					timezone: z.string(),
					isEmpty: z.boolean(),
				}),
			}),
		),
		pagination: z.object({ totalItems: z.number() }),
	}),
});

async function collect(base: URL, name: string) {
	const api = `/rest/v3/short-urls/${slug}`;
	const send = (path: string, init: RequestInit) =>
		fetch(new URL(path, base), {
			...init,
			redirect: "manual",
			proxy: false,
			signal: AbortSignal.any([interrupted.signal, AbortSignal.timeout(5000)]),
		});
	async function request(path: string, body?: object) {
		const response = await send(path, {
			method: body === undefined ? "GET" : "POST",
			headers: {
				Host: "go.test",
				"X-Api-Key": apiKey,
				...(body && { "Content-Type": "application/json" }),
			},
			body: JSON.stringify(body),
		});
		const text = await response.text();
		if (response.status !== 200) throw new Error(`${name} ${path}: ${response.status} ${text}`);
		equal(
			response.headers.get("Content-Type")?.split(";", 1)[0],
			"application/json",
			`${name} ${path}: media type`,
		);
		return text;
	}
	await request("/rest/v3/short-urls", { customSlug: slug, longUrl: fallback, forwardQuery: false });
	await request(`${api}/redirect-rules`, {
		redirectRules: [
			{
				longUrl: "https://dest.test/wrong-country",
				conditions: [
					{ type: "geolocation-country-code", matchValue: "CA" },
					{ type: "geolocation-city-name", matchValue: "Boxford" },
				],
			},
			{
				longUrl: "https://dest.test/partial-city",
				conditions: [
					{ type: "geolocation-country-code", matchValue: "US" },
					{ type: "geolocation-city-name", matchValue: "San" },
				],
			},
			...cityRules.values(),
			...[...countryCodes].map((countryCode) => ({
				longUrl: `https://dest.test/country/${countryCode}`,
				conditions: [{ type: "geolocation-country-code", matchValue: countryCode }],
			})),
		],
	});
	const destinations = new Map<string, string | null>();
	for (const [label, address, , noTrack] of geoCases) {
		const query = `case=${label}${noTrack ? "&no_track=1" : ""}`;
		const casePath = `/${slug}?${query}`;
		const response = await send(casePath, {
			headers: {
				Host: "go.test",
				"CF-Connecting-IP": address,
				// A conflicting address that matches a different rule must not win.
				"X-Forwarded-For": "214.0.1.1",
			},
		});
		destinations.set(`http://go.test${casePath}`, response.headers.get("Location"));
		await response.body?.cancel();
		equal(response.status, 302, `${name} ${label} (${address}): redirect status`);
	}
	const response = await request(`${api}/visits?itemsPerPage=${geoCases.length}`);
	const { data, pagination } = visitReport.parse(JSON.parse(response)).visits;
	equal(pagination.totalItems, data.length, `${name}: all rows returned`);
	const reports = new Map(data.map(({ visitedUrl, ...report }) => [visitedUrl, report]));
	equal(reports.size, data.length, `${name}: one report per recorded visit`);
	for (const visitedUrl of reports.keys())
		ok(destinations.has(visitedUrl), `${name}: unexpected visit ${visitedUrl}`);
	return { destinations, reports };
}

async function compareServers(reference: URL, native: URL): Promise<LocationSummary> {
	const expected = await collect(reference, "Shlink");
	const actual = await collect(native, "ZipTwig");
	const diffs: string[] = [];
	let ipv4Inputs = 0;
	let cityRedirects = 0;
	let countryRedirects = 0;
	let misses = 0;
	let optedOut = 0;
	for (const [label, address, key, noTrack] of geoCases) {
		// Reports preserve the request scheme, not the configured public short-URL scheme.
		const visitedUrl = `http://go.test/${slug}?case=${label}${noTrack ? "&no_track=1" : ""}`;
		const redirectUrl = target(key);
		const fixture = {
			redirect: redirectUrl,
			visit: noTrack
				? undefined
				: { redirectUrl, visitLocation: key === null ? emptyLocation : locations[key] },
		};
		const shlink = {
			redirect: expected.destinations.get(visitedUrl),
			visit: expected.reports.get(visitedUrl),
		};
		const ziptwig = {
			redirect: actual.destinations.get(visitedUrl),
			visit: actual.reports.get(visitedUrl),
		};
		if (!isDeepStrictEqual(shlink, ziptwig) || !isDeepStrictEqual(fixture, shlink)) {
			diffs.push(
				`${label} (${address}): fixture ${JSON.stringify(fixture)}; Shlink ${JSON.stringify(shlink)}; ZipTwig ${JSON.stringify(ziptwig)}`,
			);
		}
		if (!address.includes(":")) ipv4Inputs++;
		if (ziptwig.redirect === fallback) misses++;
		else if (ziptwig.redirect?.startsWith("https://dest.test/city/")) cityRedirects++;
		else countryRedirects++;
		if (ziptwig.visit === undefined) optedOut++;
	}
	if (diffs.length) throw new Error(`GeoIP mismatches (${diffs.length}):\n${diffs.join("\n")}`);
	return {
		requests: actual.destinations.size,
		ipv4Inputs,
		ipv6Inputs: actual.destinations.size - ipv4Inputs,
		cityRedirects,
		countryRedirects,
		misses,
		reports: actual.reports.size,
		optedOut,
	};
}

export async function compareLocation() {
	const response = await fetch(databaseUrl, {
		redirect: "error",
		proxy: false,
		signal: AbortSignal.any([interrupted.signal, AbortSignal.timeout(10_000)]),
	});
	if (!response.ok) throw new Error(`MaxMind fixture download failed: ${response.status}`);
	const database = await response.arrayBuffer();
	equal(Bun.CryptoHasher.hash("sha256", database, "hex"), checksum, "MaxMind fixture SHA-256");

	const dir = await mkdtemp(join(tmpdir(), "ziptwig-geoip-"));
	try {
		let summary: LocationSummary | undefined;
		const path = join(dir, "GeoLite2-City.mmdb");
		await Bun.write(path, database);
		await chmod(path, 0o644);
		await withReference(
			apiKey,
			[
				"--mount",
				`type=bind,source=${path},target=/etc/shlink/data/GeoLite2-City.mmdb,readonly`,
				"-e",
				"AUTO_RESOLVE_TITLES=false",
				// Explicitly enable the mounted database without a download credential.
				"-e",
				"GEOLOCATION_STRATEGIES=geolite2",
				"-e",
				"SKIP_INITIAL_GEOLITE_DOWNLOAD=true",
				"-e",
				"TRUSTED_PROXIES=1",
				"-e",
				"DISABLE_TRACK_PARAM=no_track",
			],
			async (reference) => {
				await withServer(
					dir,
					{
						API_KEY: apiKey,
						AUTO_RESOLVE_TITLES: "false",
						DEFAULT_ORIGIN: origin,
						DISABLE_TRACK_PARAM: "no_track",
						GEOLITE_DB_PATH: path,
						HOST: "127.0.0.1",
						PORT: "0",
						// Only the isolated loopback fixture supplies the synthetic connecting address.
						TRUST_CF_CONNECTING_IP: "true",
					},
					async (native) => {
						summary = await compareServers(reference, native);
					},
				);
			},
		);
		ok(summary, "GeoIP comparison did not run");
		return summary;
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

if (import.meta.main) console.info(JSON.stringify(await compareLocation()));
