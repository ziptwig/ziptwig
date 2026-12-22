import { drizzle } from "drizzle-orm/d1";
import { migrate } from "drizzle-orm/d1/migrator";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { z } from "zod";
import { sqliteJournal } from "../../database/migrations";
import { adoptLegacy, firstSchema } from "./legacy";

const config = { migrationsFolder: `${import.meta.dir}/../../../../migrations` };
const resultSchema = z.array(
	z.object({ success: z.boolean(), error: z.string().optional(), results: z.unknown() }),
);
const rowsSchema = z.object({ rows: z.array(z.array(z.unknown())) });
type Statement = { sql: string; params?: string[] };
type Request = (path: "query" | "raw", body: Statement | { batch: Statement[] }) => Promise<unknown>;

export function d1Migrations(request: Request) {
	const migrations = readMigrationFiles(config);
	const [baseline] = migrations;

	async function execute(path: "query" | "raw", body: Statement | { batch: Statement[] }) {
		const results = resultSchema.parse(await request(path, body));
		if (results.length !== ("batch" in body ? body.batch.length : 1))
			throw new Error("Missing D1 results.");
		for (const result of results)
			if (!result.success) throw new Error(result.error ?? "D1 query failed.");
		return results;
	}

	async function rows(statement: Statement) {
		const [result] = await execute("raw", statement);
		return rowsSchema.parse(result.results).rows;
	}

	// The official migrator only uses prepare/bind/run/raw and batch. Their
	// REST equivalents preserve positional results and D1's atomic batch.
	const client = {
		prepare(query: string) {
			return {
				bind(...params: unknown[]) {
					const statement = { sql: query, params: params.map(String) };
					return {
						statement,
						run: async () => (await execute("query", statement))[0],
						raw: () => rows(statement),
					};
				},
			};
		},
		batch: (queries: { statement: Statement }[]) =>
			execute("query", { batch: queries.map((q) => q.statement) }),
	};

	async function hasTable(name: string) {
		const matches = await rows({
			sql: "SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?",
			params: [name],
		});
		return matches.length > 0;
	}

	async function current() {
		if (!(await hasTable("__drizzle_migrations"))) return false;
		const history = await rows({
			sql: "SELECT hash, created_at FROM __drizzle_migrations ORDER BY created_at",
		});
		return (
			history.length === migrations.length &&
			migrations.every(
				({ hash, folderMillis }, i) => history[i][0] === hash && history[i][1] === folderMillis,
			)
		);
	}

	return {
		current,
		async migrate() {
			await execute("query", { sql: sqliteJournal });
			const [[latest]] = await rows({ sql: "SELECT MAX(created_at) FROM __drizzle_migrations" });
			const legacy =
				latest === null &&
				(await hasTable("ziptwig_migrations")) &&
				(await rows({ sql: "SELECT 1 FROM ziptwig_migrations WHERE name='0001_schema'" })).length > 0;
			try {
				if (legacy || latest !== null) {
					const batch = adoptLegacy(baseline, legacy ? firstSchema : Number(latest), "sqlite");
					if (batch.length) {
						try {
							await execute("query", { batch: batch.map((sql) => ({ sql })) });
						} catch (error) {
							// A concurrent adopter may have recorded the baseline but not later migrations.
							const adopted = await rows({
								sql: "SELECT 1 FROM __drizzle_migrations WHERE hash = ? AND created_at = ?",
								params: [baseline.hash, String(baseline.folderMillis)],
							});
							if (!adopted.length) throw error;
						}
					}
				}
				// The D1 binding type also requires operations that Drizzle's migrator never calls.
				await migrate(drizzle(client as unknown as D1Database), config);
			} catch (error) {
				// Other operators can race this client's read-before-batch. The
				// unique journal timestamp rolls back the loser, even for replayable DDL.
				if (await current().catch(() => false)) return;
				throw error;
			}
			if (!(await current())) throw new Error("D1 migration history does not match this release.");
		},
		version: migrations.length,
	};
}
