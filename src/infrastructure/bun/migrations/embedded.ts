import type { MigrationMeta } from "drizzle-orm/migrator";
import journal from "../../../../migrations/meta/_journal.json";
import { migrationStatements } from "../../database/migrations";

export function embeddedMigrations(files: readonly string[]): MigrationMeta[] {
	return journal.entries.map((entry, index) => {
		const file = files[index];
		if (file === undefined) throw new Error(`Missing embedded migration: ${entry.tag}`);
		return {
			sql: migrationStatements(file),
			bps: entry.breakpoints,
			folderMillis: entry.when,
			hash: Bun.CryptoHasher.hash("sha256", file, "hex"),
		};
	});
}
