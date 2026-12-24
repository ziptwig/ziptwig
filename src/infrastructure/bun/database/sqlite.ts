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

type PendingVisit = {
	query: SQL;
	resolve: (row: { id: number } | null) => void;
	reject: (error: unknown) => void;
};

export function localBinding(client: Database): Store {
	function rows<T>(query: SQL) {
		const { sql, params } = dialect.sqlToQuery(query);
		// Drizzle's Bun session prepares on every call. Cache only the SQL in Bun's
		// bounded per-connection cache and rebind Drizzle's untyped parameters each time.
		return client.query<T, SQLQueryBindings[]>(sql).all(...(params as SQLQueryBindings[]));
	}
	// Share a WAL commit among visits ready in the same event-loop turn. Each
	// guarded INSERT sees the preceding trigger updates, even for the same link.
	const pending: PendingVisit[] = [];
	const insert = (query: SQL) => rows<{ id: number }>(query)[0] ?? null;
	const isolatedInsert = client.transaction(insert);
	const commit = client.transaction(() =>
		pending.map(({ query, reject }) => {
			try {
				// Nested transactions isolate statement failures with a savepoint.
				return isolatedInsert(query);
			} catch (error) {
				if (!client.inTransaction) throw error;
				reject(error);
				return undefined;
			}
		}),
	);
	function flush() {
		try {
			if (pending.length === 1) {
				const visit = pending[0];
				visit.resolve(insert(visit.query));
				return;
			}
			const results = commit.immediate();
			for (const [index, row] of results.entries()) {
				if (row !== undefined) pending[index].resolve(row);
			}
		} catch (error) {
			for (const visit of pending) visit.reject(error);
		} finally {
			pending.length = 0;
		}
	}
	let scheduled = false;
	return {
		dialect: "sqlite",
		insertVisit(query) {
			const { promise, resolve, reject } = Promise.withResolvers<{ id: number } | null>();
			pending.push({ query, resolve, reject });
			if (!scheduled) {
				scheduled = true;
				setImmediate(() => {
					scheduled = false;
					if (pending.length) flush();
				});
			}
			if (pending.length === 64) flush();
			return promise;
		},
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
