import { expect, it } from "bun:test";
import { createTestClient } from "../../../support/client";
import { clientCases, clientRules } from "../../../support/fixtures/user-agents";

const { api, request, visit } = createTestClient();

const slug = "rule-probe";
const rulesPath = `/short-urls/${slug}/redirect-rules`;
const fallback = "https://dest.test/default";
const selected = "https://dest.test/special";

async function create(options: Record<string, unknown> = {}) {
	const response = await api("/short-urls", "POST", { customSlug: slug, longUrl: fallback, ...options });
	expect(response.status).toBe(200);
	return response;
}

it("validates all rule fields, reports distinct error keys and preserves the previous rules", async () => {
	const rule = { longUrl: selected, conditions: [{ type: "query-param", matchKey: 42, matchValue: 0 }] };
	const created = await create({ redirectRules: [rule] });
	expect(await created.json()).toMatchObject({ hasRedirectRules: false });
	const saved = await api(rulesPath, "PATCH", { redirectRules: [rule] });
	expect(saved.status).toBe(200);
	const expected = {
		defaultLongUrl: fallback,
		redirectRules: [
			{
				longUrl: selected,
				priority: 1,
				conditions: [{ type: "query-param", matchKey: "42", matchValue: "0" }],
			},
		],
	};
	expect(await saved.json()).toEqual(expected);
	const rejected = await api(rulesPath, "PATCH", {
		redirectRules: [
			{ conditions: [{ type: "invalid", matchKey: [], matchValue: false }] },
			{ longUrl: "invalid", conditions: [{ type: "query-param", matchValue: "" }] },
		],
	});
	expect(rejected.status).toBe(400);
	expect(await rejected.json()).toMatchObject({
		invalidElements: ["longUrl", "type", "matchKey", "matchValue", 0],
	});
	expect(await (await api(rulesPath)).json()).toEqual(expected);
	const cleared = await api(rulesPath, "PATCH", {});
	expect(await cleared.json()).toEqual({ defaultLongUrl: fallback, redirectRules: [] });
});

it("preserves indexed rule and condition input order but evaluates persisted priorities", async () => {
	await create({ forwardQuery: false });
	const patch = (body: string) =>
		request(`/rest/v3${rulesPath}`, {
			method: "PATCH",
			headers: { "X-Api-Key": "local-test-key", "Content-Type": "application/json" },
			body,
		});
	const result = await patch(String.raw`{"redirectRules":{
		"\u0033":{"longUrl":"https://dest.test/three","conditions":{
			"4":{"type":"query-param","matchKey":"a","matchValue":"x"},
			"1":{"type":"query-param","matchKey":"q","matchValue":"1"}}},
		"1":{"longUrl":"https://dest.test/one","conditions":[{"type":"query-param","matchKey":"a","matchValue":"x"}]}
	}}`);
	expect(await result.json()).toMatchObject({
		redirectRules: [
			{ priority: 4, conditions: [{ matchKey: "a" }, { matchKey: "q" }] },
			{ priority: 2 },
		],
	});
	const invalid = await patch('{"redirectRules":{"3":false,"1":true,"0":false}}');
	expect(invalid.status).toBe(400);
	expect(await invalid.json()).toMatchObject({ invalidElements: [3, 1, 0] });
	expect(await (await api(rulesPath)).json()).toMatchObject({
		redirectRules: [{ priority: 2 }, { priority: 4 }],
	});
	expect((await visit(`/${slug}?a=x&q=1`)).headers.get("Location")).toBe("https://dest.test/one");
});

it("rejects unsafe rule destinations without changing the saved target", async () => {
	await create();
	for (const longUrl of [
		" javascript:alert(1)",
		"data:text/html,test",
		"https://dest.test/\r\nHost: invalid",
	]) {
		const result = await api(rulesPath, "PATCH", { redirectRules: [{ longUrl, conditions: [] }] });
		expect(result.status).toBe(400);
		expect(await result.json()).toMatchObject({ invalidElements: ["longUrl"] });
	}
	expect(await (await api(rulesPath)).json()).toEqual({ defaultLongUrl: fallback, redirectRules: [] });
});

it("matches normalized and array-shaped query keys in priority order, but forwards their original spelling", async () => {
	await create();
	const response = await api(rulesPath, "PATCH", {
		redirectRules: {
			3: {
				longUrl: "https://dest.test/present",
				conditions: [{ type: "any-value-query-param", matchKey: "a_b" }],
			},
			1: { longUrl: selected, conditions: [{ type: "query-param", matchKey: "a_b", matchValue: "y" }] },
		},
	});
	expect(response.status).toBe(200);
	expect(await response.json()).toMatchObject({ redirectRules: [{ priority: 2 }, { priority: 4 }] });
	for (const [query, destination, forwarded] of [
		["a.b=x&a.b=y", selected, "a.b=x&a.b=y"],
		["a_b=y&a+b[]=x", "https://dest.test/present", "a_b=y&a%20b%5B%5D=x"],
		["a_b[]=x&a+b=y", selected, "a_b%5B%5D=x&a%20b=y"],
		["a_b[broken=y", fallback, "a_b%5Bbroken=y"],
	]) {
		expect((await visit(`/${slug}?${query}`)).headers.get("Location")).toBe(
			`${destination}?${forwarded}`,
		);
	}
});

