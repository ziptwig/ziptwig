import { expect, test } from "bun:test";
import { matchesAddress, trackingExclusions } from "../../../../src/domain/visits/address";

test.each([
	["192.0.2.0", "192.0.2.0/31", true],
	["192.0.2.1", "192.0.2.0/31", true],
	["192.0.2.2", "192.0.2.0/31", false],
	["192.0.2.2", "192.*.2.0/24", true],
	["192.0.3.2", "192.*.2.0/24", false],
	["192.0.2.1", "*.0.*.1", true],
	["::ffff:192.0.2.1", "192.0.2.*", true],
	["::ffff:192.0.2.1", "::ffff:192.0.2.0/120", true],
	["2001:db8::1", "0.0.0.0/0", false],
	["2001:db8:0:1::1", "2001:db8::/63", true],
	["2001:db8:0:2::1", "2001:db8::/63", false],
	[null, "::/0", false],
	["192.0.2.*", "192.0.2.*", false],
	["192.0.2.1/32", "192.0.2.*", false],
] as const)("peer %s against %s", (peer, range, expected) =>
	expect(matchesAddress(peer, range)).toBe(expected),
);

test.each(["192.0.2.0/33", "2001:db8::/129", "192.*.256.0", "192.0.2.1,", "*", "::/1/1"])(
	"invalid tracking exclusion %s rejects the list",
	(bad) => expect(() => trackingExclusions(`198.51.100.1,${bad}`)).toThrow("DISABLE_TRACKING_FROM"),
);
