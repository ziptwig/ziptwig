import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readShlinkSource } from "../../../src/infrastructure/bun/database/shlink-source";

const adminHash = "2c26b46b68ffc68ff99b453c1d30413413422d706483bfa0f98a5e886266e7ae";
const readerHash = "fcde2b2edba56bf408601fb721fe9b5c338d10ee429ea04fae5511b68fbf8fb9";

async function fixture(run: (location: string, db: Database) => Promise<void>) {
	const dir = mkdtempSync(join(tmpdir(), "ziptwig-shlink-source-"));
	const location = join(dir, "database.sqlite");
	const db = new Database(location);
	try {
		// Projections of the tables created by Shlink 5.2.1, with its SQLite column types.
		db.run(`CREATE TABLE api_keys (id INTEGER PRIMARY KEY, "key" VARCHAR(255) NOT NULL,
			name VARCHAR(255), expiration_date DATETIME, enabled BOOLEAN NOT NULL);
			CREATE TABLE api_key_roles (id INTEGER PRIMARY KEY, role_name VARCHAR(255) NOT NULL,
				meta CLOB NOT NULL, api_key_id BIGINT NOT NULL);
			CREATE TABLE domains (id INTEGER PRIMARY KEY, authority VARCHAR(255) NOT NULL);
			CREATE TABLE short_urls (id INTEGER PRIMARY KEY, short_code VARCHAR(255) NOT NULL,
				original_url CLOB NOT NULL, domain_id BIGINT, author_api_key_id BIGINT);
			INSERT INTO domains VALUES (41, 'team.test'), (42, 'other.test');
			INSERT INTO api_key_roles VALUES (1, 'AUTHORED_SHORT_URLS', '[]', 8),
				(2, 'DOMAIN_SPECIFIC', '{"domain_id":"41","authority":"other.test"}', 8),
				(3, 'NO_ORPHAN_VISITS', '[]', 8);
			INSERT INTO short_urls VALUES (1, 'same', 'https://dest.test/default', NULL, 7),
				(2, 'same', 'https://dest.test/team', 41, 8), (3, 'anonymous', 'https://dest.test/anon', NULL, NULL);`);
		const insert = db.query(
			'INSERT INTO api_keys (id, name, "key", expiration_date, enabled) VALUES (?, ?, ?, ?, ?)',
		);
		// Shlink uses a custom initial key verbatim as its fallback name.
		insert.run(7, "foo", adminHash, null, 1);
		insert.run(8, "reader", readerHash, "2032-01-03 04:05:06", 0);
		await run(location, db);
	} finally {
		db.close();
		rmSync(dir, { recursive: true, force: true });
	}
}

test("uses domain IDs, keeps ownership distinct, preserves expiry and drops plaintext fallback names", async () => {
	await fixture(async (location, db) => {
		const { keys, owners } = await readShlinkSource(location, "Europe/Paris", true);
		expect(keys).toEqual([
			{
				id: "7",
				name: "shlink-key-7",
				hash: adminHash,
				enabled: true,
				expiresAt: null,
				authorOnly: false,
				noOrphanVisits: false,
				domain: null,
			},
			{
				id: "8",
				name: "reader",
				hash: readerHash,
				enabled: false,
				expiresAt: Date.UTC(2032, 0, 3, 3, 5, 6),
				authorOnly: true,
				noOrphanVisits: true,
				domain: "team.test",
			},
		]);
		expect(owners).toEqual([
			{ code: "same", domain: null, longUrl: "https://dest.test/default", keyId: "7" },
			{ code: "same", domain: "team.test", longUrl: "https://dest.test/team", keyId: "8" },
		]);
		db.run("DROP TABLE short_urls");
		expect(await readShlinkSource(location, "Europe/Paris", false)).toEqual({ keys, owners: [] });
	});
});

test("rejects roles that could accidentally broaden access without leaking role data", async () => {
	await fixture(async (location, db) => {
		const change = db.query("UPDATE api_key_roles SET role_name = ?, meta = ? WHERE id = 2");
		for (const [role, meta] of [
			["MYSTERY_fixture-secret", "[]"],
			["DOMAIN_SPECIFIC", "malformed_fixture-secret"],
			["DOMAIN_SPECIFIC", '{"domain_id":"99","authority":"fixture-secret.test"}'],
			["DOMAIN_SPECIFIC", '{"domain_id":41,"authority":"fixture-secret.test"}'],
			["NO_ORPHAN_VISITS", "[]"],
		] as const) {
			change.run(role, meta);
			const error = await readShlinkSource(location, "UTC", false).catch((error: unknown) => error);
			expect(error).toBeInstanceOf(Error);
			expect(String(error)).toContain("role");
			expect(String(error)).not.toContain("fixture-secret");
		}
	});
});

test("rejects plaintext keys, ambiguous names and invalid expiry instead of migrating them", async () => {
	await fixture(async (location, db) => {
		db.run("UPDATE api_keys SET name = 'shlink-key-7' WHERE id = 8");
		await expect(readShlinkSource(location, "UTC", false)).rejects.toThrow("names");
		db.run("UPDATE api_keys SET name = 'reader', expiration_date = 'tomorrow' WHERE id = 8");
		await expect(readShlinkSource(location, "UTC", false)).rejects.toThrow("expiration");
		db.run("UPDATE api_keys SET \"key\" = 'plaintext-fixture', expiration_date = NULL WHERE id = 8");
		const error = await readShlinkSource(location, "UTC", false).catch((error: unknown) => error);
		expect(error).toBeInstanceOf(Error);
		expect(String(error)).toContain("hash");
		expect(String(error)).not.toContain("plaintext-fixture");
	});
});

test("a missing source is not created and its location is omitted from errors", async () => {
	await fixture(async (location) => {
		const missing = join(location, "..", "sensitive-source.sqlite");
		const error = await readShlinkSource(missing, "UTC", false).catch((error: unknown) => error);
		expect(error).toBeInstanceOf(Error);
		expect(String(error)).not.toContain("sensitive-source.sqlite");
		expect(existsSync(missing)).toBe(false);
	});
});
