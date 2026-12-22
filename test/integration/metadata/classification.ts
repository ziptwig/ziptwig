import { deepStrictEqual, equal, ok } from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { withServer } from "../../support/harness/fixtures";
import { interrupted, withReference } from "../../support/harness/reference";
import { type Brand, normalizeProblem } from "../../support/identity";
import { botCases, browserCases, dateCases } from "./classification-corpus";

const apiKey = crypto.randomUUID();
const domain = "go.test";
const destination = "https://dest.test/";
const links = "/rest/v3/short-urls";
const agentSlug = "classify-agents";
const dateSlug = "classify-dates";
const browsers = ["chrome", "edge", "firefox", "safari", "opera", "android_browser"];
const devices = ["android", "ios", "windows", "macos", "linux", "chromeos"];
const forms = ["mobile", "desktop"];
const agents = [...browserCases, ...botCases];

const dateString = z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+00:00$/);
const dateState = z.object({
	meta: z.object({ validSince: dateString.nullable(), validUntil: dateString.nullable() }),
});
const problem = z.looseObject({
	status: z.number(),
	type: z.url(),
	title: z.string(),
	detail: z.string(),
});
const totals = z.object({ total: z.number(), bots: z.number(), nonBots: z.number() });
const visitReport = z.object({
	visits: z.object({
		data: z.array(
			z.object({
				visitedUrl: z.string(),
				redirectUrl: z.string(),
				userAgent: z.string(),
				potentialBot: z.boolean(),
				date: dateString,
			}),
		),
		pagination: z.object({ totalItems: z.number() }),
	}),
});
const linkReport = z.object({
	shortUrls: z.object({ data: z.array(z.object({ shortCode: z.string() })) }),
});

interface ApiResponse {
	status: number;
	type: string | undefined;
	body: unknown;
}

interface Client {
	request(path: string, init?: RequestInit): Promise<Response>;
	api(path: string, method?: string, body?: object): Promise<ApiResponse>;
	success(path: string, method?: string, body?: object): Promise<unknown>;
	name: Brand;
}

interface ClassificationSummary {
	browserCases: number;
	botCases: number;
	deviceCases: number;
	bots: number;
	nonBots: number;
	dateCases: number;
	validDates: number;
	rejectedDates: number;
	dateQueries: number;
}

function client(base: URL, name: Brand): Client {
	async function request(path: string, init?: RequestInit) {
		return fetch(new URL(path, base), {
			...init,
			redirect: "manual",
			proxy: false,
			signal: AbortSignal.any([interrupted.signal, AbortSignal.timeout(5000)]),
		});
	}
	async function api(path: string, method = "GET", body?: object) {
		const label = `${name} ${method} ${path}`;
		const response = await request(path, {
			method,
			headers: {
				Host: domain,
				"X-Api-Key": apiKey,
				...(body && { "Content-Type": "application/json" }),
			},
			body: JSON.stringify(body),
		});
		const status = response.status;
		const type = response.headers.get("Content-Type")?.split(";", 1)[0];
		const text = await response.text();
		equal(
			type,
			status === 200 ? "application/json" : "application/problem+json",
			`${label}: ${status} ${text}`,
		);
		const value: unknown = JSON.parse(text);
		if (status !== 200) equal(problem.parse(value).status, status, `${label}: problem status`);
		return { status, type, body: normalizeProblem(name, type, value) };
	}
	async function success(path: string, method?: string, body?: object) {
		const result = await api(path, method, body);
		if (result.status !== 200)
			throw new Error(
				`${name} ${method ?? "GET"} ${path}: ${result.status} ${JSON.stringify(result.body)}`,
			);
		return result.body;
	}
	return { request, api, success, name };
}

