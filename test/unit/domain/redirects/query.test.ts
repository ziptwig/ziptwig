import { expect, test } from "bun:test";
import { domainFilter, linkOrder, visibleAuthor } from "../../../../src/domain/links/filter";
import { queryPairs } from "../../../../src/domain/redirects/query";
import { pagination } from "../../../../src/domain/shared/pagination";

test.each([
	["a=%ff", "%FF"],
	["a=%c3%28", "%C3%28"],
	["a=+%20", "%20%20"],
	["a=%2B", "%2B"],
	["a=%7e", "~"],
	["a=%25ff", "%25ff"],
	["a=x=y", "x%3Dy"],
	["a=%", "%25"],
	["a=", ""],
	["a", null],
] as const)("preserves query bytes and presence for %s", (query, value) =>
	expect([...queryPairs(query)]).toEqual([["a", value]]),
);

test("canonical collisions preserve input order", () =>
	expect([...queryPairs("%61&b=2&a=3")]).toEqual([
		["a", null],
		["b", "2"],
		["a", "3"],
	]));
test.each([
	[null, null],
	["DEFAULT", ""],
	["default", undefined],
	["example.org:443", "example.org"],
	["example.org:80", "example.org:80"],
	["https://example.org", undefined],
	["", undefined],
] as const)("distinguishes omitted, default and invalid domain filters: %j", (input, result) =>
	expect(domainFilter("https://go.test", input)).toBe(result),
);
test.each([
	["owner", "owner"],
	["other", null],
	[null, null],
] as const)("restricted key may only filter by its own name: %j", (input, result) =>
	expect(visibleAuthor({ noOrphanVisits: true }, "owner", input)).toBe(result),
);
test.each(["id-DESC", "title-asc", "shortCode-", "visits-1", "dateCreated-RANDOM"])(
	"invalid sort expression %s",
	(value) => expect(linkOrder(value)).toBeNull(),
);
test("empty result has one page, not an unbounded page size", () =>
	expect(pagination({ currentPage: 1, offset: 0, size: null }, 0, 0)).toMatchObject({
		itemsPerPage: 1,
		pagesCount: 1,
	}));
test("out-of-range page is not an empty first page", () =>
	expect(pagination({ currentPage: 3, offset: 10, size: 5 }, 10, 0)).toBeNull());
