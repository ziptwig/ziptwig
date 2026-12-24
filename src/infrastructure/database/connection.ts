import { type SQL, sql } from "drizzle-orm";
import type { Window } from "../../domain/shared/pagination";

// Infrastructure contract. Application ports expose operations, not statements or drivers.
type Row = Record<string, unknown>;
interface Session {
	first<T = Row>(query: SQL): Promise<T | null>;
	all<T = Row>(query: SQL): Promise<T[]>;
}

export interface MysqlSession extends Session {
	execute(query: SQL): Promise<number>;
}

type Backend =
	| { readonly dialect: "sqlite"; insertVisit?(query: SQL): Promise<{ id: number } | null> }
	| { readonly dialect: "pg" | "mssql" }
	| (MysqlSession & {
			readonly dialect: "mysql";
			transaction<T>(
				work: (tx: MysqlSession) => Promise<T>,
				mode?: "read" | "write" | "visit",
			): Promise<T>;
	  });

export type Database = Session &
	Backend & {
		batch<T = Row>(queries: SQL[], mode?: "read" | "write"): Promise<T[][]>;
	};

export async function hasDefaultDomain(db: Database) {
	return !!(await db.first(sql`SELECT 1 FROM domains WHERE domain = ''`));
}

type PageQuery = { rows: SQL; orderBy: SQL; matches?: SQL };

export async function readPage<T>(db: Database, query: PageQuery, window: Window) {
	if (window.size !== null) return counted<T>(db, query, window.size, window.offset);
	const data = await db.all<T>(sql`${query.rows} ${query.orderBy}`);
	return { data, total: data.length };
}

export function pageLimit(db: Database, limit: number, offset = 0) {
	return db.dialect === "mssql"
		? sql`OFFSET ${offset} ROWS FETCH NEXT ${limit} ROWS ONLY`
		: sql`LIMIT ${limit} OFFSET ${offset}`;
}

// Network backends with bounded index keys seek on the full slug digest, then verify the slug itself.
export function exactCode(db: Database, code: SQL | string) {
	if (db.dialect === "mssql")
		return sql`code_digest = HASHBYTES('SHA2_256', ${code}) AND code = ${code}`;
	if (db.dialect === "mysql") return sql`code_digest = UNHEX(SHA2(${code}, 256)) AND code = ${code}`;
	return sql`code = ${code}`;
}

export function crossJson(db: Database, expression: SQL) {
	return db.dialect === "mssql"
		? sql`CROSS APPLY OPENJSON(${expression})`
		: sql`CROSS JOIN ${jsonEach(db, expression)}`;
}

export function changed(db: Database, query: SQL, column: SQL) {
	return db.dialect === "mssql"
		? sql`${query}; SELECT 1 AS changed WHERE @@ROWCOUNT > 0`
		: sql`${query} RETURNING ${column}`;
}

export async function counted<T>(db: Database, query: PageQuery, limit: number, offset: number) {
	// Count the same snapshot without sorting all matches before limiting the page.
	const [count, data] = await db.batch(
		[
			sql`SELECT count(*) AS n FROM (${query.matches ?? query.rows}) AS matches`,
			sql`${query.rows} ${query.orderBy} ${pageLimit(db, limit, offset)}`,
		],
		"read",
	);
	// The driver exposes one row type for the entire batch. Only the second result uses the caller's projection.
	return { total: Number(count[0].n), data: data as T[] };
}

export function jsonEach(db: Database, expr: SQL) {
	if (db.dialect === "mssql") return sql`OPENJSON(${expr})`;
	if (db.dialect === "mysql")
		return sql`JSON_TABLE(${expr}, '$[*]' COLUMNS(value LONGTEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin PATH '$'))`;
	return db.dialect === "pg" ? sql`json_array_elements_text((${expr})::json)` : sql`json_each(${expr})`;
}

// Literal filtering (e.g. visit domains) is distinct from Shlink list search patterns.
export function contains(db: Database, column: SQL, term: string) {
	if (db.dialect === "mssql")
		return term.length > 4000
			? sql`dbo.ziptwig_long_match(lower(${column}), lower(${term}), 1) = 1`
			: sql`CHARINDEX(lower(${term}), lower(${column})) > 0`;
	return db.dialect === "pg"
		? sql`strpos(lower(${column}), lower(${term})) > 0`
		: sql`instr(lower(${column}), lower(${term})) > 0`;
}
