import { expect, it } from "bun:test";
import { authenticateKey } from "../../../../src/application/identity/authenticate";
import { credentials } from "../../../../src/domain/identity/access";

const primary = "x".repeat(32);
const writer = "w".repeat(32);
const parse = (entries: unknown[]) =>
	credentials(JSON.stringify(entries), primary, "admin", "https://go.test");
const valid = { key: writer, name: "writer" };
it.each([
	["reused primary secret", { key: primary }],
	["primary name", { name: "admin" }],
	["empty name", { name: "  " }],
	["trailing whitespace", { name: "writer " }],
	["short secret", { key: "x".repeat(31) }],
	["unknown role", { authorOny: true }],
	["non-boolean switch", { enabled: 1 }],
	["null role", { noOrphanVisits: null }],
	["ambiguous date", { expiresAt: "2026-01-01" }],
	["rolled date", { expiresAt: "2099-02-31T00:00:00Z" }],
	["primary domain", { domain: "GO.test:443" }],
	["authority with path", { domain: "go.test/path" }],
] as const)("rejects %s", (_label, override) =>
	expect(() => parse([{ ...valid, ...override }])).toThrow("API_KEY"),
);

it.each([
	["name", { key: "k".repeat(32) }],
	["secret", { name: "other" }],
] as const)("disabled credentials still reserve their %s", (_field, change) =>
	expect(() =>
		parse([
			{ ...valid, enabled: false },
			{ ...valid, ...change },
		]),
	).toThrow("API_KEYS"),
);

it.each([
	[-1, true],
	[0, false],
	[1, false],
] as const)("checks expiry at offset %d milliseconds", async (offset, allowed) => {
	const expiresAt = "2026-01-01T12:00:00+02:00";
	const keys = parse([
		{ ...valid, expiresAt, authorOnly: true, domain: "Links.Test:443", noOrphanVisits: true },
	]);
	const result = await authenticateKey(
		primary,
		"admin",
		keys,
		async (key) => key === writer,
		Date.parse("2026-01-01T10:00:00Z") + offset,
	);
	expect(result).toEqual(
		allowed
			? { keyName: "writer", scope: { author: "writer", domain: "links.test", noOrphanVisits: true } }
			: null,
	);
});
it.each(["admin", "writer"])("rejects a managed principal shadowing %s", async (name) => {
	const result = await authenticateKey(
		primary,
		"admin",
		parse([valid]),
		async () => false,
		0,
		async () => ({ keyName: name, scope: {} }),
	);
	expect(result).toBeNull();
});
it("missing environment and managed credentials fail closed", async () => {
	expect(
		await authenticateKey(
			"",
			"",
			undefined,
			async (secret) => !secret,
			0,
			async () => null,
		),
	).toBeNull();
});
