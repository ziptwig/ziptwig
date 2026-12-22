import type { SQL, TransactionSQL } from "bun";
import { BunSQLSession, BunSQLTransaction } from "drizzle-orm/bun-sql/session";
import { PgDialect } from "drizzle-orm/pg-core";
import schema from "../../../../migrations/postgres/0001_schema.sql" with { type: "text" };
import queryRevisions from "../../../../migrations/postgres/0002_query_revisions.sql" with {
	type: "text",
};
import { embeddedMigrations } from "./embedded";
import { adoptLegacy, firstSchema } from "./legacy";

const dialect = new PgDialect();
const migrations = embeddedMigrations([schema, queryRevisions]);
const [baseline] = migrations;
type EmptySchema = Record<string, never>;

class LockedMigrationSession extends BunSQLSession<TransactionSQL, EmptySchema, EmptySchema> {
	override transaction<T>(
		work: (tx: BunSQLTransaction<EmptySchema, EmptySchema>) => Promise<T>,
	): Promise<T> {
		// The dialect opens its own transaction after inspecting the journal.
		// Reuse the outer advisory-lock transaction and nest through a savepoint.
		return new BunSQLTransaction(dialect, this, undefined).transaction(work);
	}
}

export async function migratePostgres(pool: SQL) {
	await pool.begin(async (tx) => {
		await tx`SELECT pg_advisory_xact_lock(17473066)`;
		await tx`CREATE SCHEMA IF NOT EXISTS drizzle`;
		await tx`CREATE TABLE IF NOT EXISTS drizzle.__drizzle_migrations (
			id SERIAL PRIMARY KEY, hash TEXT NOT NULL, created_at BIGINT
		)`;
		const [history] = await tx`SELECT MAX(created_at) AS latest FROM drizzle.__drizzle_migrations`;
		let latest = history.latest;
		if (latest === null) {
			const [legacy] = await tx`SELECT to_regclass('ziptwig_migrations') IS NOT NULL AS present`;
			if (legacy.present && (await tx`SELECT 1 FROM ziptwig_migrations WHERE name='0001_schema'`).length)
				latest = firstSchema;
		}
		if (latest !== null) {
			for (const sql of adoptLegacy(baseline, Number(latest), "postgres")) await tx.unsafe(sql);
		}
		await dialect.migrate(migrations, new LockedMigrationSession(tx, dialect, undefined), {
			migrationsFolder: "",
		});
	});
}
