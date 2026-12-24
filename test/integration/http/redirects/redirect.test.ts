import { expect, it } from "bun:test";
import { createTestClient } from "../../../support/client";

const { api, request, visit } = createTestClient();

const destination = "https://dest.test/default";

async function create(customSlug: string, options: Record<string, unknown> = {}) {
	const response = await api("/short-urls", "POST", { customSlug, longUrl: destination, ...options });
	expect(response.status).toBe(200);
}

it.each(["307", "308"])(
	"status %s does not forward POST bodies to a link destination",
	async (REDIRECT_STATUS_CODE) => {
		await create("read-only");
		const options = { REDIRECT_STATUS_CODE };
		const post = await request("/read-only", { method: "POST", body: "private" }, options);
		expect(post.status).toBe(404);
		expect(post.headers.get("Location")).toBeNull();
		const get = await request("/read-only", {}, options);
		expect(get.status).toBe(Number(REDIRECT_STATUS_CODE));
		expect(get.headers.get("Location")).toBe(destination);
		expect(await (await api("/short-urls/read-only")).json()).toMatchObject({
			visitsSummary: { total: 1 },
		});
	},
);

it.each([
	["/last-visit", {}],
	[
		"/last-visit/extra/path",
		{ REDIRECT_EXTRA_PATH_MODE: "ignore", MULTI_SEGMENT_SLUGS_ENABLED: "true" },
	],
] as const)(
	"admits only one of two concurrent requests to %s for the last tracked visit",
	async (path, settings) => {
		await create("last-visit", { maxVisits: 1 });
		const responses: Response[] = await Promise.all([
			request(path, {}, settings),
			request(path, {}, settings),
		]);
		expect(responses.map((response) => response.status).sort()).toEqual([302, 404]);
		expect(responses.map((response) => response.headers.get("Location")).filter(Boolean)).toEqual([
			destination,
		]);
		expect(await (await api("/short-urls/last-visit")).json()).toMatchObject({
			visitsSummary: { total: 1 },
		});
	},
);

it("keeps concurrent visits and remaining capacity separate for each link", async () => {
	await create("limited", { maxVisits: 3 });
	await create("unlimited");
	const responses = await Promise.all(
		Array.from({ length: 80 }, (_, i) => visit(i % 2 ? "/limited" : "/unlimited")),
	);
	for (const [index, response] of responses.entries()) {
		if (index % 2 === 0) expect(response.status).toBe(302);
		else expect([302, 404]).toContain(response.status);
	}
	expect(responses.filter((response) => response.status === 302)).toHaveLength(43);
	for (const [slug, total] of [
		["limited", 3],
		["unlimited", 40],
	] as const) {
		expect(await (await api(`/short-urls/${slug}`)).json()).toMatchObject({
			visitsSummary: { total },
		});
	}
});

it("ignores slug case only in loose mode, even for an existing mixed-case slug", async () => {
	await create("Mixed-Case");
	expect((await visit("/mIXED-cASE")).status).toBe(404);
	const loose = await request("/mIXED-cASE", { redirect: "manual" }, { SHORT_URL_MODE: "loose" });
	expect(loose.headers.get("Location")).toBe(destination);
});

it.each([
	["referrer", { DISABLE_REFERRER_TRACKING: "true" }, "", "Googlebot", "US"],
	["user agent", { DISABLE_UA_TRACKING: "true" }, "https://source.test/", "", "US"],
	["location", { DISABLE_IP_TRACKING: "true" }, "https://source.test/", "Googlebot", ""],
] as const)(
	"omits %s without losing the visit or its bot classification",
	async (_field, options, referer, userAgent, countryCode) => {
		await create("private-visit", { maxVisits: 1 });
		const response = await request(
			"/private-visit",
			{
				headers: { Referer: "https://source.test/", "User-Agent": "Googlebot" },
				cf: { country: "US", city: "Seattle" },
				redirect: "manual",
			},
			options,
		);
		expect(response.headers.get("Location")).toBe(destination);
		expect(await (await api("/short-urls/private-visit/visits")).json()).toMatchObject({
			visits: {
				data: [
					{
						referer,
						userAgent,
						potentialBot: true,
						visitLocation: countryCode ? { countryCode, cityName: "Seattle", isEmpty: false } : null,
					},
				],
			},
		});
		expect(await (await api("/short-urls/private-visit")).json()).toMatchObject({
			visitsSummary: { total: 1, nonBots: 0, bots: 1 },
		});
		expect((await visit("/private-visit")).status).toBe(404);
	},
);