it("merges query parameters byte for byte while dropping only the visitor tracking marker", async () => {
	await create({
		longUrl: "https://Dest.TEST:443/a b?items=a&items=b&items=c&flag&no-track=base&2=two#s p",
	});
	const response = await request(
		`/${slug}?items=x&items=y&flag=&no-track&1=one&raw=%FF%FE&%FF=%e9`,
		{
			redirect: "manual",
		},
		{ DISABLE_TRACK_PARAM: "no-track" },
	);
	expect(response.status).toBe(302);
	expect(response.headers.get("Location")).toBe(
		"https://dest.test/a%20b?items=x&items=y&items=c&flag=&no-track=base&2=two&1=one&raw=%FF%FE&%FF=%E9#s%20p",
	);
});

it("normalizes the selected URI even when no visitor query is forwarded", async () => {
	await create({ forwardQuery: false });
	const response = await api(rulesPath, "POST", {
		redirectRules: [
			{
				longUrl: "HTTPS://Dest.TEST:443/a [b]?k=[x]+%7e#s #p",
				conditions: [{ type: "valueless-query-param", matchKey: "go" }],
			},
		],
	});
	expect(response.status).toBe(200);
	expect((await visit(`/${slug}?go=0&ignored`)).headers.get("Location")).toBe(
		"https://dest.test/a%20%5Bb%5D?k=%5Bx%5D+%7e#s%20%23p",
	);
});

it("applies relative date conditions without rewriting the stored expression", async () => {
	await create({ forwardQuery: false });
	const conditions = [
		{ type: "after-date", matchValue: "yesterday" },
		{ type: "before-date", matchValue: "tomorrow" },
	];
	const response = await api(rulesPath, "POST", { redirectRules: [{ longUrl: selected, conditions }] });
	expect(response.status).toBe(200);
	expect(await response.json()).toMatchObject({ redirectRules: [{ conditions }] });
	expect((await visit(`/${slug}`)).headers.get("Location")).toBe(selected);
});

it("normalizes IPv4 ranges for matching without rewriting condition values", async () => {
	await create({ forwardQuery: false });
	const response = await api(rulesPath, "PATCH", {
		redirectRules: [
			{
				longUrl: selected,
				conditions: [{ type: "ip-address", matchValue: " 192.*.002.0/24 " }],
			},
		],
	});
	expect(response.status).toBe(200);
	expect(await response.json()).toMatchObject({
		redirectRules: [{ conditions: [{ matchValue: "192.*.002.0/24" }] }],
	});
	const locationFor = async (ip: string) =>
		(await visit(`/${slug}`, { "CF-Connecting-IP": ip })).headers.get("Location");
	expect(await locationFor("192.0.2.10")).toBe(selected);
	expect(await locationFor("192.0.3.10")).toBe(fallback);
});

it("matches IPv6 CIDRs without interpreting invalid addresses as trusted visitors", async () => {
	await create();
	const saved = await api(rulesPath, "PATCH", {
		redirectRules: [
			{ longUrl: selected, conditions: [{ type: "ip-address", matchValue: "2001:db8:0:1::/64" }] },
			{
				longUrl: "https://dest.test/v4",
				conditions: [{ type: "ip-address", matchValue: "192.0.2.0/24" }],
			},
		],
	});
	expect(saved.status).toBe(200);
	for (const [ip, expected] of [
		["2001:db8:0:1::f", selected],
		["2001:db8:0:2::1", fallback],
		["::ffff:192.0.2.7", "https://dest.test/v4"],
		["2001:db8:0:1::f%zone", fallback],
		["2001:db8:0:1::f, 192.0.2.7", fallback],
	]) {
		const response = await visit(`/${slug}`, { "CF-Connecting-IP": ip });
		expect(response.status).toBe(302);
		expect(response.headers.get("Location")).toBe(expected);
	}
});

it("distinguishes browser brands from compatibility tokens and unsupported devices", async () => {
	await create();
	const response = await api(rulesPath, "PATCH", { redirectRules: clientRules });
	expect(response.status).toBe(200);
	for (const [agent, target] of clientCases) {
		const result = await visit(`/${slug}`, { "User-Agent": agent });
		expect(result.headers.get("Location")).toBe(`https://dest.test/${target}`);
	}
});

it("does not classify an iPod as iOS for device rules", async () => {
	await create();
	const response = await api(rulesPath, "POST", {
		redirectRules: [
			{ longUrl: selected, conditions: [{ type: "device", matchValue: "ios" }] },
			{ longUrl: "https://dest.test/safari", conditions: [{ type: "browser", matchValue: "safari" }] },
		],
	});
	expect(response.status).toBe(200);
	const agent =
		"Mozilla/5.0 (iPod touch; CPU iPhone OS 12_5_7 like Mac OS X) AppleWebKit/605.1.15 Version/12.1.2 Mobile/15E148 Safari/604.1";
	const locationFor = async (value: string) =>
		(await visit(`/${slug}`, { "User-Agent": value })).headers.get("Location");
	expect(await locationFor(agent)).toBe("https://dest.test/safari");
	expect(await locationFor(agent.replace("iPod touch", "iPhone"))).toBe(selected);
});
