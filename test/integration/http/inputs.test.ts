import { expect, test } from "bun:test";
import { z } from "zod";
import { createTestClient } from "../../support/client";

const { api, request } = createTestClient();

const links = "/short-urls";
const longUrl = "https://example.test/";
const create = (fields: Record<string, unknown> = {}) => api(links, "POST", { longUrl, ...fields });

async function invalidFields(response: Response, ...fields: (string | number)[]) {
	expect(response.status).toBe(400);
	expect(await response.json()).toMatchObject({ invalidElements: fields });
}

test("creation and editing normalize timestamp and calendar inputs", async () => {
	const response = await create({
		customSlug: "dates",
		validSince: 1700000000,
		validUntil: "2030-01-02T03:04+04",
	});
	expect(response.status).toBe(200);
	expect(await response.json()).toMatchObject({
		meta: { validSince: "2023-11-14T22:13:20+00:00", validUntil: "2030-01-01T23:04:00+00:00" },
	});
	const patch = await api(`${links}/dates`, "PATCH", { validSince: "2024", validUntil: null });
	expect(patch.status).toBe(200);
	expect(await patch.json()).toMatchObject({
		meta: { validSince: "1970-01-01T00:33:44+00:00", validUntil: null },
	});
	const calendar = await api(`${links}/dates`, "PATCH", {
		validSince: { date: "2024-W01-2", timezone: "Europe/Warsaw" },
		validUntil: "2030-002",
	});
	expect(calendar.status).toBe(200);
	expect(await calendar.json()).toMatchObject({
		meta: { validSince: "2024-01-02T00:00:00+00:00", validUntil: "2030-01-02T00:00:00+00:00" },
	});
});

test("signed offsets use the current UTC wall clock, explicit epochs keep their sign", async () => {
	const before = Date.now();
	const response = await create({ validSince: -1, validUntil: "@-1" });
	expect(response.status).toBe(200);
	const { meta } = z
		.object({ meta: z.object({ validSince: z.string(), validUntil: z.string() }) })
		.parse(await response.json());
	const offset = Date.parse(meta.validSince) - 3_600_000;
	expect(offset).toBeGreaterThanOrEqual(before - 1000);
	expect(offset).toBeLessThanOrEqual(Date.now());
	expect(meta.validUntil).toBe("1969-12-31T23:59:59+00:00");
});

test("editing reports invalid date containers by field and preserves the previous date", async () => {
	const path = `${links}/date-container`;
	const created = await create({
		customSlug: "date-container",
		validSince: "Sun Nov  6 08:49:37 1994 GMT",
	});
	expect(created.status).toBe(200);
	await invalidFields(
		await api(path, "PATCH", { validSince: { date: null }, validUntil: [] }),
		"validSince",
		"validUntil",
	);
	expect(await (await api(path)).json()).toMatchObject({
		meta: { validSince: "1994-11-06T08:49:37+00:00" },
	});
	await invalidFields(await create({ validSince: { timezone: "UTC" } }), "validSince");
});

test("a title ending inside a multibyte character remains readable", async () => {
	const path = `${links}/byte-cut`;
	await create({ customSlug: "byte-cut" });
	const prefix = "x".repeat(511);
	expect((await api(path, "PATCH", { title: `${prefix}界` })).status).toBe(200);
	expect(await (await api(path)).json()).toMatchObject({ title: prefix });
});

test("link writes resolve named zones through DST gaps and folds", async () => {
	const created = await create({
		customSlug: "zoned",
		validSince: "2024-03-10 02:30 America/New_York",
		validUntil: "2024-10-27 02:30 Europe/Warsaw",
	});
	expect(created.status).toBe(200);
	expect(await created.json()).toMatchObject({
		meta: { validSince: "2024-03-10T07:30:00+00:00", validUntil: "2024-10-27T00:30:00+00:00" },
	});
	const edited = await api(`${links}/zoned`, "PATCH", {
		validSince: "2024-10-06 02:15 Australia/Lord_Howe",
		validUntil: "2024-04-07 01:45 Australia/Lord_Howe",
	});
	expect(edited.status).toBe(200);
	expect(await edited.json()).toMatchObject({
		meta: { validSince: "2024-10-05T15:45:00+00:00", validUntil: "2024-04-06T14:45:00+00:00" },
	});
});

