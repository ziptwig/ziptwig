import { type SQL, sql } from "drizzle-orm";
import { iso } from "../../../domain/shared/dates";
import { isRecord } from "../../../domain/shared/validation";
import { isCrawler } from "../../../domain/visits/crawler-detect";
import { type Database, exactCode, pageLimit } from "../connection";

export interface ImportIdentity {
	source: string;
	code: string;
	domain: string;
}

interface Target {
	id: string | number;
	domain: string;
}

export function findImportedLink(db: Database, identity: ImportIdentity) {
	return db.first<Target>(sql`
		SELECT id, domain FROM links
		WHERE import_source = ${identity.source} AND import_code = ${identity.code}
		  AND domain = ${identity.domain}
	`);
}

interface ImportedLink {
	code: string;
	longUrl: string;
	created: string;
	tags: string[];
	title: string | null;
	validSince: string | null;
	validUntil: string | null;
	maxVisits: number | null;
	crawlable: boolean;
	forwardQuery: boolean;
	rules: string;
}

export async function insertImportedLink(db: Database, identity: ImportIdentity, link: ImportedLink) {
	const into = sql`INSERT INTO links (
			code, domain, long_url, created_at, tags, title, valid_since, valid_until, max_visits,
			crawlable, forward_query, rules, import_source, import_code
  )`;
	const values = sql`
			${link.code}, ${identity.domain}, ${link.longUrl}, ${link.created}, ${JSON.stringify(link.tags)},
			${link.title}, ${link.validSince}, ${link.validUntil}, ${link.maxVisits},
			${Number(link.crawlable)}, ${Number(link.forwardQuery)}, ${link.rules}, ${identity.source}, ${identity.code}
  `;
	const existingQuery = sql`SELECT id, domain FROM links WHERE import_source = ${identity.source}
  AND import_code = ${identity.code} AND domain = ${identity.domain}`;
	const insert =
		db.dialect === "mssql"
			? sql`${into} SELECT ${values}
  WHERE NOT EXISTS (${existingQuery}) AND NOT EXISTS (
   SELECT 1 FROM links WHERE domain = ${identity.domain} AND ${exactCode(db, sql`${link.code}`)})
  ; SELECT id, domain FROM links WHERE id = SCOPE_IDENTITY()`
			: sql`${into} VALUES (${values}) ON CONFLICT DO NOTHING RETURNING id, domain`;
	const [[created], [existing]] = await db.batch<Target>([insert, existingQuery]);
	if (created) return { target: created, created: true };
	return existing ? { target: existing, created: false } : null;
}

export async function replaceImportedRules(db: Database, target: Target, rules: string) {
	await db.all(sql`UPDATE links SET rules = ${rules} WHERE id = ${target.id} AND rules <> ${rules}`);
}

const orphanTypes: Record<string, true> = { base_url: true, regular_404: true, invalid_short_url: true };

function visitLocation(value: unknown) {
	if (!isRecord(value)) return "null";
	const {
		countryCode = "",
		countryName = "",
		regionName = "",
		cityName = "",
		timezone = "",
		latitude = 0,
		longitude = 0,
	} = value;
	return JSON.stringify({
		countryCode,
		countryName,
		regionName,
		cityName,
		timezone,
		latitude,
		longitude,
		isEmpty:
			countryCode === "" &&
			countryName === "" &&
			regionName === "" &&
			cityName === "" &&
			timezone === "" &&
			latitude === 0 &&
			longitude === 0,
	});
}

export async function importHistory(
	db: Database,
	visits: AsyncIterable<Record<string, unknown>>,
	target?: Target,
) {
	const token = crypto.randomUUID();
	const scope = target ? sql`link_id = ${target.id}` : sql`link_id IS NULL`;
	let previous = "";
	let ordinal = 0;
	const batch: SQL[] = [];
	let imported = 0;
	async function flush() {
		if (!batch.length) return;
		// Shlink returns newest first with second precision. The stream reverses that order;
		// resume after the last imported second AND its already stored occurrences.
		const mssql = db.dialect === "mssql";
		const values = sql`VALUES ${sql.join(batch, sql`, `)}`;
		const [inserted] = await db.batch([
			sql`${mssql ? sql`DECLARE @added TABLE (id bigint); WITH last_import AS` : sql`WITH last_import AS MATERIALIZED`} (
				SELECT visited_at, import_token FROM visits
				WHERE ${scope} AND import_token IS NOT NULL ORDER BY id DESC ${pageLimit(db, 1)}
			), incoming(pos, occurrence, domain, type, visited_at, referer, user_agent, location, bot, visited_url, redirect_url) AS (
    ${mssql ? sql`SELECT * FROM (${values}) v(a,b,c,d,e,f,g,h,i,j,k)` : values}
			)
			INSERT INTO visits(link_id, domain, type, visited_at, referer, user_agent, location,
				potential_bot, visited_url, redirect_url, import_token)
   ${mssql ? sql`OUTPUT inserted.id INTO @added` : sql.empty()}
			SELECT ${target?.id ?? null}, domain, type, visited_at, referer, user_agent, location,
				bot, visited_url, redirect_url, ${token}
			FROM incoming
			WHERE (SELECT import_token FROM last_import) = ${token}
				OR visited_at > COALESCE((SELECT visited_at FROM last_import), '')
				OR (visited_at = (SELECT visited_at FROM last_import) AND occurrence > (
					SELECT count(*) FROM visits WHERE ${scope} AND import_token IS NOT NULL
						AND visited_at = (SELECT visited_at FROM last_import)
				))
   ORDER BY pos ${mssql ? sql`OFFSET 0 ROWS; SELECT id FROM @added` : sql`RETURNING id`}`,
		]);
		imported += inserted.length;
		batch.length = 0;
	}
	for await (const v of visits) {
		const url = String(v.visitedUrl ?? "");
		const redirect = typeof v.redirectUrl === "string" ? v.redirectUrl : null;
		const domain = target?.domain ?? URL.parse(url)?.host ?? "";
		const type = target
			? null
			: typeof v.type === "string" && Object.hasOwn(orphanTypes, v.type)
				? v.type
				: "imported";
		const date = typeof v.date === "string" ? Date.parse(v.date) : Number.NaN;
		if (!Number.isFinite(date)) throw new Error("Invalid imported date.");
		const userAgent = String(v.userAgent ?? "");
		const bot = typeof v.potentialBot === "boolean" ? v.potentialBot : isCrawler(userAgent);
		const timestamp = iso(new Date(date));
		ordinal = timestamp === previous ? ordinal + 1 : 1;
		previous = timestamp;
		batch.push(sql`(CAST(${batch.length} AS INTEGER), CAST(${ordinal} AS INTEGER), ${domain}, ${type},
			${timestamp}, ${String(v.referer ?? "")}, ${userAgent},
			${visitLocation(v.visitLocation)}, CAST(${Number(bot)} AS INTEGER), ${url}, ${redirect})`);
		if (batch.length === 10) await flush();
	}
	await flush();
	return imported;
}
