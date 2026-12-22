import { deepStrictEqual, equal } from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { withServer } from "../../support/harness/fixtures";
import { interrupted, withReference } from "../../support/harness/reference";

const domain = "go.test";
const origin = `https://${domain}`;
const scopedDomain = "links.test";
const destination = "https://dest.test/root/?src=stored#section";
const regularFallback = "https://dest.test/regular";
const invalidFallback = "https://dest.test/invalid";
const profileDefaults = { basePath: "", multi: false, trailing: false, allowAll: false };
const profiles = [
	{ ...profileDefaults, name: "default", mode: "default", status: 301, agents: "*" },
	{ ...profileDefaults, name: "append", mode: "append", status: 308, agents: "One, Two , , Three" },
	{
		...profileDefaults,
		name: "ignore",
		mode: "ignore",
		status: 307,
		agents: "One, Two",
		trailing: true,
		allowAll: true,
	},
	{ ...profileDefaults, name: "multi-segment", mode: "append", status: 302, agents: "*", multi: true },
	{
		...profileDefaults,
		name: "mounted-suffix",
		mode: "append",
		status: 308,
		agents: "One, Two",
		basePath: "/go",
		allowAll: true,
	},
] as const;

type Profile = (typeof profiles)[number];
type RequestOptions = { method?: string; data?: unknown; host?: string; outside?: boolean };
const linkResult = z.object({ shortCode: z.string(), shortUrl: z.url(), longUrl: z.string() });
const visitReport = z.object({
	visits: z.object({
		data: z.array(z.object({ visitedUrl: z.url(), redirectUrl: z.string().nullable() })),
		pagination: z.object({ totalItems: z.number().int() }),
	}),
});

async function collect(base: URL, profile: Profile, apiKey: string, side: "reference" | "binary") {
	const { name, mode, basePath, multi, status } = profile;
	const observations: unknown[] = [];
	const differences: string[] = [];
	const visitCounts: Record<string, number> = {};
	async function request(path: string, options: RequestOptions = {}) {
		const { method = "GET", data, host = domain, outside = false } = options;
		const headers = new Headers({ Host: host, "User-Agent": "ZipTwig-Path-Fixture/1.0" });
		if (path.startsWith("/rest/")) headers.set("X-Api-Key", apiKey);
		if (data !== undefined) headers.set("Content-Type", "application/json");
		return fetch(new URL(`${outside ? "" : basePath}${path}`, base), {
			method,
			headers,
			body: JSON.stringify(data),
			redirect: "manual",
			proxy: false,
			signal: AbortSignal.any([interrupted.signal, AbortSignal.timeout(4500)]),
		});
	}

	async function api<T>(path: string, schema: z.ZodType<T>, options?: RequestOptions) {
		const response = await request(`/rest/v3${path}`, options);
		const content = await response.text();
		equal(response.status, 200, `${side} ${name}: ${path}: ${content}`);
		equal(response.headers.get("content-type")?.split(";", 1)[0], "application/json");
		const value: unknown = JSON.parse(content);
		return schema.parse(value);
	}

	async function create(customSlug: string, longUrl = destination, options = {}) {
		const result = await api("/short-urls", linkResult, {
			method: "POST",
			data: { customSlug, longUrl, ...options },
		});
		equal(result.shortCode, customSlug, `${side} ${name}: fixture slug`);
		equal(result.longUrl, longUrl, `${side} ${name}: fixture destination`);
		observations.push({ create: result });
	}

	async function read(path: string, options?: RequestOptions) {
		const response = await request(path, options);
		const media = response.headers.get("content-type")?.split(";", 1)[0] ?? null;
		const result = {
			status: response.status,
			location: response.headers.get("location"),
			cache: response.headers.get("cache-control"),
			media,
		};
		if (media === "image/gif") {
			const bytes = new Uint8Array(await response.arrayBuffer());
			equal(new TextDecoder().decode(bytes.subarray(0, 6)), "GIF89a", `${side} ${name}: ${path}`);
			return { ...result, bytes: Array.from(bytes) };
		}
		if (media === "text/plain") return { ...result, body: await response.text() };
		await response.body?.cancel();
		return result;
	}

	async function observe(path: string, options?: RequestOptions) {
		observations.push({ path, host: options?.host ?? domain, response: await read(path, options) });
	}

	const permanent = status === 301 || status === 308;
	const cached = (location: string) => ({
		status,
		location,
		cache: permanent ? "public,max-age=73" : null,
		media: null,
	});
	const unavailable = { status: 404, location: null, cache: null, media: "text/html" };
	async function difference(
		id: string,
		path: string,
		reference: object,
		binary: object,
		options?: RequestOptions,
	) {
		deepStrictEqual(
			await read(path, options),
			side === "reference" ? reference : binary,
			`${name}: ${side} ${id}`,
		);
		differences.push(id);
	}

	await create("page", destination, { crawlable: true });
	await create("bare", "https://dest.test", { crawlable: true, forwardQuery: false });
	await create("cap", "https://dest.test/limited", { maxVisits: 1 });
	await create("disabled", "https://dest.test/disabled", {
		validSince: "2100-01-01T00:00:00Z",
		crawlable: true,
	});
	if (multi) {
		await create("page/child", "https://dest.test/child");
		await create("page", "https://dest.test/disabled-host", {
			domain: scopedDomain,
			validSince: "2100-01-01T00:00:00Z",
		});
	}
	const rule = {
		longUrl: "https://dest.test/rule?src=stored#rule",
		conditions: [{ type: "query-param", matchKey: "route", matchValue: "rule" }],
	};
	const ruleOutcome = await api(
		"/short-urls/page/redirect-rules",
		z.object({ redirectRules: z.array(z.object({ longUrl: z.string() })) }),
		{
			method: "POST",
			data: { redirectRules: [rule] },
		},
	);
	deepStrictEqual(
		ruleOutcome.redirectRules,
		[{ longUrl: rule.longUrl }],
		`${side} ${name}: installed rule`,
	);

	for (const path of ["/page", "/page/track", "/unlisted/track", "/disabled", "/robots.txt"])
		await observe(path);
	if (basePath) {
		// The reference consults the leading raw URI segment even when it is the mount.
		await create("mounted-only", "https://dest.test/mounted");
		await difference(
			"mounted-extra-path-relative-to-base",
			"/mounted-only/child",
			unavailable,
			cached("https://dest.test/mounted/child"),
		);
		await difference(
			"mounted-extra-path-not-exposed-outside-base",
			"/mounted-only/child",
			cached("https://dest.test/mounted/child"),
			{ ...unavailable, media: null },
			{ outside: true },
		);
	} else {
		for (const path of [
			"/page/",
			"/page//asset%2Fname/?src=new&no_track=1",
			"/page/extra?route=rule&src=new",
			"/bare//other.test?ignored=value",
			"/page/deep/track",
		])
			await observe(path);
	}
	if (multi) {
		await observe("/page/child");
		await observe("/page/child/leaf");
		await observe("/PAGE/child/leaf", { host: scopedDomain });
		await observe("/page/child/track");
	}
	const cap = basePath || mode === "default" ? "/cap" : "/cap/asset";
	await observe(cap);
	await observe(cap);

	async function visits(code: string) {
		const { visits } = await api(`/short-urls/${encodeURIComponent(code)}/visits`, visitReport);
		equal(visits.pagination.totalItems, visits.data.length, `${side} ${name}: ${code} visit count`);
		// Several visits can share a timestamp; their order is not part of this test.
		return visits.data.sort((a, b) => a.visitedUrl.localeCompare(b.visitedUrl));
	}
	for (const code of multi ? ["page", "page/child", "cap"] : ["page", "cap"]) {
		const data = await visits(code);
		if (code === "cap") equal(data.length, 1, `${side} ${name}: visit limit`);
		visitCounts[code] = data.length;
		observations.push({ code, visits: data });
	}

	if (name === "append") {
		await create("body-guard", "https://dest.test/linked");
		const put = { method: "PUT", data: { private: "synthetic-body" } };
		await difference(
			"no-body-forwarding-linked-suffix",
			"/body-guard/path",
			cached("https://dest.test/linked/path"),
			unavailable,
			put,
		);
		await difference(
			"no-body-forwarding-orphan-fallback",
			"/missing-body",
			cached(regularFallback),
			unavailable,
			put,
		);
		equal(
			(await visits("body-guard")).length,
			side === "reference" ? 1 : 0,
			`${side}: linked body visit count`,
		);
	}
	return { observations, differences, visitCounts };
}

