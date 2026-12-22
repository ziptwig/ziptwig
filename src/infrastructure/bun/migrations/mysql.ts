import type { SQL } from "bun";
import schema from "../../../../migrations/mysql/0001_schema.sql" with { type: "text" };
import { embeddedMigrations } from "./embedded";

// Query revisions are only used by SQLite and PostgreSQL.
const migrations = embeddedMigrations([schema, null]);

export async function migrateMysql(pool: SQL) {
	// DDL implicitly commits. Hold a session lock across the journal and replayable statements.
	const connection = await pool.reserve();
	try {
		const [lock] =
			await connection`SELECT GET_LOCK(SHA2(CONCAT('ziptwig:', DATABASE()), 256), 30) AS acquired`;
		if (Number(lock.acquired) !== 1) throw new Error("Could not acquire the schema migration lock.");
		try {
			await connection`CREATE TABLE IF NOT EXISTS __drizzle_migrations (
				created_at BIGINT PRIMARY KEY, hash CHAR(64) NOT NULL
			) ENGINE=InnoDB`;
			for (const { sql, folderMillis, hash } of migrations) {
				const [applied] =
					await connection`SELECT hash FROM __drizzle_migrations WHERE created_at = ${folderMillis}`;
				if (applied) {
					if (applied.hash !== hash) throw new Error("MySQL migration checksum mismatch.");
					continue;
				}
				for (const statement of sql) await connection.unsafe(statement).simple();
				await connection`INSERT INTO __drizzle_migrations (created_at, hash) VALUES (${folderMillis}, ${hash})`;
			}
		} finally {
			await connection`SELECT RELEASE_LOCK(SHA2(CONCAT('ziptwig:', DATABASE()), 256))`;
		}
	} finally {
		connection.release();
	}
}
