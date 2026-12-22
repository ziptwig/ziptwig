import type { MigrationMeta } from "drizzle-orm/migrator";

// The six pre-release journal entries used consecutive millisecond timestamps.
// A database predating Drizzle has only the original schema marker.
export const firstSchema = 1797897600000;

export function adoptLegacy(baseline: MigrationMeta, latest: number, dialect: "sqlite" | "postgres") {
	if (latest >= baseline.folderMillis) return [];
	const version = latest - firstSchema + 1;
	if (!Number.isInteger(version) || version < 1 || version > 6)
		throw new Error("Unrecognized ZipTwig migration history.");

	// Reuse the baseline's dialect-specific DDL without recreating populated tables.
	function create(prefix: string) {
		const sql = baseline.sql.find((statement) => statement.trimStart().startsWith(`CREATE ${prefix} `));
		if (!sql) throw new Error(`Missing baseline definition: ${prefix}`);
		return sql;
	}
	const sql: string[] = [];
	if (version < 2) {
		// Before Drizzle the CLI could create this table without advancing the schema marker.
		sql.push(`CREATE TABLE IF NOT EXISTS ziptwig_api_keys (
			name TEXT NOT NULL PRIMARY KEY, key_hash TEXT UNIQUE, expires_at BIGINT,
			enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
			author_only INTEGER NOT NULL DEFAULT 0 CHECK (author_only IN (0, 1)),
			domain TEXT, no_orphan_visits INTEGER NOT NULL DEFAULT 0 CHECK (no_orphan_visits IN (0, 1)),
			ordinal BIGINT NOT NULL
		)`);
	}
	if (version < 3) sql.push("ALTER TABLE visits ADD COLUMN remote_addr TEXT");
	if (version < 4) {
		sql.push(
			"ALTER TABLE ziptwig_api_keys ADD COLUMN key_id TEXT",
			`UPDATE links SET api_key_name = NULL WHERE api_key_name IN
				(SELECT name FROM ziptwig_api_keys WHERE key_hash IS NULL)`,
			"DELETE FROM ziptwig_api_keys WHERE key_hash IS NULL",
			"UPDATE ziptwig_api_keys SET key_id = 'legacy:' || name",
			create("UNIQUE INDEX ziptwig_api_key_id"),
			"ALTER TABLE links ADD COLUMN managed_api_key_id TEXT REFERENCES ziptwig_api_keys(key_id) ON DELETE SET NULL",
			`UPDATE links SET managed_api_key_id = (SELECT key_id FROM ziptwig_api_keys WHERE name = links.api_key_name),
				api_key_name = NULL WHERE api_key_name IN (SELECT name FROM ziptwig_api_keys)`,
			create("INDEX links_managed_api_key_id"),
			`INSERT INTO domains (domain) SELECT domain FROM ziptwig_api_keys WHERE domain IS NOT NULL AND domain <> ''
				GROUP BY domain ORDER BY MIN(ordinal), domain ON CONFLICT DO NOTHING`,
		);
	}
	if (version < 5) {
		sql.push(create("TABLE ziptwig_domain_ids"));
		if (dialect === "postgres") {
			sql.push(
				`INSERT INTO ziptwig_domain_ids (authority) SELECT d.domain FROM domains d LEFT JOIN links l ON d.domain = l.domain
					WHERE d.domain <> '' GROUP BY d.domain ORDER BY MIN(l.id), d.domain`,
				create("FUNCTION register_domain_id()"),
			);
		} else {
			sql.push(
				"INSERT INTO ziptwig_domain_ids (authority) SELECT domain FROM domains WHERE domain <> '' ORDER BY rowid",
			);
		}
		sql.push(
			"INSERT INTO ziptwig_domain_ids (authority) SELECT '' WHERE EXISTS (SELECT 1 FROM ziptwig_api_keys WHERE domain = '')",
			create("TRIGGER register_domain_id"),
		);
	}
	if (version < 6) {
		sql.push(
			"ALTER TABLE links ADD COLUMN import_source TEXT",
			"ALTER TABLE links ADD COLUMN import_code TEXT",
			create("UNIQUE INDEX links_import_identity"),
			"ALTER TABLE visits ADD COLUMN import_token TEXT",
			create("INDEX visits_import_checkpoint"),
			create("INDEX visits_orphan_checkpoint"),
		);
	}
	const journal = dialect === "postgres" ? "drizzle.__drizzle_migrations" : "__drizzle_migrations";
	sql.push(
		`DELETE FROM ${journal} WHERE created_at < ${baseline.folderMillis}`,
		`INSERT INTO ${journal} (hash, created_at) VALUES ('${baseline.hash}', ${baseline.folderMillis})`,
	);
	return sql;
}
