import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { openDatabase } from "../../../src/infrastructure/bun/database/sqlite";
import { sqliteJournal } from "../../../src/infrastructure/database/migrations";
import baseline from "./legacy-sqlite.sql" with { type: "text" };

for (const state of ["fresh", "legacy"]) {
	test(`SQLite migrates a ${state} database without resetting it on reopen`, async () => {
		const path = `${Bun.env.TMPDIR ?? "/tmp"}/ziptwig-migration-${crypto.randomUUID()}.sqlite`;
		const insertLink =
			"INSERT INTO links (code, long_url, created_at) VALUES ('keep', 'https://go.test', '')";
		try {
			if (state === "legacy") {
				using legacy = new Database(path, { create: true });
				legacy.run(baseline);
				legacy.run(`PRAGMA user_version=1; ${insertLink}`);
			}
			{
				using db = openDatabase(path);
				if (state === "fresh") db.run(insertLink);
				db.run(
					"INSERT INTO ziptwig_api_keys (name, key_hash, key_id, ordinal) VALUES ('operator', 'hash', 'id', 1)",
				);
			}
			using reopened = openDatabase(path);
			expect(reopened.query("SELECT long_url FROM links WHERE code = 'keep'").get()).toEqual({
				long_url: "https://go.test",
			});
			expect(reopened.query("SELECT name FROM ziptwig_api_keys").get()).toEqual({ name: "operator" });
		} finally {
			await Bun.file(path).delete();
		}
	});
}

for (const state of ["CLI-created", "journaled"]) {
	test(`SQLite upgrades ${state} keys without reattaching a deleted key's links`, async () => {
		const path = `${Bun.env.TMPDIR ?? "/tmp"}/ziptwig-migration-${crypto.randomUUID()}.sqlite`;
		try {
			{
				using legacy = new Database(path, { create: true });
				legacy.run(baseline);
				legacy.run(`CREATE TABLE ziptwig_api_keys (
				name TEXT NOT NULL PRIMARY KEY, key_hash TEXT UNIQUE, expires_at BIGINT,
				enabled INTEGER DEFAULT 1, author_only INTEGER DEFAULT 0, domain TEXT,
				no_orphan_visits INTEGER DEFAULT 0, ordinal BIGINT NOT NULL
			);`);
				if (state === "journaled") {
					legacy.run("ALTER TABLE visits ADD COLUMN remote_addr TEXT");
					legacy.run(sqliteJournal);
					legacy.run("INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)", [
						"legacy",
						1797897600002,
					]);
				}
				legacy.run(`INSERT INTO ziptwig_api_keys (name, key_hash, domain, ordinal) VALUES
				('active', 'hash', 'role-only.test', 1), ('retired', NULL, NULL, 2)`);
				legacy.run(`INSERT INTO links (code, long_url, created_at, api_key_name) VALUES
				('keep', 'https://go.test', '', 'active'),
				('orphan', 'https://go.test', '', 'retired'),
				('external', 'https://go.test', '', 'externally-configured')`);
				legacy.run(`INSERT INTO visits (link_id,domain,visited_at,referer,user_agent,location,potential_bot,visited_url)
				SELECT id,'','','','','{}',0,'https://go.test/keep' FROM links WHERE code='keep'`);
				legacy.run("PRAGMA user_version=1");
			}
			using upgraded = openDatabase(path);
			expect(upgraded.query("SELECT COUNT(*) AS entries FROM __drizzle_migrations").get()).toEqual({
				entries: 1,
			});
			expect(
				upgraded
					.query(`SELECT total, visited_url FROM links JOIN visits ON visits.link_id = links.id
			WHERE code='keep'`)
					.get(),
			).toEqual({ total: 1, visited_url: "https://go.test/keep" });
			upgraded.run("UPDATE ziptwig_api_keys SET name = 'renamed' WHERE name = 'active'");
			upgraded.run(
				"INSERT INTO ziptwig_api_keys (name, key_hash, key_id, ordinal) VALUES ('retired', 'new', 'new', 3)",
			);
			expect(
				upgraded
					.query(`SELECT code, COALESCE(k.name, l.api_key_name) AS author
			FROM links l LEFT JOIN ziptwig_api_keys k ON l.managed_api_key_id = k.key_id ORDER BY code`)
					.all(),
			).toEqual([
				{ code: "external", author: "externally-configured" },
				{ code: "keep", author: "renamed" },
				{ code: "orphan", author: null },
			]);
			expect(
				upgraded.query("SELECT id FROM ziptwig_domain_ids WHERE authority = 'role-only.test'").get(),
			).toEqual({ id: 1 });
		} finally {
			await Bun.file(path).delete();
		}
	});
}