async function collectAgents({ request, success, name }: Client) {
	const path = `${links}/${agentSlug}`;
	const fallback = `${destination}default`;
	const ruleSet = (values: string[], type: "browser" | "device", mode: string) =>
		values.map((matchValue) => ({
			longUrl: `${destination}${matchValue}`,
			conditions: [
				{ type, matchValue },
				{ type: "query-param", matchKey: "mode", matchValue: mode },
			],
		}));
	const targets = new Set([fallback, ...browsers.map((browser) => `${destination}${browser}`)]);
	await success(links, "POST", { customSlug: agentSlug, longUrl: fallback, forwardQuery: false });
	await success(`${path}/redirect-rules`, "POST", {
		redirectRules: [
			...ruleSet(browsers, "browser", "browser"),
			...ruleSet(devices, "device", "device"),
			...ruleSet(forms, "device", "form"),
		],
	});
	const sentAt = Date.now();
	const destinations = new Map<string, string>();
	for (const [index, [caseName, agent]] of agents.entries()) {
		const casePath = `/${agentSlug}?mode=browser&case=${index}`;
		const response = await request(casePath, { headers: { Host: domain, "User-Agent": agent } });
		const location = response.headers.get("Location");
		await response.body?.cancel();
		equal(response.status, 302, `${name} ${caseName}: redirect status`);
		ok(location && targets.has(location), `${name} ${caseName}: unexpected destination ${location}`);
		// The report records the inbound scheme, not the public scheme.
		destinations.set(`http://${domain}${casePath}`, location);
	}
	const deviceVisits: { device: string; form: string }[] = [];
	for (const [index, [caseName, agent]] of browserCases.entries()) {
		async function observe(mode: "device" | "form", values: string[]) {
			const response = await request(`/${agentSlug}?mode=${mode}&case=${index}&no_track=1`, {
				headers: { Host: domain, "User-Agent": agent },
			});
			const location = response.headers.get("Location");
			await response.body?.cancel();
			equal(response.status, 302, `${name} ${caseName}: ${mode} redirect status`);
			ok(location, `${name} ${caseName}: ${mode} missing destination`);
			ok(location.startsWith(destination), `${name} ${caseName}: ${mode} destination ${location}`);
			const result = location.slice(destination.length);
			ok(result === "default" || values.includes(result), `${name} ${caseName}: invalid ${mode}`);
			return result;
		}
		deviceVisits.push({ device: await observe("device", devices), form: await observe("form", forms) });
	}
	async function report(excludeBots = false) {
		const { data, pagination } = visitReport.parse(
			await success(
				`${path}/visits?itemsPerPage=${agents.length}${excludeBots ? "&excludeBots=true" : ""}`,
			),
		).visits;
		equal(pagination.totalItems, data.length, `${name}: all rows returned`);
		const visits = new Map<string, { redirectUrl: string; userAgent: string; potentialBot: boolean }>();
		for (const { visitedUrl, date, ...visit } of data) {
			const parsedDate = Date.parse(date);
			ok(
				parsedDate >= sentAt - 5000 && parsedDate <= Date.now() + 5000,
				`${name}: invalid visit date ${date}`,
			);
			equal(visit.redirectUrl, destinations.get(visitedUrl), `${name} ${visitedUrl}: saved redirect`);
			ok(!visits.has(visitedUrl), `${name}: duplicate visit ${visitedUrl}`);
			visits.set(visitedUrl, visit);
		}
		return visits;
	}
	const visits = await report();
	equal(visits.size, agents.length, `${name}: one persisted visit per redirect`);
	const filtered = await report(true);
	const nonBots = [...visits].filter(([, visit]) => !visit.potentialBot);
	deepStrictEqual(filtered, new Map(nonBots), `${name}: excludeBots report`);
	const total = visits.size;
	const counts = { total, bots: total - nonBots.length, nonBots: nonBots.length };
	const { visitsSummary } = z.object({ visitsSummary: totals }).parse(await success(path));
	deepStrictEqual(visitsSummary, counts, `${name}: visit summary`);
	return {
		visits: agents.map((_, index) => {
			const visit = visits.get(`http://${domain}/${agentSlug}?mode=browser&case=${index}`);
			ok(visit, `${name}: missing visit ${index}`);
			return visit;
		}),
		deviceVisits,
		counts,
	};
}

