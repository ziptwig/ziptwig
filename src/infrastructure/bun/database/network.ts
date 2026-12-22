import { mysql } from "./mysql";
import { postgres } from "./postgres";
import { sqlServer } from "./sqlserver";

export function networkDialect(url: string) {
	if (url.startsWith("mssql://")) return "mssql";
	if (/^(mysql|mariadb):\/\//.test(url)) return "mysql";
	if (/^postgres(?:ql)?:\/\//.test(url)) return "pg";
}

export async function networkDatabase(url: string, max = 1) {
	switch (networkDialect(url)) {
		case "mssql":
			return sqlServer(url, max);
		case "mysql":
			return mysql(url, max);
		case "pg":
			return postgres(url, max);
		default:
			throw new Error(
				"DATABASE_URL must be a PostgreSQL, SQL Server, MySQL or MariaDB connection string.",
			);
	}
}