test("link list filters apply the parsed date and reject trailing text", async () => {
	expect((await create({ customSlug: "filtered" })).status).toBe(200);
	const filtered = await api(
		`${links}?startDate=${encodeURIComponent("2099-12-01 first day of next month 12:00 Asia/Kathmandu")}`,
	);
	expect(filtered.status).toBe(200);
	expect(await filtered.json()).toMatchObject({
		shortUrls: { data: [], pagination: { totalItems: 0 } },
	});

	for (const date of ["2024-01-02 12:00 Europe/Paris trailing", "2024-000", "2024-01-15 nextmonth"]) {
		const invalid = await api(`${links}?endDate=${encodeURIComponent(date)}`);
		expect(invalid.status).toBe(500);
		expect(await invalid.json()).toMatchObject({
			type: "https://ziptwig.org/api/error/internal-server-error",
		});
	}
});

test("date parsing errors differ from mapper type errors", async () => {
	await invalidFields(await create({ validSince: true, validUntil: [] }), "validSince", "date");
	const badDate = await create({ validSince: "not-a-date" });
	expect(badDate.status).toBe(500);
	expect(await badDate.json()).toMatchObject({
		type: "https://ziptwig.org/api/error/internal-server-error",
	});
});

test("creation normalizes slugs before concatenating and applies the configured case mode", async () => {
	const strict = await create({ customSlug: "  A / B  ", pathPrefix: " prep / " });
	expect(strict.status).toBe(200);
	expect(await strict.json()).toMatchObject({ shortCode: "prep--A---B" });
	const loose = await request(
		`/rest/v3${links}`,
		{
			method: "POST",
			headers: { "X-Api-Key": "local-test-key", "Content-Type": "application/json" },
			body: JSON.stringify({ longUrl, customSlug: " /Übung / Next/ " }),
		},
		{ SHORT_URL_MODE: "loose", MULTI_SEGMENT_SLUGS_ENABLED: "true" },
	);
	expect(loose.status).toBe(200);
	expect(await loose.json()).toMatchObject({ shortCode: "Übung-/-next" });
	expect((await create({ customSlug: "a?b" })).status).toBe(500);
});

test("tag labels stay plain text when markup is nested or incomplete", async () => {
	const response = await create({
		tags: ["A<sp<b>an>B", "C<!-- hidden -->D", "E<i title='>'>F</i>", "G<em", "1 < 2"],
	});
	expect(response.status).toBe(200);
	expect(await response.json()).toMatchObject({ tags: ["ab", "cd", "ef", "g", "1-<-2"] });
});

test("new and edited links normalize supported optional values and preserve omitted fields", async () => {
	const response = await create({
		customSlug: 123,
		title: "  A title  ",
		tags: [" <b>News Room</b> ", "42"],
		shortCodeLength: "+5",
		maxVisits: " +2 ",
		crawlable: "1",
		forwardQuery: "0",
	});
	expect(response.status).toBe(200);
	expect(await response.json()).toMatchObject({
		shortCode: "123",
		title: "A title",
		tags: ["news-room", "42"],
		crawlable: true,
		forwardQuery: false,
		meta: { maxVisits: 2 },
	});
	const patch = await api(`${links}/123`, "PATCH", {
		longUrl: null,
		title: null,
		tags: null,
		maxVisits: null,
		crawlable: null,
		forwardQuery: null,
	});
	expect(patch.status).toBe(200);
	expect(await patch.json()).toMatchObject({
		longUrl,
		title: null,
		tags: ["42", "news-room"],
		crawlable: true,
		forwardQuery: false,
		meta: { maxVisits: null },
	});
	await invalidFields(
		await create({ tags: ["ok", null], title: false, forwardQuery: null }),
		1,
		"title",
		"forwardQuery",
	);
	const title = "é".repeat(256);
	const typed = await api(`${links}/123`, "PATCH", {
		title: `${title}é`,
		tags: [" Red Hot ", 42],
	});
	expect(typed.status).toBe(200);
	expect(await typed.json()).toMatchObject({ title, tags: ["Red Hot", "42"] });
});

test("sparse tags keep their original keys only on the write response", async () => {
	const response = await create({ customSlug: "sparse", tags: ["Red", "red", "Blue"] });
	expect(await response.json()).toMatchObject({ tags: { 0: "red", 2: "blue" } });
	const path = `${links}/sparse`;
	expect(await (await api(path)).json()).toMatchObject({ tags: ["blue", "red"] });
	const edited = await api(path, "PATCH", { tags: { first: "Zulu", other: "Alpha" } });
	expect(await edited.json()).toMatchObject({ tags: { first: "zulu", other: "alpha" } });
	expect(await (await api(path)).json()).toMatchObject({ tags: ["alpha", "zulu"] });
});

