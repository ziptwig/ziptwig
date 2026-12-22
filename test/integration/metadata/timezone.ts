import { deepStrictEqual, equal, ok } from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { withServer } from "../../support/harness/fixtures";
import { interrupted, withReference } from "../../support/harness/reference";

const timeZone = "America/New_York";
const origin = "https://go.test";
const links = "/rest/v3/short-urls";
const calendar = `${links}/calendar-dates`;
const active = `${links}/calendar-active`;
const destination = "https://dest.test/default";
const selected = "https://dest.test/selected";
const laterFold = "2024-11-03T01:30:00-05:00";
const earlierFold = "2024-11-03T01:30:00-04:00";
const date = z.iso.datetime({ offset: true });
const shortUrl = z.looseObject({
	shortCode: z.string(),
	dateCreated: date,
	meta: z.looseObject({ validSince: date.nullable(), validUntil: date.nullable() }),
});
const pagination = z.looseObject({ totalItems: z.number().int() });
const shortUrlPage = z.object({
	shortUrls: z.object({ data: z.array(shortUrl), pagination }),
});
const visitPage = z.object({
	visits: z.object({ data: z.array(z.looseObject({ date })), pagination }),
});

function fixtureApi(base: URL, apiKey: string, side: "reference" | "native") {
	async function request(path: string, status: number, method = "GET", data?: unknown) {
		const response = await fetch(new URL(path, base), {
			method,
			headers: {
				Host: "go.test",
				"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0",
				...(path.startsWith("/rest/") && { "X-Api-Key": apiKey }),
				...(data !== undefined && { "Content-Type": "application/json" }),
			},
			body: JSON.stringify(data),
			redirect: "manual",
			proxy: false,
			signal: AbortSignal.any([interrupted.signal, AbortSignal.timeout(4500)]),
		});
		if (status !== response.status) {
			await response.body?.cancel();
			equal(response.status, status, `${side}: ${method} ${path}`);
		}
		return response;
	}

	async function api<T>(path: string, schema: z.ZodType<T>, method = "GET", data?: unknown) {
		const response = await request(path, 200, method, data);
		const json: unknown = await response.json();
		equal(response.headers.get("Content-Type")?.split(";", 1)[0], "application/json");
		return schema.parse(json);
	}
	return { request, api };
}

async function collect(base: URL, apiKey: string, side: "reference" | "native", pivot: string) {
	const { request, api } = fixtureApi(base, apiKey, side);
	const observations: unknown[] = [];
	const started = Date.now();
	const offsets = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "longOffset" });
	function checkLiveDate(value: string) {
		const time = Date.parse(value);
		ok(time >= started - 1000 && time <= Date.now() + 1000, `${side}: date outside fixture window`);
		const offset = offsets.formatToParts(time).find((part) => part.type === "timeZoneName")?.value;
		equal(value.slice(-6), offset?.slice(3), `${side}: calendar offset`);
	}

	function stableLink({ dateCreated, ...link }: z.infer<typeof shortUrl>) {
		checkLiveDate(dateCreated);
		return link;
	}

	async function dates(method: "POST" | "PATCH", since: string, until: string, expected: string[]) {
		const data = { validSince: since, validUntil: until };
		const link = await (method === "POST"
			? api(links, shortUrl, method, { ...data, customSlug: "calendar-dates", longUrl: destination })
			: api(calendar, shortUrl, method, data));
		deepStrictEqual([link.meta.validSince, link.meta.validUntil], expected, `${side}: link dates`);
		observations.push(stableLink(link));
	}

	await dates("POST", "2024-03-10 02:30", "2024-07-02T12:34:56-07:00", [
		"2024-03-10T03:30:00-04:00",
		"2024-07-02T15:34:56-04:00",
	]);
	await dates("PATCH", "2024-03-09 12:00 +24 hours", "2024-07-04 12:00 Asia/Kathmandu", [
		"2024-03-10T12:00:00-04:00",
		"2024-07-04T02:15:00-04:00",
	]);
	await dates("PATCH", "2024-11-03 01:30", laterFold, [earlierFold, laterFold]);
	const reloaded = stableLink(await api(calendar, shortUrl));
	equal(reloaded.meta.validSince, earlierFold);
	// The reference stores local wall time, so it loses the second occurrence on reload.
	equal(reloaded.meta.validUntil, side === "reference" ? earlierFold : laterFold);
	const { validUntil: _foldException, ...stableMeta } = reloaded.meta;
	observations.push({ ...reloaded, meta: stableMeta });

	observations.push(
		stableLink(
			await api(links, shortUrl, "POST", {
				customSlug: "calendar-active",
				longUrl: destination,
			}),
		),
	);
	const rules = {
		redirectRules: [
			{ longUrl: selected, conditions: [{ type: "before-date", matchValue: `${pivot} +5 minutes` }] },
		],
	};
	observations.push(
		await api(
			`${active}/redirect-rules`,
			z.looseObject({ redirectRules: z.array(z.unknown()) }),
			"PATCH",
			rules,
		),
	);
	const redirect = await request("/calendar-active", 302);
	await redirect.body?.cancel();
	equal(redirect.headers.get("Location"), selected, `${side}: relative local rule`);
	const orphan = await request("/calendar-unknown", 404);
	await orphan.body?.cancel();

	for (const [value, count] of [
		[pivot, 0],
		[`${pivot}Z`, 1],
	] as const) {
		const query = new URLSearchParams({ startDate: value, searchTerm: "calendar-active" });
		const { shortUrls } = await api(`${links}?${query}`, shortUrlPage);
		equal(shortUrls.pagination.totalItems, count, `${side}: creation-date filter`);
		equal(shortUrls.data.length, count);
		observations.push({ ...shortUrls, data: shortUrls.data.map(stableLink) });
	}
	for (const [path, name, value, count] of [
		[`${active}/visits`, "startDate", pivot, 0],
		[`${active}/visits`, "startDate", `${pivot}Z`, 1],
		[`${active}/visits`, "endDate", pivot, 1],
		["/rest/v3/visits/orphan", "endDate", pivot, 1],
	] as const) {
		const filter = new URLSearchParams({ [name]: value });
		const { visits } = await api(`${path}?${filter}`, visitPage);
		equal(visits.pagination.totalItems, count, `${side}: visit-date filter`);
		equal(visits.data.length, count);
		observations.push({
			...visits,
			data: visits.data.map(({ date, ...visit }) => {
				checkLiveDate(date);
				return visit;
			}),
		});
	}
	return observations;
}

