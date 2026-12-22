import { type SQL, sql } from "drizzle-orm";
import { CasingCache } from "drizzle-orm/casing";
import mssql from "mssql";
import schema from "../../../../migrations/sqlserver/0001_schema.sql" with { type: "text" };
import type { Database } from "../../database/connection";
import { embeddedMigrations } from "../migrations/embedded";

const casing = new CasingCache();

function configuration(raw: string, max: number): mssql.config {
	const url = URL.parse(raw);
	const invalid = new Error("Invalid SQL Server DATABASE_URL or MSSQL_POOL_SIZE.");
	if (
		url?.protocol !== "mssql:" ||
		!url.hostname ||
		!url.username ||
		!url.password ||
		!/^\/[^/]+$/.test(url.pathname) ||
		url.hash ||
		url.port === "0" ||
		!Number.isSafeInteger(max) ||
		max < 1
	)
		throw invalid;
	const trust = url.search === "?trustServerCertificate=true";
	if (url.search && (!trust || !["127.0.0.1", "[::1]"].includes(url.hostname))) throw invalid;
	try {
		return {
			user: decodeURIComponent(url.username),
			password: decodeURIComponent(url.password),
			server: url.hostname.replace(/^\[|\]$/g, ""),
			port: Number(url.port || 1433),
			database: decodeURIComponent(url.pathname.slice(1)),
			options: { encrypt: true, trustServerCertificate: trust },
			pool: { max, min: 0, idleTimeoutMillis: 20_000 },
			connectionTimeout: 8000,
		};
	} catch {
		throw invalid;
	}
}

// Driver error text can include login names, conflicting key values and SQL parameters.
function failure(error: unknown) {
	const number = error instanceof mssql.RequestError ? error.number : undefined;
	return new Error(
		number ? `SQL Server request failed (${number}).` : "SQL Server connection or request failed.",
	);
}

async function rows<T>(executor: mssql.ConnectionPool | mssql.Transaction, statement: SQL) {
	const request = executor.request();
	const { sql: text, params } = statement.toQuery({
		casing,
		escapeName: (name) => `[${name.replaceAll("]", "]]")}]`,
		escapeParam: (index) => `@arg${index}`,
		escapeString: (value) => `N'${value.replaceAll("'", "''")}'`,
	});
	for (const [index, value] of params.entries()) {
		const type =
			typeof value !== "number"
				? mssql.NVarChar(mssql.MAX)
				: !Number.isInteger(value)
					? mssql.Float
					: value < -2147483648 || value > 2147483647
						? mssql.BigInt
						: mssql.Int;
		request.input(`arg${index}`, type, value);
	}
	return (await request.query<T>(text)).recordset ?? [];
}

export async function sqlServer(url: string, max: number) {
	const pool = new mssql.ConnectionPool(configuration(url, max));
	pool.on("error", () => console.error("SQL Server pool connection failed."));
	try {
		await pool.connect();
	} catch (error) {
		throw failure(error);
	}
	async function transaction<T>(work: (tx: mssql.Transaction) => Promise<T>, read = false) {
		const tx = pool.transaction();
		let active = false;
		tx.on("rollback", () => {
			active = false;
		});
		try {
			await tx.begin(read ? mssql.ISOLATION_LEVEL.SERIALIZABLE : mssql.ISOLATION_LEVEL.READ_COMMITTED);
			active = true;
			if (!read)
				await tx.request().query(`DECLARE @status int;
    EXEC @status = sys.sp_getapplock @Resource = N'ziptwig.catalog', @LockMode = 'Exclusive',
     @LockOwner = 'Transaction', @LockTimeout = 8000;
    IF @status < 0 THROW 51000, 'Catalog lock unavailable', 1;`);
			const result = await work(tx);
			await tx.commit();
			return result;
		} catch (error) {
			if (active) await tx.rollback();
			throw failure(error);
		}
	}
	const store: Database = {
		dialect: "mssql",
		async all<T>(statement: SQL) {
			try {
				return await rows<T>(pool, statement);
			} catch (error) {
				throw failure(error);
			}
		},
		async first<T>(statement: SQL) {
			return (await store.all<T>(statement))[0] ?? null;
		},
		batch<T>(queries: SQL[], mode = "write") {
			return transaction(async (tx) => {
				const results: T[][] = [];
				for (const query of queries) results.push(await rows<T>(tx, query));
				return results;
			}, mode === "read");
		},
	};
	return {
		store,
		close: () => pool.close(),
		migrate: () =>
			transaction(async (tx) => {
				await tx.request().query(`IF OBJECT_ID('dbo.__drizzle_migrations', 'U') IS NULL
    CREATE TABLE dbo.__drizzle_migrations (created_at bigint PRIMARY KEY, hash char(64) NOT NULL)`);
				const { recordset } = await tx
					.request()
					.query<{ created_at: string }>(
						"SELECT MAX(created_at) AS created_at FROM dbo.__drizzle_migrations",
					);
				// Query revisions are only used by SQLite and PostgreSQL.
				for (const migration of embeddedMigrations([schema, null])) {
					if (Number(recordset[0].created_at) >= migration.folderMillis) continue;
					for (const query of migration.sql) await tx.request().batch(query);
					await rows(
						tx,
						sql`INSERT INTO dbo.__drizzle_migrations (created_at, hash) VALUES (${migration.folderMillis}, ${migration.hash})`,
					);
				}
			}),
	};
}
