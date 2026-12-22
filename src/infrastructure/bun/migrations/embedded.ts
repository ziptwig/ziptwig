import type { MigrationMeta } from "drizzle-orm/migrator";
import journal from "../../../../migrations/meta/_journal.json";
import { migrationStatements } from "../../database/migrations";

// An explicit null skips a dialect-specific migration. Missing entries still fail closed.
export function embeddedMigrations(files: readonly (string | null)[]): MigrationMeta[] {
	const migrations: MigrationMeta[] = [];
	for (const [index, entry] of journal.entries.entries()) {
		const file = files[index];
		if (file === null) continue;
		if (file === undefined) throw new Error(`Missing embedded migration: ${entry.tag}`);
		migrations.push({
			sql: migrationStatements(file),
			bps: entry.breakpoints,
			folderMillis: entry.when,
			hash: Bun.CryptoHasher.hash("sha256", file, "hex"),
		});
	}
	return migrations;
}