const queries = [
	["future-start", "startDate", "2099-12-01 first day of next month 12:00 Asia/Kathmandu", false],
	["past-end", "endDate", "2020-W01-1", false],
	["past-start", "startDate", "2020-03-31 +1 month", true],
	["future-end", "endDate", "2099-12-01T04:30:00+05:45", true],
	["epoch-start", "startDate", "1700000000", true],
	["invalid-start", "startDate", "2024-01-01 trailing gibberish", null],
	["invalid-end", "endDate", "2024-01-01 02:15 Europe/Atlantis", null],
] as const;

function observedDate(
	value: string | null,
	witness: (typeof dateCases)[number][2],
	started: number,
	finished: number,
) {
	if (value === null) return null;
	const hour = 3_600_000;
	const day = 24 * hour;
	const seen = Date.parse(value);
	if (witness === "<current-time-plus-one-hour>") {
		// PHP reads bare -1 as a timezone offset applied to the current wall clock.
		const instant = seen - hour;
		if (instant >= Math.floor(started / 1000) * 1000 && instant <= finished) return witness;
	}
	if (witness === "<utc-midnight-minus-17-hours>") {
		// PHP reads +1700 as the offset and 000000 as midnight. Accept either calendar
		// day only if this request itself crosses midnight in UTC.
		const instant = seen + 17 * hour;
		if (instant === Math.floor(started / day) * day || instant === Math.floor(finished / day) * day)
			return witness;
	}
	return value;
}

async function collectDates({ api, success, name }: Client) {
	const path = `${links}/${dateSlug}`;
	const initial = { validSince: "2000-01-01T00:00:00+00:00", validUntil: "2099-12-31T23:59:59+00:00" };
	await success(links, "POST", { customSlug: dateSlug, longUrl: `${destination}dates`, ...initial });
	let prior: z.infer<typeof dateState>["meta"] = dateState.parse(await success(path)).meta;
	deepStrictEqual(prior, initial, `${name}: initial date state`);
	const dates = [];
	for (const [index, [caseName, value, witness]] of dateCases.entries()) {
		const field = index % 2 === 0 ? "validSince" : "validUntil";
		const other = field === "validSince" ? "validUntil" : "validSince";
		const companion: string | null = prior[other] === null ? initial[other] : null;
		const data: Record<string, unknown> = { [field]: value, [other]: companion };
		const started = Date.now();
		const result = await api(path, "PATCH", data);
		const finished = Date.now();
		const persisted = dateState.parse(await success(path)).meta;
		const label = `${name} ${caseName}: ${JSON.stringify(data)}`;
		if (result.status === 200) {
			const observed = dateState.parse(result.body).meta;
			deepStrictEqual(persisted, observed, `${label}: persisted date state`);
			equal(persisted[other], companion, `${label}: companion field`);
			const value = observedDate(persisted[field], witness, started, finished);
			dates.push({ status: result.status, type: result.type, value });
		} else {
			ok(result.status === 400 || result.status === 500, `${label}: unexpected status ${result.status}`);
			deepStrictEqual(persisted, prior, `${label}: rejected write must not change either field`);
			dates.push({ status: result.status, type: result.type, problem: result.body });
		}
		prior = persisted;
	}
	const filters = [];
	for (const [caseName, key, value, included] of queries) {
		const result = await api(`${links}?${new URLSearchParams({ [key]: value })}`);
		const label = `${name} date filter ${caseName}: ${JSON.stringify(value)}`;
		equal(result.status, included === null ? 500 : 200, label);
		if (included === null) filters.push(result);
		else {
			const { shortUrls } = linkReport.parse(result.body);
			const slugs = shortUrls.data.map(({ shortCode }) => shortCode).sort();
			deepStrictEqual(slugs, included ? [agentSlug, dateSlug] : [], label);
			filters.push({ status: result.status, type: result.type, slugs });
		}
	}
	return { dates, filters };
}