it("excludes trusted visitor addresses from counts, tracking pixels and orphan reports", async () => {
	await create("excluded", { maxVisits: 1 });
	const options = { DISABLE_TRACKING_FROM: "192.0.2.4, 198.51.*.7,203.0.113.128/25,2001:db8::/64" };
	const get = (path: string, address: string) =>
		request(path, { redirect: "manual", headers: { "CF-Connecting-IP": address } }, options);
	for (const ip of ["192.0.2.4", "198.51.100.7", "203.0.113.128", "2001:db8::1", "::ffff:192.0.2.4"]) {
		expect((await get("/excluded", ip)).headers.get("Location")).toBe(destination);
	}
	expect((await get("/excluded/track", "192.0.2.4")).headers.get("Content-Type")).toBe("image/gif");
	expect((await get("/missing", "198.51.101.7")).status).toBe(404);
	expect(await (await api("/visits/orphan")).json()).toMatchObject({ visits: { data: [] } });
	expect(await (await api("/short-urls/excluded")).json()).toMatchObject({
		visitsSummary: { total: 0 },
	});
	expect((await get("/excluded", "203.0.113.127")).headers.get("Location")).toBe(destination);
	expect((await get("/excluded", "203.0.113.127")).status).toBe(404);
});

it("matches every condition in the first eligible rule, then merges query parameters before the fragment", async () => {
	await create("rule-order");
	const path = "/short-urls/rule-order/redirect-rules";
	const rules = [
		{
			longUrl: "https://dest.test/special?src=old&keep=1#section",
			priority: 20,
			conditions: [
				{ type: "language", matchValue: "en_US" },
				{ type: "query-param", matchKey: "src", matchValue: "web" },
				{ type: "valueless-query-param", matchKey: "promo" },
			],
		},
		{
			longUrl: "https://dest.test/other",
			conditions: [{ type: "any-value-query-param", matchKey: "src" }],
		},
	];
	const saved = await api(path, "POST", { redirectRules: rules });
	expect(await saved.json()).toMatchObject({
		defaultLongUrl: destination,
		redirectRules: [{ priority: 1 }, { priority: 2, conditions: [{ matchValue: null }] }],
	});
	const request = "/rule-order?src=web&promo&item=one+two&item=%2B";
	const first = await visit(request, { "Accept-Language": "fr, en-US;q=0.9" });
	expect(first.headers.get("Location")).toBe(
		"https://dest.test/special?src=web&keep=1&promo&item=one%20two&item=%2B#section",
	);
	const second = await visit(request, { "Accept-Language": "en-US;q=0.8" });
	expect(second.headers.get("Location")).toBe(
		"https://dest.test/other?src=web&promo&item=one%20two&item=%2B",
	);
	expect((await visit("/rule-order")).headers.get("Location")).toBe(destination);

	const badRule = {
		longUrl: destination,
		conditions: [{ type: "ip-address", matchValue: "10.0.0.1/99" }],
	};
	const invalid = await api(path, "POST", { redirectRules: [badRule] });
	expect(invalid.status).toBe(400);
	expect(await invalid.json()).toMatchObject({ invalidElements: [0] });
	expect(await (await api(path)).json()).toMatchObject({
		redirectRules: [{ longUrl: rules[0].longUrl }, { longUrl: rules[1].longUrl }],
	});
	await api(path, "POST", { redirectRules: [] });
	expect((await visit("/rule-order?src=web")).headers.get("Location")).toBe(`${destination}?src=web`);
});