test("loose destination and hostname validation keep unsafe targets out", async () => {
	const destination = "https://example.test:65536/path";
	const response = await create({ longUrl: destination, domain: "test.123" });
	expect(response.status).toBe(200);
	expect(await response.json()).toMatchObject({ longUrl: destination, domain: "test.123" });
	await invalidFields(
		await create({ longUrl: "relative", domain: "example.test:080" }),
		"longUrl",
		"domain",
	);
	for (const unsafe of [
		" JAVASCRIPT:alert(1)",
		"data:text/html,test",
		"vbscript:msgbox(1)",
		"https://example.test/\r\nX-Test: value",
	]) {
		await invalidFields(await create({ longUrl: unsafe }), "longUrl");
	}
});

test("URL-encoded writes honor the media type, duplicate fields and bracketed values", async () => {
	const headers = {
		"X-Api-Key": "local-test-key",
		"Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
	};
	const path = `/rest/v3${links}`;
	const created = await request(path, {
		method: "POST",
		headers,
		body: "longUrl=https%3A%2F%2Fexample.test%2F&customSlug=form&title=before&title=Caf%C3%A9+%2B+tea&tags[9]=Red&tags[2]=RED&tags[]=Blue&validSince[date]=2024-01-02",
	});
	expect(created.status).toBe(200);
	expect(await created.json()).toMatchObject({
		shortCode: "form",
		title: "Café + tea",
		tags: { 9: "red", 10: "blue" },
		meta: { validSince: "2024-01-02T00:00:00+00:00" },
	});
	const edited = await request(`${path}/form`, {
		method: "PATCH",
		headers,
		body: '{"title":"not a form field"}',
	});
	expect(edited.status).toBe(200);
	expect(await edited.json()).toMatchObject({ title: "Café + tea" });
	const invalidEncoding = await request(path, { method: "POST", headers, body: "title=%E9" });
	expect(await invalidEncoding.json()).toMatchObject({
		status: 400,
		type: "https://ziptwig.org/api/error/malformed-request-body",
	});
});

test("multipart short URL writes use text fields", async () => {
	const body = new FormData();
	body.set("longUrl", longUrl);
	body.set("customSlug", "multipart");
	body.set("title", "Café");
	body.append("tags[]", "Red");
	body.append("tags[]", "Blue");
	const response = await request(`/rest/v3${links}`, {
		method: "POST",
		headers: { "X-Api-Key": "local-test-key" },
		body,
	});
	expect(response.status).toBe(200);
	expect(await response.json()).toMatchObject({
		shortCode: "multipart",
		title: "Café",
		tags: ["red", "blue"],
	});
});

test("JSON keeps integer coercion separate from the boolean mapper and reports signed array keys", async () => {
	const send = (body: string) =>
		request(`/rest/v3${links}`, {
			method: "POST",
			headers: { "X-Api-Key": "local-test-key", "Content-Type": "application/json" },
			body: `{"longUrl":"${longUrl}",${body}}`,
		});
	await invalidFields(await send('"findIfExists":1e0,"crawlable":1.0'), "findIfExists", "crawlable");
	await invalidFields(await send('"tags":{"-2":[],"02":null}'), -2, "02");
	const accepted = await send('"maxVisits":2e0,"crawlable":1.0,"\\u0063rawlable":1');
	expect(accepted.status).toBe(200);
	expect(await accepted.json()).toMatchObject({ crawlable: true, meta: { maxVisits: 2 } });
});

test("link query decoding respects signed pagination and final values at each tag index", async () => {
	await create({ customSlug: "tag-query-a", tags: ["red"] });
	await create({ customSlug: "tag-query-b", tags: ["blue"] });
	const result = await api(
		`${links}?orderBy=shortCode-ASC&page=%2B1&itemsPerPage=%202%20&tags[2]=red&tags[2]=blue`,
	);
	expect(result.status).toBe(200);
	const page = z.object({
		shortUrls: z.object({ data: z.array(z.object({ shortCode: z.string() })) }),
	});
	expect(page.parse(await result.json()).shortUrls.data).toEqual([{ shortCode: "tag-query-b" }]);
	await invalidFields(await api(`${links}?tags[0][]=red`), 0);
});
