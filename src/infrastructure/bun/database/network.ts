import { postgres } from "./postgres";
import { sqlServer } from "./sqlserver";

export async function networkDatabase(url: string, max = 1) {
	if (url.startsWith("mssql://")) return sqlServer(url, max);
	return postgres(url, max);
}
