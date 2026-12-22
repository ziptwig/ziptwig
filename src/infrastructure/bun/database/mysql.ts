import { SQL as Pool } from "bun";
import type { SQL } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import type { Database, MysqlSession } from "../../database/connection";
import { migrateMysql } from "../migrations/mysql";

const dialect = new MySqlDialect();

function session(connection: Pick<Pool, "unsafe">): MysqlSession {
	function rows<T>(statement: SQL) {
		const { sql, params } = dialect.sqlToQuery(statement);
		return connection.unsafe<T[] & { count: number }>(sql, params);
	}
	return {
		all: rows,
		async first<T>(query: SQL) {
			return (await rows<T>(query))[0] ?? null;
		},
		async execute(query) {
			return (await rows(query)).count;
		},
	};
}

export function mysql(url: string, max = 8) {
	if (!/^(mysql|mariadb):\/\//.test(url))
		throw new Error("DATABASE_URL must be a MySQL or MariaDB connection string.");
	const target = URL.parse(url.replace(/^mariadb:/, "mysql:"));
	if (!target?.hostname || target.pathname.length <= 1)
		throw new Error("DATABASE_URL must include a MySQL host and database name.");
	const allowPublicKeyRetrieval = target.searchParams.get("allowPublicKeyRetrieval") === "true";
	if (allowPublicKeyRetrieval && !["127.0.0.1", "[::1]"].includes(target.hostname))
		throw new Error(
			"MySQL public key retrieval requires a loopback address. Use TLS for remote databases.",
		);
	target.searchParams.delete("allowPublicKeyRetrieval");
	const pool = new Pool(target.href, {
		max,
		idleTimeout: 20,
		connectionTimeout: 8,
		allowPublicKeyRetrieval,
		foundRows: true,
	});
	const store: Extract<Database, { dialect: "mysql" }> = {
		dialect: "mysql",
		...session(pool),
		transaction(work, mode = "write") {
			return pool.begin(async (tx) => {
				// Lock a permanent row before the first snapshot read of a catalog mutation.
				// Redirects lock only the link they consume.
				if (mode === "write") await tx`SELECT domain FROM domains WHERE domain = '' FOR UPDATE`;
				return work(session(tx));
			});
		},
		batch<T>(queries: SQL[], mode: "read" | "write" = "write") {
			return store.transaction<T[][]>(async (tx) => {
				const results: T[][] = [];
				for (const query of queries) results.push(await tx.all<T>(query));
				return results;
			}, mode);
		},
	};
	return { store, close: () => pool.close(), migrate: () => migrateMysql(pool) };
}
