import { Database, type SQLQueryBindings } from "bun:sqlite";
import type { SQL } from "drizzle-orm";
import { SQLiteSyncDialect } from "drizzle-orm/sqlite-core";
import type { Database as Store } from "../../database/connection";
import { migrateSQLite } from "../migrations/sqlite";

const dialect = new SQLiteSyncDialect();

export function openDatabase(path = ":memory:") {
	const db = new Database(path, { create: true, strict: true });
	try {
		db.run("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;");
		migrateSQLite(db);
	} catch (error) {
		db.close();
		throw error;
	}
	return db;
}

export function localBinding(client: Database): Store {
	function rows<T>(query: SQL) {
		const { sql, params } = dialect.sqlToQuery(query);
		// Drizzle's Bun session prepares on every call. Cache only the SQL in Bun's
		// bounded per-connection cache and rebind Drizzle's untyped parameters each time.
		return client.query<T, SQLQueryBindings[]>(sql).all(...(params as SQLQueryBindings[]));
	}
	return {
		dialect: "sqlite",
		async first<T>(query: SQL) {
			return rows<T>(query)[0] ?? null;
		},
		async all<T>(query: SQL) {
			return rows<T>(query);
		},
		async batch<T>(queries: SQL[], mode = "write") {
			const batch = client.transaction(() => queries.map(rows<T>));
			return mode === "read" ? batch.deferred() : batch.immediate();
		},
	};
}