async function compareServers(reference: URL, native: URL): Promise<ClassificationSummary> {
	const expected = await collect(reference, "Shlink");
	const actual = await collect(native, "ZipTwig");
	const diff: string[] = [];
	function compare(
		caseName: string,
		input: unknown,
		reference: unknown,
		native: unknown,
		witness = false,
	) {
		if (!isDeepStrictEqual(reference, native)) {
			const [left, right] = witness ? ["fixture", "Shlink"] : ["Shlink", "ZipTwig"];
			diff.push(
				`${caseName} ${JSON.stringify(input)}: ${left} ${JSON.stringify(reference)}; ${right} ${JSON.stringify(native)}`,
			);
		}
	}
	for (const [index, [caseName, agent, witness]] of agents.entries()) {
		const reference = expected.agents.visits[index];
		compare(`agent ${caseName}`, agent, reference, actual.agents.visits[index]);
		if (typeof witness === "string")
			compare(
				`browser witness ${caseName}`,
				agent,
				`${destination}${witness}`,
				reference.redirectUrl,
				true,
			);
		if (typeof witness === "boolean")
			compare(`bot witness ${caseName}`, agent, witness, reference.potentialBot, true);
	}
	for (const [index, [caseName, agent]] of browserCases.entries()) {
		compare(
			`device ${caseName}`,
			agent,
			expected.agents.deviceVisits[index],
			actual.agents.deviceVisits[index],
		);
	}
	for (const [index, [caseName, input, witness]] of dateCases.entries()) {
		const reference = expected.dates.dates[index];
		compare(
			`date ${caseName} ${index % 2 === 0 ? "validSince" : "validUntil"}`,
			input,
			reference,
			actual.dates.dates[index],
		);
		if (typeof witness === "number")
			compare(`date status witness ${caseName}`, input, witness, reference.status, true);
		else if (witness !== undefined)
			compare(`date value witness ${caseName}`, input, witness, reference.value, true);
	}
	for (const [index, [caseName, key, value]] of queries.entries()) {
		compare(
			`date query ${caseName}`,
			{ [key]: value },
			expected.dates.filters[index],
			actual.dates.filters[index],
		);
	}
	if (diff.length) throw new Error(`Classification mismatches (${diff.length}):\n${diff.join("\n")}`);
	const verifiedDates = actual.dates.dates;
	const validDates = verifiedDates.filter((entry) => entry.status === 200).length;
	return {
		browserCases: browserCases.length,
		deviceCases: actual.agents.deviceVisits.length,
		botCases: actual.agents.counts.total,
		bots: actual.agents.counts.bots,
		nonBots: actual.agents.counts.nonBots,
		dateCases: verifiedDates.length,
		validDates,
		rejectedDates: verifiedDates.length - validDates,
		dateQueries: actual.dates.filters.length,
	};
}

async function collect(base: URL, name: Brand) {
	const server = client(base, name);
	return { agents: await collectAgents(server), dates: await collectDates(server) };
}

export async function compareClassification() {
	const dir = await mkdtemp(join(tmpdir(), "ziptwig-classification-"));
	try {
		return await withReference(
			apiKey,
			["-e", "AUTO_RESOLVE_TITLES=false", "-e", "DISABLE_TRACK_PARAM=no_track"],
			(reference) =>
				withServer(
					dir,
					{
						API_KEY: apiKey,
						AUTO_RESOLVE_TITLES: "false",
						DISABLE_TRACK_PARAM: "no_track",
						DEFAULT_ORIGIN: `https://${domain}`,
						HOST: "127.0.0.1",
						PORT: "0",
					},
					(native) => compareServers(reference, native),
				),
		);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

if (import.meta.main) console.info(JSON.stringify(await compareClassification()));
