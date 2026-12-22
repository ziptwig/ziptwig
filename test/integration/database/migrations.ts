import { SQL } from "bun";
import { postgres } from "../../../src/infrastructure/bun/database/postgres";
import { withPostgres } from "../../support/harness/fixtures";
import { localDocker } from "../../support/harness/reference";
import baseline from "./legacy-postgres.sql" with { type: "text" };

export async function checkPostgresMigrations() {
	await withPostgres(localDocker, async (container, password) => {
		const address = await localDocker("port", container, "5432/tcp");
		if (!/^127\.0\.0\.1:\d+$/.test(address)) throw new Error("Expected loopback PostgreSQL");
		const url = new URL(`postgres://postgres:${password}@${address}/postgres`);
		await using admin = new SQL(url.href, { max: 1 });
		await admin`CREATE DATABASE migration_legacy`;
		for (const state of ["fresh", "legacy"]) {
			if (state === "legacy") url.pathname = "/migration_legacy";
			await using data = new SQL(url.href, { max: 1 });
			const insertLink = data`
				INSERT INTO links (code, long_url, created_at) VALUES ('keep', 'https://go.test', '')`;
			if (state === "legacy") {
				await data.unsafe(baseline).simple();
				await data`CREATE TABLE ziptwig_migrations (name TEXT PRIMARY KEY)`;
				await data`INSERT INTO ziptwig_migrations VALUES ('0001_schema')`;
				await insertLink;
			}
			const first = postgres(url.href, 1);
			const second = postgres(url.href, 1);
			try {
				await Promise.all([first.migrate(), second.migrate()]);
				if (state === "fresh") await insertLink;
				await data`INSERT INTO ziptwig_api_keys (name, ordinal) VALUES ('operator', 1)`;
				await first.migrate();
				const [link] = await data`SELECT long_url FROM links WHERE code='keep'`;
				const [key] = await data`SELECT name FROM ziptwig_api_keys`;
				if (link?.long_url !== "https://go.test" || key?.name !== "operator")
					throw new Error(`PostgreSQL lost records after ${state} migration`);

				const [{ revision: before }] = await data`
					SELECT revision FROM ziptwig_query_revisions WHERE name = 'robots-codes'`;
				await data`UPDATE links SET crawlable = 1 WHERE code = 'keep'`;
				const [{ revision: after }] = await data`
					SELECT revision FROM ziptwig_query_revisions WHERE name = 'robots-codes'`;
				if (before === after) throw new Error("PostgreSQL retained a stale query revision");
				await first.migrate();
				const [{ revision: replayed }] = await data`
					SELECT revision FROM ziptwig_query_revisions WHERE name = 'robots-codes'`;
				if (after !== replayed) throw new Error("PostgreSQL reset the query revision on replay");
			} finally {
				await Promise.all([first.close(), second.close()]);
			}
		}
	});
}

if (import.meta.main) await checkPostgresMigrations();
