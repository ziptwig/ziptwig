import { expect, test } from "bun:test";
import { addCalendarDay, parseLinkDate } from "../../../../src/domain/shared/dates";

test("one calendar day preserves wall time across spring and autumn transitions", () => {
	expect(addCalendarDay(new Date("2024-03-30T12:00:00+01:00"), "Europe/Warsaw").toISOString()).toBe(
		"2024-03-31T10:00:00.000Z",
	);
	expect(addCalendarDay(new Date("2024-10-26T02:30:00+02:00"), "Europe/Warsaw").toISOString()).toBe(
		"2024-10-27T00:30:00.000Z",
	);
});

test("basic ISO dates, PHP clocks and numeric relative units preserve the instant", () => {
	for (const [input, expected] of [
		["20240229T151617Z", "2024-02-29T15:16:17.000Z"],
		["2024W013T123456Z", "2024-01-03T12:34:56.000Z"],
		["2024-Jan-02 3.04.05pm B", "2024-01-02T13:04:05.000Z"],
		["2024-01-02 15.04.05 UTC", "2024-01-02T15:04:05.000Z"],
		["2024-01-02 150405 UTC", "2024-01-02T15:04:05.000Z"],
		["2024-01-02 03:04:05.999900 +200 microseconds", "2024-01-02T03:04:06.000Z"],
		["2024-01-02 next Fri.", "2024-01-05T00:00:00.000Z"],
	]) {
		expect(parseLinkDate(input, "UTC", true).toISOString()).toBe(expected);
	}
});

test("bounded calendar inputs distinguish warning-only dates from malformed dates", () => {
	expect(parseLinkDate("2024060T12:34:56Z", "UTC").toISOString()).toBe("2024-02-29T12:34:56.000Z");
	expect(parseLinkDate("2024060T12:34:56Z", "UTC", true).getTime()).toBeNaN();
	for (const input of [
		" 42 ",
		"2024-01-02T03:04:05,125Z",
		"2024-01-02 03:04 J",
		`2024-01-02${" ".repeat(512)}UTC`,
	]) {
		expect(parseLinkDate(input, "UTC").getTime()).toBeNaN();
	}
});

test("named zone folds use the transition rather than assuming a one-hour daylight rollback", () => {
	for (const [input, zone, named, configured] of [
		["2010-03-05 00:30", "Antarctica/Casey", "2010-03-04T13:30:00Z", "2010-03-04T16:30:00Z"],
		["2010-03-05 01:30", "Antarctica/Casey", "2010-03-04T17:30:00Z", "2010-03-04T17:30:00Z"],
		["2018-05-13 02:30", "Africa/Casablanca", "2018-05-13T01:30:00Z", "2018-05-13T02:30:00Z"],
		["2019-05-05 02:30", "Africa/Casablanca", "2019-05-05T02:30:00Z", "2019-05-05T02:30:00Z"],
		["1990-07-01 01:30", "Europe/Kyiv", "1990-06-30T22:30:00Z", "1990-06-30T22:30:00Z"],
		["1892-07-04 12:00", "Pacific/Apia", "1892-07-04T23:26:56Z", "1892-07-04T23:26:56Z"],
	]) {
		expect(parseLinkDate(`${input} ${zone}`, "UTC").getTime()).toBe(Date.parse(named));
		expect(parseLinkDate(input, zone).getTime()).toBe(Date.parse(configured));
	}
});

test.each([
	["2024-03-01 10:30 next Friday", "2024-03-08T00:00:00+00:00"],
	["2030-07-12 last Friday 22:30 Asia/Kathmandu", "2030-07-05T16:45:00+00:00"],
	["last day of February 2024 17:30 UTC", "2024-02-29T17:30:00+00:00"],
	["2024-01-31 13:15 first day of next month", "2024-02-01T13:15:00+00:00"],
	["2024-03-01 +1 month -2 days 3 hours", "2024-03-30T03:00:00+00:00"],
	["2024-01-30 2 days 3 hours ago", "2024-01-27T21:00:00+00:00"],
	["Thu, 01 Jan 2030 23:04:00 GMT", "2030-01-03T23:04:00+00:00"],
	["Tue, 04 Mar 2025 13:15:00 EST", "2025-03-04T18:15:00+00:00"],
	["2099-W06-2", "2099-02-03T00:00:00+00:00"],
	["2020-03-31 +1 month", "2020-05-01T00:00:00+00:00"],
	["2020-03-31 16:00 Asia/Kathmandu", "2020-03-31T10:15:00+00:00"],
	["2024-03-09 12:00 America/New_York +1 day", "2024-03-10T16:00:00+00:00"],
	["2024-10-27 01:30 Europe/Dublin", "2024-10-27T01:30:00+00:00"],
	["2024-01-05 13:15 last Friday of next month", "2024-02-23T00:00:00+00:00"],
	["2024-03-10 02:30 Africa/Casablanca", "2024-03-10T02:30:00+00:00"],
	["2026-09-20 01:30 Africa/Casablanca", "2026-09-20T00:30:00+00:00"],
	["2024-01-15 2 Mondays ago", "2024-01-01T00:00:00+00:00"],
])("resolves %s in the UTC calendar", (input, expected) => {
	expect(parseLinkDate(input, "UTC").getTime()).toBe(Date.parse(expected));
});
