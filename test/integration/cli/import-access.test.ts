import { expect, test } from "bun:test";
import {
	apiKeyHash,
	managedApiKeys,
	managedKeyLookup,
} from "../../../src/infrastructure/bun/database/api-keys";
import { importShlinkAccess } from "../../../src/infrastructure/bun/database/shlink-access";
import { localBinding, openDatabase } from "../../../src/infrastructure/bun/database/sqlite";
import { insertImportedLink } from "../../../src/infrastructure/database/links/import-history";

const secret = crypto.randomUUID();
const key = {
	id: "12",
	name: "writer",
	hash: apiKeyHash(secret),
	enabled: true,
	expiresAt: null,
	authorOnly: true,
	domain: null,
	noOrphanVisits: true,
};
const owner = { code: "old", domain: null, longUrl: "https://example.org/a", keyId: key.id };

test("replaying a migration cannot re-enable a key or change its permissions or secret", async () => {
	const sqlite = openDatabase();
	const db = localBinding(sqlite);
	const lookup = managedKeyLookup(db);
	try {
		await importShlinkAccess(db, [key], []);
		for (const conflict of [
			{ ...key, authorOnly: false },
			{ ...key, noOrphanVisits: false },
			{ ...key, name: "renamed" },
			{ ...key, hash: apiKeyHash("another") },
			{ ...key, expiresAt: 123456789 },
			{ ...key, domain: "other.test" },
		]) {
			await expect(importShlinkAccess(db, [conflict], [])).rejects.toThrow("conflict");
		}
		expect(await lookup(secret)).toMatchObject({ scope: { author: "writer", noOrphanVisits: true } });
		await managedApiKeys(db).disable(key.name);
		await expect(importShlinkAccess(db, [key], [])).rejects.toThrow("conflict");
		expect(await lookup(secret)).toBeNull();
	} finally {
		sqlite.close();
	}
});

test("ownership follows regenerated codes and aborts the credential batch on a mismatch", async () => {
	const sqlite = openDatabase();
	const db = localBinding(sqlite);
	try {
		await insertImportedLink(
			db,
			{ source: "shlink", code: owner.code, domain: "" },
			{
				code: "generated",
				longUrl: owner.longUrl,
				tags: [],
				title: null,
				created: new Date().toISOString(),
				validSince: null,
				validUntil: null,
				maxVisits: null,
				crawlable: false,
				forwardQuery: true,
				rules: "[]",
			},
		);
		for (const mismatch of [
			{ ...owner, longUrl: "https://other.test" },
			{ ...owner, domain: "team.test" },
		]) {
			await expect(importShlinkAccess(db, [key], [mismatch])).rejects.toThrow("conflict");
			expect(await managedKeyLookup(db)(secret)).toBeNull();
		}
		await importShlinkAccess(db, [key], [owner]);
		const second = { ...key, name: "second", hash: apiKeyHash("another") };
		await expect(importShlinkAccess(db, [second], [owner])).rejects.toThrow("conflict");
		expect(await managedKeyLookup(db)("another")).toBeNull();
		expect(sqlite.query("SELECT managed_api_key_id FROM links WHERE code = 'generated'").get()).toEqual({
			managed_api_key_id: (await managedKeyLookup(db)(secret))?.managedKeyId,
		});
	} finally {
		sqlite.close();
	}
});