export async function comparePaths() {
	const dir = await mkdtemp(join(await realpath(tmpdir()), "ziptwig-paths-"));
	const configurations: {
		name: string;
		observations: number;
		differences: string[];
		linkedVisits: Record<string, number>;
	}[] = [];
	try {
		for (const profile of profiles) {
			const apiKey = crypto.randomUUID();
			const settings = {
				BASE_PATH: profile.basePath,
				REDIRECT_EXTRA_PATH_MODE: profile.mode,
				REDIRECT_STATUS_CODE: String(profile.status),
				REDIRECT_CACHE_VISIBILITY: profile.name === "default" ? "private" : "public",
				REDIRECT_CACHE_LIFETIME: "73",
				MULTI_SEGMENT_SLUGS_ENABLED: String(profile.multi),
				SHORT_URL_MODE: profile.multi ? "loose" : "strict",
				SHORT_URL_TRAILING_SLASH: String(profile.trailing),
				ROBOTS_ALLOW_ALL_SHORT_URLS: String(profile.allowAll),
				ROBOTS_USER_AGENTS: profile.agents,
				DEFAULT_INVALID_SHORT_URL_REDIRECT: profile.basePath ? "" : invalidFallback,
				DEFAULT_REGULAR_404_REDIRECT: profile.name === "append" ? regularFallback : "",
				DISABLE_TRACK_PARAM: "no_track",
				AUTO_RESOLVE_TITLES: "false",
			};
			const referenceSettings = {
				...settings,
				MERCURE_ENABLED: "false",
				SKIP_INITIAL_GEOLITE_DOWNLOAD: "true",
			};
			const dockerOptions = Object.entries(referenceSettings)
				.filter(([, value]) => value !== "")
				.flatMap(([name, value]) => ["-e", `${name}=${value}`]);
			await withReference(apiKey, dockerOptions, async (reference) => {
				const expected = await collect(reference, profile, apiKey, "reference");
				await withServer(
					dir,
					{
						...settings,
						HOST: "127.0.0.1",
						PORT: "0",
						SQLITE_PATH: ":memory:",
						DEFAULT_ORIGIN: origin,
						API_KEY: apiKey,
					},
					async (binary) => {
						const actual = await collect(binary, profile, apiKey, "binary");
						deepStrictEqual(
							actual.observations,
							expected.observations,
							`${profile.name}: path and visit observations`,
						);
						deepStrictEqual(
							actual.differences,
							expected.differences,
							`${profile.name}: asserted intentional differences`,
						);
						configurations.push({
							name: profile.name,
							observations: actual.observations.length,
							differences: actual.differences,
							linkedVisits: actual.visitCounts,
						});
					},
				);
			});
		}
		return { configurations };
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

if (import.meta.main) console.log(JSON.stringify(await comparePaths(), null, 2));