it("clears redirect rules when omitted but rejects explicit null without clearing", async () => {
	await create("rule-replacement");
	const path = "/short-urls/rule-replacement/redirect-rules";
	const longUrl = "https://dest.test/promo";
	expect(
		(
			await api(path, "POST", {
				redirectRules: [{ longUrl, conditions: [{ type: "valueless-query-param", matchKey: "promo" }] }],
			})
		).status,
	).toBe(200);
	const rejected = await api(path, "POST", { redirectRules: null });
	expect(rejected.status).toBe(400);
	expect(await rejected.json()).toMatchObject({ invalidElements: ["redirectRules"] });
	expect((await visit("/rule-replacement?promo")).headers.get("Location")).toBe(`${longUrl}?promo`);
	const cleared = await api(path, "POST", {});
	expect(cleared.status).toBe(200);
	expect(await cleared.json()).toEqual({ defaultLongUrl: destination, redirectRules: [] });
	expect((await visit("/rule-replacement?promo")).headers.get("Location")).toBe(`${destination}?promo`);
});

it("evaluates device, browser, address and date together without forwarding the visitor query", async () => {
	await create("conditional", { forwardQuery: false });
	const longUrl = "https://dest.test/mobile?fixed=true";
	const conditions = [
		{ type: "device", matchValue: "mobile" },
		{ type: "browser", matchValue: "chrome" },
		{ type: "ip-address", matchValue: "192.0.2.0/24" },
		{ type: "ip-address", matchValue: "192.*.2.10" },
		{ type: "after-date", matchValue: "2000-01-01" },
		{ type: "before-date", matchValue: "2100-01-01" },
	];
	const saved = await api("/short-urls/conditional/redirect-rules", "POST", {
		redirectRules: [{ longUrl, conditions }],
	});
	expect(saved.status).toBe(200);
	const ua = "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/119.0 Mobile Safari/537.36";
	const phone = (ip: string) =>
		visit("/conditional?private=1", { "User-Agent": ua, "CF-Connecting-IP": ip });
	expect((await phone("192.0.2.10")).headers.get("Location")).toBe(longUrl);
	expect((await phone("192.0.2.11")).headers.get("Location")).toBe(destination);
	expect((await phone("192.1.2.10")).headers.get("Location")).toBe(destination);
});

it("serves the same tracking pixel for unknown and enabled codes, counting only the enabled link", async () => {
	await create("pixel", { maxVisits: 1 });
	const pixel = await visit("/pixel/track");
	expect(pixel.headers.get("Content-Type")).toBe("image/gif");
	const bytes = new Uint8Array(await pixel.arrayBuffer());
	expect(new TextDecoder().decode(bytes.subarray(0, 6))).toBe("GIF89a");
	const unknown = await visit("/unknown-code/track");
	expect(unknown.status).toBe(200);
	expect(new Uint8Array(await unknown.arrayBuffer())).toEqual(bytes);
	expect((await visit("/pixel")).status).toBe(404);
	expect(await (await api("/short-urls/pixel/visits")).json()).toMatchObject({
		visits: { data: [{ visitedUrl: "https://go.test/pixel/track", redirectUrl: null }] },
	});
});

it("excludes disabled links from redirects while robots lists only crawlable codes", async () => {
	await create("past-link", { validUntil: "2000-01-01T00:00:00Z" });
	await create("future-link", { validSince: "2100-01-01T00:00:00Z", crawlable: true });
	expect((await visit("/past-link")).status).toBe(404);
	expect((await visit("/future-link")).status).toBe(404);
	const robots = await (await visit("/robots.txt")).text();
	expect(robots).toContain("Allow: /future-link\n");
	expect(robots).not.toContain("Allow: /past-link");
	expect(robots).toMatch(/Disallow: \/$/);
});

it.each([
	["default", null],
	["ignore", "https://dest.test/root/?src=new#part"],
	["append", "https://dest.test/root///asset%2Fname?src=new#part"],
] as const)(
	"applies the %s policy to suffixes without changing query or fragment handling",
	async (mode, location) => {
		await create("extra", { longUrl: "https://dest.test/root/?src=old#part" });
		const response = await request(
			"/extra//asset%2Fname/?src=new&no_track=1",
			{},
			{
				REDIRECT_EXTRA_PATH_MODE: mode,
				DISABLE_TRACK_PARAM: "no_track",
			},
		);
		expect(response.status).toBe(location === null ? 404 : 302);
		expect(response.headers.get("Location")).toBe(location);
	},
);

