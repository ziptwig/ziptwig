import { SQL as Pool } from "bun";
import { type SQL, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sql";
import type { Database } from "../../database/connection";
import { migratePostgres } from "../migrations/postgres";

export function postgres(url: string, max = 4) {
	if (!/^postgres(?:ql)?:\/\//.test(url))
		throw new Error("DATABASE_URL must be a PostgreSQL connection string.");
	const pool = new Pool(url, { max, prepare: false, idleTimeout: 20, connectionTimeout: 8 });
	const db = drizzle(pool);
	// Drizzle's Bun SQL driver erases row types for raw projections.
	async function rows<T>(executor: Pick<typeof db, "execute">, query: SQL) {
		return (await executor.execute(query)) as T[];
	}
	const store: Database = {
		dialect: "pg",
		all<T>(query: SQL) {
			return rows<T>(db, query);
		},
		async first<T>(query: SQL) {
			return (await store.all<T>(query))[0] ?? null;
		},
		async batch<T>(queries: SQL[], mode = "write") {
			return db.transaction(
				async (tx) => {
					// Serialize multi-step catalog mutations before their first read. Redirects use row locks instead.
					if (mode === "write") await tx.execute(sql`SELECT pg_advisory_xact_lock(17473065)`);
					const results: T[][] = [];
					for (const query of queries) results.push(await rows<T>(tx, query));
					return results;
				},
				mode === "read" ? { isolationLevel: "repeatable read", accessMode: "read only" } : undefined,
			);
		},
	};
	return {
		store,
		close: () => pool.close(),
		migrate: () => migratePostgres(pool),
	};
}
