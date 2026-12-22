import { expect, it } from "bun:test";
import {
	parseRules,
	type RedirectRule,
	selectRedirectTarget,
} from "../../../../src/domain/redirects/rule";

const selected = "https://dest.test/selected";
const next = "https://dest.test/next";
const facts = {
	query: "",
	classifyClient: () => undefined,
	language: null,
	ip: null,
	country: null,
	city: null,
};

it.each([
	["en-US", undefined],
	["en-;q=0.1&q=1", selected],
	["en-;z=1&q=0.8", undefined],
	["*;q=1", undefined],
	["fr, en-;q=0.9", selected],
] as const)("matches the complete locale and quality for %s", (language, expected) => {
	const rules = [
		{
			longUrl: selected,
			priority: 1,
			conditions: [{ type: "language", matchKey: null, matchValue: "en-" }],
		},
	] satisfies RedirectRule[];
	expect(selectRedirectTarget(rules, { ...facts, language }, "UTC")).toBe(expected);
});

it.each([
	["", undefined],
	["key", selected],
	["key=0", selected],
	["key=00", next],
	["key=&key[]=x", next],
	["key[]=x&key=", selected],
] as const)("distinguishes valueless, array and absent parameters for %s", (query, expected) => {
	const rules = [
		{ longUrl: "https://dest.test/empty", priority: 1, conditions: [] },
		{
			longUrl: selected,
			priority: 2,
			conditions: [{ type: "valueless-query-param", matchKey: "key", matchValue: null }],
		},
		{
			longUrl: next,
			priority: 3,
			conditions: [{ type: "any-value-query-param", matchKey: "key", matchValue: null }],
		},
	] satisfies RedirectRule[];
	expect(selectRedirectTarget(rules, { ...facts, query }, "UTC")).toBe(expected);
});

it.each([
	["PL", selected],
	["US", undefined],
] as const)("matches a console country condition case-insensitively (%s)", (country, expected) => {
	const rules = [
		{
			longUrl: selected,
			priority: 1,
			conditions: [{ type: "geolocation-country-code", matchKey: null, matchValue: "pl" }],
		},
	] satisfies RedirectRule[];
	expect(selectRedirectTarget(rules, { ...facts, country }, "UTC")).toBe(expected);
});

it.each(["", "0x2", "1.5", "9007199254740991"])(
	"rejects ambiguous or overflowing rule priorities (%j)",
	(index) => {
		expect(parseRules({ [index]: { longUrl: selected, conditions: [] } }, "UTC")).toEqual({
			kind: "invalid-priority",
		});
	},
);
