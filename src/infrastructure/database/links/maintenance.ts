import { sql } from "drizzle-orm";
import { iso } from "../../../domain/shared/dates";
import type { Database } from "../connection";

export function consoleLinkDomain(domain: string | undefined) {
	// A supplied domain cannot identify a link whose stored domain is the default sentinel.
	return domain === "" ? undefined : (domain?.toLowerCase() ?? "");
}

export async function expiredConsoleLinks(db: Database, evaluateMaxVisits: boolean, dryRun: boolean) {
	const now = iso();
	const expired = sql`(valid_until IS NOT NULL AND valid_until < ${now})`;
	const condition = evaluateMaxVisits
		? sql`(${expired} OR (max_visits IS NOT NULL AND max_visits <= total))`
		: expired;
	if (dryRun) {
		const row = await db.first<{ n: number }>(sql`SELECT count(*) AS n FROM links WHERE ${condition}`);
		return Number(row?.n ?? 0);
	}
	if (db.dialect === "mysql") return db.execute(sql`DELETE FROM links WHERE ${condition}`);
	const [count] = await db.batch<{ n: number }>(
		[sql`SELECT count(*) AS n FROM links WHERE ${condition}`, sql`DELETE FROM links WHERE ${condition}`],
		"write",
	);
	return Number(count[0].n);
}
