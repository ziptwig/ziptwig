import { sql } from "drizzle-orm";
import type { Database } from "../../database/connection";

export function schemaExists(dialect: Database["dialect"]) {
	if (dialect === "mssql")
		return sql`SELECT CAST(CASE WHEN OBJECT_ID('dbo.links', 'U') IS NULL THEN 0 ELSE 1 END AS bit) AS present`;
	return dialect === "mysql"
		? sql`SELECT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'links') AS present`
		: sql`SELECT to_regclass('links') IS NOT NULL AS present`;
}