it("prefers exact links and pixels, then the shortest available multi-segment prefix", async () => {
	const options = { REDIRECT_EXTRA_PATH_MODE: "append", MULTI_SEGMENT_SLUGS_ENABLED: "true" };
	const links = "/rest/v3/short-urls";
	for (const [customSlug, longUrl, domain] of [
		["family", "https://dest.test/parent"],
		["family/child", "https://dest.test/child"],
		["family", "https://dest.test/disabled", "scoped.test"],
	]) {
		const response = await request(
			links,
			{
				method: "POST",
				headers: { "X-Api-Key": "local-test-key", "Content-Type": "application/json" },
				body: JSON.stringify({ customSlug, longUrl, domain, ...(domain ? { maxVisits: 0 } : {}) }),
			},
			options,
		);
		expect(response.status).toBe(200);
	}
	const location = async (path: string) => (await request(path, {}, options)).headers.get("Location");
	expect(await location("/family/child")).toBe("https://dest.test/child");
	expect(await location("/family/child/leaf")).toBe("https://dest.test/parent/child/leaf");
	const scoped = await request(
		"https://scoped.test/FAMILY/child/leaf",
		{},
		{
			...options,
			SHORT_URL_MODE: "loose",
		},
	);
	expect(scoped.headers.get("Location")).toBe("https://dest.test/child/leaf");
	const pixel = await request("/family/child/track", {}, options);
	expect(pixel.headers.get("Content-Type")).toBe("image/gif");
	expect(await (await api("/short-urls/family%2Fchild/visits")).json()).toMatchObject({
		visits: {
			data: [
				{ visitedUrl: "https://go.test/family/child/track", redirectUrl: null },
				{
					visitedUrl: "https://scoped.test/FAMILY/child/leaf",
					redirectUrl: "https://dest.test/child/leaf",
				},
				{ visitedUrl: "https://go.test/family/child", redirectUrl: "https://dest.test/child" },
			],
		},
	});
});

it("never introduces an authority when appending to an authority-less destination", async () => {
	await create("authority", { longUrl: "https:/?present=1" });
	const response = await request("/authority/other.test", {}, { REDIRECT_EXTRA_PATH_MODE: "append" });
	expect(response.headers.get("Location")).toBe("https:/%2Fother.test?present=1");
});

it.each([
	["301", "public,max-age=73"],
	["302", null],
	["307", null],
	["308", "public,max-age=73"],
] as const)(
	"applies configured cache policy to status %s on link and configured not-found redirects",
	async (status, cache) => {
		await create("cached");
		for (const path of ["/cached", "/missing"]) {
			const response = await request(
				path,
				{},
				{
					REDIRECT_STATUS_CODE: status,
					REDIRECT_CACHE_VISIBILITY: "public",
					REDIRECT_CACHE_LIFETIME: "73",
					DEFAULT_INVALID_SHORT_URL_REDIRECT: "https://dest.test/missing",
				},
			);
			expect(response.status).toBe(Number(status));
			expect(response.headers.get("Cache-Control")).toBe(cache);
		}
	},
);

it("does not redirect a body-bearing request through a linked suffix or orphan fallback", async () => {
	await create("private");
	const options = {
		REDIRECT_EXTRA_PATH_MODE: "ignore",
		REDIRECT_STATUS_CODE: "308",
		DEFAULT_REGULAR_404_REDIRECT: "https://dest.test/missing",
	};
	for (const path of ["/private/suffix", "/unknown"]) {
		const response = await request(path, { method: "PUT", body: "private" }, options);
		expect(response.status).toBe(404);
		expect(response.headers.get("Location")).toBeNull();
	}
	expect(await (await api("/short-urls/private")).json()).toMatchObject({ visitsSummary: { total: 0 } });
});

it.each([
	["false", "Allow: /public\nDisallow: /"],
	["true", "Disallow: /rest/"],
] as const)("honors configured robots agents and allow-all=%s", async (allowAll, directives) => {
	await create("public", { crawlable: true });
	await create("hidden");
	const response = await request(
		"/robots.txt",
		{},
		{
			ROBOTS_ALLOW_ALL_SHORT_URLS: allowAll,
			ROBOTS_USER_AGENTS: "Crawler-One, Crawler-Two",
		},
	);
	expect(response.headers.get("Content-Type")).toBe("text/plain");
	expect((await response.text()).split("\n\n")[1]).toBe(
		`User-agent: Crawler-One\nUser-agent: Crawler-Two\n${directives}`,
	);
});
