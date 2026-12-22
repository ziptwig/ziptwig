import { type SQL, sql } from "drizzle-orm";
import type { Database } from "./connection";

export interface QueryCache {
	ready(): Promise<boolean>;
	get(key: string): Promise<string | undefined>;
	set(key: string, value: string): Promise<void>;
}

interface Revision {
	revision: string;
}

export async function readCachedQuery<Row>(
	db: Database,
	cache: QueryCache | undefined,
	name: string,
	parameter: string,
	query: SQL,
	isPage: (value: unknown) => value is Row[],
) {
	if (!cache || !(await cache.ready())) return db.all<Row>(query);
	const revision = sql`SELECT revision FROM ziptwig_query_revisions WHERE name = ${name}`;
	const current = (await db.first<Revision>(revision))?.revision;
	if (!current) return db.all<Row>(query);

	const suffix = encodeURIComponent(parameter);
	const key = `${name}:${current}:${suffix}`;
	const cached = await cache.get(key);
	if (cached !== undefined) {
		try {
			const parsed: unknown = JSON.parse(cached);
			if (isPage(parsed)) return parsed;
		} catch (error) {
			if (!(error instanceof SyntaxError)) throw error;
		}
	}

	// The revision and result must come from the same authoritative snapshot.
	// If a writer committed during the cache read, refill under the newer revision.
	const [data, versions] = await db.batch<Row | Revision>([query, revision], "read");
	// The database port exposes one row type for the whole batch; these queries have distinct projections.
	const rows = data as Row[];
	const snapshot = (versions[0] as Revision | undefined)?.revision;
	if (snapshot) await cache.set(`${name}:${snapshot}:${suffix}`, JSON.stringify(rows));
	return rows;
}
