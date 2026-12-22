import { Database } from "bun:sqlite";
import type { SQL } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import type { Database as Store } from "../../database/connection";
import { migrateSQLite } from "../migrations/sqlite";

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
	const db = drizzle(client);
	return {
		dialect: "sqlite",
		async first<T>(query: SQL) {
			// Drizzle's Bun get() returns positional values for unprojected SQL.
			return db.all<T>(query)[0] ?? null;
		},
		async all<T>(query: SQL) {
			return db.all<T>(query);
		},
		async batch<T>(queries: SQL[], mode = "write") {
			return db.transaction((tx) => queries.map((q) => tx.all<T>(q)), {
				behavior: mode === "read" ? "deferred" : "immediate",
			});
		},
	};
}
