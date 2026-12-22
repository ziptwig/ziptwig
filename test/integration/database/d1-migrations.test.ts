import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { d1Migrations } from "../../../src/infrastructure/bun/migrations/d1";
import baseline from "./legacy-sqlite.sql" with { type: "text" };

function restTransport(db: Database) {
	return d1Migrations(async (path, body) => {
		const statements = "batch" in body ? body.batch : [body];
		const execute = db.transaction(() =>
			statements.map(({ sql, params = [] }) => {
				const statement = db.prepare(sql);
				const results =
					path === "raw" ? { rows: statement.values(...params) } : statement.all(...params);
				return { success: true, results };
			}),
		);
		return execute.immediate();
	});
}

for (const state of ["fresh", "legacy"]) {
	test(`D1 migrates a ${state} database through REST without resetting it on repeat`, async () => {
		using db = new Database(":memory:");
		const insertLink =
			"INSERT INTO links (code, long_url, created_at) VALUES ('keep', 'https://go.test', '')";
		if (state === "legacy") {
			db.run(baseline);
			db.run(`CREATE TABLE ziptwig_migrations (name TEXT PRIMARY KEY NOT NULL) STRICT;
				INSERT INTO ziptwig_migrations VALUES ('0001_schema'); ${insertLink}`);
		}
		const migration = restTransport(db);
		expect(await migration.current()).toBe(false);
		await Promise.all([migration.migrate(), restTransport(db).migrate()]);
		if (state === "fresh") db.run(insertLink);
		db.run("INSERT INTO ziptwig_api_keys (name, ordinal) VALUES ('operator', 1)");
		await migration.migrate();
		expect(await migration.current()).toBe(true);
		expect(db.query("SELECT long_url FROM links WHERE code = 'keep'").get()).toEqual({
			long_url: "https://go.test",
		});
		expect(db.query("SELECT name FROM ziptwig_api_keys").get()).toEqual({ name: "operator" });
	});
}

test("D1 refuses deployment and rolls back the migration batch if DDL fails", async () => {
	using db = new Database(":memory:");
	db.run("CREATE TABLE links (created_by_operator TEXT)");
	const migration = restTransport(db);
	await expect(migration.migrate()).rejects.toThrow("links already exists");
	expect(await migration.current()).toBe(false);
	expect(
		db.query("SELECT name FROM sqlite_schema WHERE name IN ('domains', 'tags', 'links')").all(),
	).toEqual([{ name: "links" }]);
});
