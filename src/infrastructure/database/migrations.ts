import schema from "../../../migrations/0001_schema.sql" with { type: "text" };
import queryRevisions from "../../../migrations/0002_query_revisions.sql" with { type: "text" };

// Bun's standalone executable has no migration directory to read at runtime.
export const sqliteMigrationFiles = [schema, queryRevisions];

export function migrationStatements(source: string) {
	return source.split("--> statement-breakpoint");
}

export const sqliteJournal = `CREATE TABLE IF NOT EXISTS __drizzle_migrations (
	id SERIAL PRIMARY KEY,
	hash TEXT NOT NULL,
	created_at NUMERIC NOT NULL UNIQUE
)`;
