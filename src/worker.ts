import type { SQL } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { SQLiteAsyncDialect } from "drizzle-orm/sqlite-core";
import app from "./adapters/http/router";
import type { Database } from "./infrastructure/database/connection";
import type { Env } from "./runtime/settings";

type Bindings = Omit<Env, "DB"> & { DB: D1Database };
const dialect = new SQLiteAsyncDialect();
function d1(binding: D1Database): Database {
	const db = drizzle(binding);
	return {
		dialect: "sqlite",
		async first<T>(query: SQL) {
			return (await db.get<T>(query)) ?? null;
		},
		async all<T>(query: SQL) {
			return db.all<T>(query);
		},
		async batch<T>(queries: SQL[]) {
			// Drizzle's raw SQL batch path expects a prepared .stmt on bound queries.
			// Compile with its dialect, then hand the entire transaction to D1.
			const statements = queries.map((query) => {
				const { sql, params } = dialect.sqlToQuery(query);
				return binding.prepare(sql).bind(...params);
			});
			return (await binding.batch<T>(statements)).map((result) => result.results);
		},
	};
}
export default {
	fetch(request: Request, env, ctx) {
		return app.fetch(request, { ...env, DB: d1(env.DB) }, ctx);
	},
} satisfies ExportedHandler<Bindings>;
