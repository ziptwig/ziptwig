import { type SQL, sql } from "drizzle-orm";
import type { Window } from "../../domain/shared/pagination";

// Infrastructure contract. Application ports expose operations, not statements or drivers.
type Row = Record<string, unknown>;
export interface Database {
	readonly dialect: "sqlite" | "pg";
	first<T = Row>(query: SQL): Promise<T | null>;
	all<T = Row>(query: SQL): Promise<T[]>;
	batch<T = Row>(queries: SQL[], mode?: "read" | "write"): Promise<T[][]>;
}

export async function hasDefaultDomain(db: Database) {
	return !!(await db.first(sql`SELECT 1 FROM domains WHERE domain = ''`));
}

export async function readPage<T>(db: Database, query: SQL, window: Window) {
	if (window.size !== null) return counted<T>(db, query, window.size, window.offset);
	const data = await db.all<T>(query);
	return { data, total: data.length };
}

export async function counted<T>(db: Database, query: SQL, limit: number, offset: number) {
	const [count, data] = await db.batch(
		[
			sql`SELECT count(*) AS n FROM (${query}) AS matches`,
			sql`${query} LIMIT ${limit} OFFSET ${offset}`,
		],
		"read",
	);
	// The driver exposes one row type for the entire batch. Only the second result uses the caller's projection.
	return { total: Number(count[0].n), data: data as T[] };
}

export function jsonEach(db: Database, expr: SQL) {
	return db.dialect === "pg" ? sql`json_array_elements_text((${expr})::json)` : sql`json_each(${expr})`;
}

// Literal filtering (e.g. visit domains) is distinct from Shlink list search patterns.
export function contains(db: Database, column: SQL, term: string) {
	return db.dialect === "pg"
		? sql`strpos(lower(${column}), lower(${term})) > 0`
		: sql`instr(lower(${column}), lower(${term})) > 0`;
}