interface TransitionProfile {
	timeZone: string;
	input: readonly [since: string, until: string];
	dates: readonly [since: string, until: string];
	reloadedSince?: string;
}

const transitionProfiles: readonly TransitionProfile[] = [
	{
		timeZone: "Australia/Lord_Howe",
		input: ["2024-04-07 01:45 Australia/Lord_Howe", "2024-10-06 02:15"],
		dates: ["2024-04-07T01:45:00+11:00", "2024-10-06T02:45:00+11:00"],
		reloadedSince: "2024-04-07T01:45:00+10:30",
	},
	{
		timeZone: "Asia/Kathmandu",
		input: ["1985-12-31 23:55", "1986-01-01 00:05"],
		dates: ["1985-12-31T23:55:00+05:30", "1986-01-01T00:20:00+05:45"],
	},
	{
		timeZone: "Pacific/Apia",
		input: ["2011-12-29 12:00", "2011-12-30 12:00"],
		dates: ["2011-12-29T12:00:00-10:00", "2011-12-31T12:00:00+14:00"],
	},
];

async function collectTransition(
	base: URL,
	apiKey: string,
	side: "reference" | "native",
	profile: TransitionProfile,
) {
	const { api } = fixtureApi(base, apiKey, side);
	const [validSince, validUntil] = profile.input;
	const created = await api(links, shortUrl, "POST", {
		validSince,
		validUntil,
		customSlug: "calendar-dates",
		longUrl: destination,
	});
	const dates = [created.meta.validSince, created.meta.validUntil];
	deepStrictEqual(dates, profile.dates, `${side}: ${profile.timeZone} transition dates`);
	const reloaded = await api(calendar, shortUrl);
	// A repeated local time can select a different occurrence after reference storage.
	const expectedSince = (side === "reference" ? profile.reloadedSince : undefined) ?? profile.dates[0];
	equal(reloaded.meta.validSince, expectedSince, `${side}: ${profile.timeZone} reloaded since`);
	equal(reloaded.meta.validUntil, profile.dates[1], `${side}: ${profile.timeZone} reloaded until`);
	return [dates, profile.reloadedSince ? [reloaded.meta.validUntil] : reloaded.meta];
}

export async function compareTimezone() {
	const dir = await mkdtemp(join(await realpath(tmpdir()), "ziptwig-timezone-"));
	const apiKey = crypto.randomUUID();
	const common = {
		AUTO_RESOLVE_TITLES: "false",
		DISABLE_IP_TRACKING: "true",
		TRACK_ORPHAN_VISITS: "true",
	};
	try {
		async function compareInZone(
			zone: string,
			observe: (base: URL, side: "reference" | "native") => Promise<unknown[]>,
		) {
			const env = { ...common, TIMEZONE: zone };
			const options = Object.entries({ ...env, SKIP_INITIAL_GEOLITE_DOWNLOAD: "true" }).flatMap(
				([name, value]) => ["-e", `${name}=${value}`],
			);
			return withReference(apiKey, options, async (reference) =>
				withServer(
					dir,
					{
						...env,
						TZ: "Asia/Tokyo",
						API_KEY: apiKey,
						DEFAULT_ORIGIN: origin,
						HOST: "127.0.0.1",
						PORT: "0",
						SQLITE_PATH: ":memory:",
					},
					async (native) => {
						const expected = await observe(reference, "reference");
						const actual = await observe(native, "native");
						deepStrictEqual(actual, expected, `Configured calendar HTTP observations: ${zone}`);
						return actual.length;
					},
				),
			);
		}
		// Earlier than now in UTC, later than now in New York in both seasons.
		const pivot = new Date(Date.now() - 2 * 3600_000).toISOString().slice(0, 19);
		let observations = await compareInZone(timeZone, (base, side) => collect(base, apiKey, side, pivot));
		for (const profile of transitionProfiles) {
			observations += await compareInZone(profile.timeZone, (base, side) =>
				collectTransition(base, apiKey, side, profile),
			);
		}
		return {
			timeZone,
			observations,
			exception: "reference-ambiguous-wall-time-reload",
			transitionProfiles: transitionProfiles.map((profile) => profile.timeZone),
		};
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

if (import.meta.main) console.log(JSON.stringify(await compareTimezone(), null, 2));
