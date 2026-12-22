import type { Database } from "bun:sqlite";
import { type SQL, sql, type TablesRelationalConfig } from "drizzle-orm";
import { SQLiteBunSession } from "drizzle-orm/bun-sqlite/session";
import { SQLiteSyncDialect } from "drizzle-orm/sqlite-core";
import { sqliteJournal, sqliteMigrationFiles } from "../../database/migrations";
import { embeddedMigrations } from "./embedded";
import { adoptLegacy, firstSchema } from "./legacy";

const dialect = new SQLiteSyncDialect();
const migrations = embeddedMigrations(sqliteMigrationFiles);
const [baseline] = migrations;

class LockedMigrationSession extends SQLiteBunSession<Record<string, unknown>, TablesRelationalConfig> {
	override run(query: SQL) {
		// Drizzle's synchronous dialect checks the journal before BEGIN. Its
		// transaction belongs inside the IMMEDIATE transaction we already hold.
		switch (dialect.sqlToQuery(query).sql) {
			case "BEGIN":
				return super.run(sql`SAVEPOINT drizzle_migration`);
			case "COMMIT":
				return super.run(sql`RELEASE SAVEPOINT drizzle_migration`);
			case "ROLLBACK":
				return super.run(sql`ROLLBACK TO SAVEPOINT drizzle_migration`);
			default:
				return super.run(query);
		}
	}
}

export function migrateSQLite(db: Database) {
	db.transaction(() => {
		const version = db.query<{ user_version: number }, []>("PRAGMA user_version").get()?.user_version;
		if (version !== 0 && version !== 1) throw new Error("Unsupported SQLite schema version.");
		if (version === 1) {
			db.run(sqliteJournal);
			const row = db
				.query<{ latest: number | null }, []>(
					"SELECT MAX(created_at) AS latest FROM __drizzle_migrations",
				)
				.get();
			for (const sql of adoptLegacy(baseline, row?.latest ?? firstSchema, "sqlite")) db.run(sql);
		}
		dialect.migrate(migrations, new LockedMigrationSession(db, dialect, undefined), undefined);
		if (version === 0) db.run("PRAGMA user_version=1");
	}).immediate();
}
