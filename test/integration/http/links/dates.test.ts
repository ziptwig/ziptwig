import { expect, test } from "bun:test";
import { createTestClient } from "../../../support/client";

const { api, request, visit } = createTestClient();

test("date rules apply composite dates but reject calendar overflow and unknown zones", async () => {
	const slug = "rule-dates";
	const links = "/short-urls";
	const selected = "https://example.test/selected";
	const created = await api(links, "POST", {
		customSlug: slug,
		longUrl: "https://example.test/default",
	});
	expect(created.status).toBe(200);
	const setRule = (matchValue: string) =>
		api(`${links}/${slug}/redirect-rules`, "PATCH", {
			redirectRules: [{ longUrl: selected, conditions: [{ type: "after-date", matchValue }] }],
		});
	const expression = "2000-01-01 next Friday 17:30 Asia/Kathmandu";
	const saved = await setRule(expression);
	expect(saved.status).toBe(200);
	expect(await saved.json()).toMatchObject({
		redirectRules: [{ conditions: [{ matchValue: expression }] }],
	});
	for (const invalid of ["31 February 2024 noon Europe/Paris", "2024-01-02 12:00 XYZ"]) {
		const response = await setRule(invalid);
		expect(response.status).toBe(400);
		expect(await response.json()).toMatchObject({ invalidElements: [0] });
	}
	expect((await visit(`/${slug}`)).headers.get("Location")).toBe(selected);
});

test("configured calendars normalize link dates without changing stored instants", async () => {
	const paths = "/rest/v3/short-urls";
	const headers = { "X-Api-Key": "local-test-key", "Content-Type": "application/json" };
	const send = (path: string, timeZone: string, method = "GET", data?: unknown) =>
		request(path, { method, headers, body: JSON.stringify(data) }, { TIMEZONE: timeZone });
	const created = await send(paths, "America/New_York", "POST", {
		customSlug: "calendar",
		longUrl: "https://example.test/",
		validSince: "2024-03-10 02:30",
		validUntil: "2024-07-02T12:34:56-07:00",
	});
	expect(created.status).toBe(200);
	expect(await created.json()).toMatchObject({
		meta: {
			validSince: "2024-03-10T03:30:00-04:00",
			validUntil: "2024-07-02T15:34:56-04:00",
		},
	});
	const path = `${paths}/calendar`;
	const [utc, halfHour] = await Promise.all([send(path, "UTC"), send(path, "Asia/Kathmandu")]);
	expect(await utc.json()).toMatchObject({
		meta: {
			validSince: "2024-03-10T07:30:00+00:00",
			validUntil: "2024-07-02T19:34:56+00:00",
		},
	});
	expect(await halfHour.json()).toMatchObject({
		meta: {
			validSince: "2024-03-10T13:15:00+05:45",
			validUntil: "2024-07-03T01:19:56+05:45",
		},
	});
	const fold = await send(path, "Europe/Warsaw", "PATCH", {
		validSince: "2024-10-27 02:30",
		validUntil: "2024-10-27 02:30 Europe/Warsaw",
	});
	expect(await fold.json()).toMatchObject({
		meta: {
			validSince: "2024-10-27T02:30:00+01:00",
			validUntil: "2024-10-27T02:30:00+02:00",
		},
	});
});
