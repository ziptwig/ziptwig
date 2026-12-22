import { sql } from "drizzle-orm";
export function schemaExists(dialect: string) {
	return dialect === "mssql"
		? sql`SELECT CAST(CASE WHEN OBJECT_ID('dbo.links', 'U') IS NULL THEN 0 ELSE 1 END AS bit) AS present`
		: sql`SELECT to_regclass('links') IS NOT NULL AS present`;
}
