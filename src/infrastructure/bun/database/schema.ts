import { sql } from "drizzle-orm";
export const schemaExists = sql`SELECT to_regclass('links') IS NOT NULL AS present`;
