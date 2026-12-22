import { type SQL, sql } from "drizzle-orm";
import type { RedirectLink } from "../../application/redirects/resolve";
import type { Link } from "../../domain/links/link";
import { isRecord } from "../../domain/shared/validation";
import type { Database } from "./connection";
import { type QueryCache, readCachedQuery } from "./query-cache";

function available(now: string) {
	return sql`(max_visits IS NULL OR total < max_visits)
		AND (valid_since IS NULL OR valid_since <= ${now})
		AND (valid_until IS NULL OR valid_until >= ${now})`;
}

function matchCode(db: Database, code: SQL, loose: boolean) {
	if (!loose) return sql`code = ${code}`;
	return db.dialect === "pg"
		? sql`lower(code COLLATE "C") = lower(${code} COLLATE "C")`
		: sql`code = ${code} COLLATE NOCASE`;
}

export function findRedirectLink(
	db: Database,
	domain: string,
	code: string,
	loose: boolean,
	now: string,
) {
	const match = matchCode(db, sql`${code}`, loose);
	// Resolve the host before checking availability: a disabled override must not fall through.
	return db.first<RedirectLink>(sql`SELECT id, long_url, forward_query, rules FROM (
		SELECT id, long_url, forward_query, rules, max_visits, total, valid_since, valid_until
		FROM links WHERE domain IN (${domain}, '') AND ${match} ORDER BY domain DESC LIMIT 1
	) AS candidate WHERE ${available(now)}`);
}

export function findExtraPathRedirectLink(
	db: Database,
	domain: string,
	path: string,
	includeFull: boolean,
	loose: boolean,
	now: string,
) {
	// Without a case-insensitive index, scan each domain's links once rather than
	// scanning it for every offset. Keep only the host-preferred id per length.
	if (loose) {
		const size = sql`length(code)`;
		const match = matchCode(db, sql`substr(${path}, 1, ${size})`, true);
		const maxSize = path.length - Number(!includeFull);
		return db.first<RedirectLink & { size: number }>(sql`
			SELECT id, long_url, forward_query, rules, prefix.size FROM (
				SELECT ${size} AS size, COALESCE(
					MAX(CASE WHEN domain <> '' THEN id END), MAX(CASE WHEN domain = '' THEN id END)
				) AS link_id FROM links
				WHERE domain IN (${domain}, '') AND ${size} <= ${maxSize}
				AND substr(${path}, ${size} + 1, 1) IN ('/', '') AND ${match}
				GROUP BY ${size}
			) AS prefix JOIN links ON links.id = prefix.link_id
			WHERE ${available(now)} ORDER BY prefix.size LIMIT 1`);
	}

	// Pass offsets, not copies of every prefix. Each candidate uses the same indexed
	// host precedence as an exact code; only then do we test availability.
	const offsets: number[] = [];
	for (let size = path.indexOf("/"); size !== -1; size = path.indexOf("/", size + 1)) {
		if (path[size - 1] !== "/") offsets.push(size);
	}
	if (includeFull) offsets.push(path.length);
	const positions = JSON.stringify(offsets);
	const prefixes =
		db.dialect === "pg"
			? sql`SELECT value::integer AS size FROM json_array_elements_text(${positions}::json)`
			: sql`SELECT value AS size FROM json_each(${positions})`;
	const match = matchCode(db, sql`substr(${path}, 1, prefix.size)`, false);
	return db.first<RedirectLink & { size: number }>(sql`
		SELECT id, long_url, forward_query, rules, prefix.size FROM (${prefixes}) AS prefix
		JOIN links ON links.id = (
			SELECT id FROM links WHERE domain IN (${domain}, '') AND ${match} ORDER BY domain DESC LIMIT 1
		)
		WHERE ${available(now)} ORDER BY prefix.size LIMIT 1`);
}

export function crawlableCodes(db: Database, after: string, cache?: QueryCache) {
	const query = sql`SELECT DISTINCT code FROM links
		WHERE crawlable = 1 AND code > ${after} ORDER BY code LIMIT 1000`;
	return readCachedQuery(
		db,
		cache,
		"robots-codes",
		after,
		query,
		(value): value is { code: string }[] =>
			Array.isArray(value) &&
			value.length <= 1000 &&
			value.every(
				(row: unknown) =>
					isRecord(row) &&
					typeof row.code === "string" &&
					row.code &&
					row.code !== after &&
					!/[\r\n]/.test(row.code),
			),
	);
}

interface RedirectDefaults {
	base_url_redirect: string | null;
	regular_404_redirect: string | null;
	invalid_short_url_redirect: string | null;
}

export function findDomainRedirects(db: Database, domain: string) {
	return db.first<RedirectDefaults>(sql`SELECT base_url_redirect, regular_404_redirect, invalid_short_url_redirect
		FROM domains WHERE domain = ${domain}`);
}

interface VisitDetails {
	date: string;
	referer: string;
	userAgent: string;
	visitLocation: object | null;
	potentialBot: boolean;
	visitedUrl: string;
	redirectUrl: string | null;
}

const insertVisit = sql`INSERT INTO visits (
	link_id, domain, type, visited_at, referer, user_agent, location, potential_bot, visited_url, redirect_url, remote_addr
)`;

function visitValues(visit: VisitDetails) {
	return sql`${visit.date}, ${visit.referer}, ${visit.userAgent}, ${JSON.stringify(visit.visitLocation)},
		${Number(visit.potentialBot)}, ${visit.visitedUrl}, ${visit.redirectUrl}`;
}

export function insertOrphanVisit(
	db: Database,
	domain: string,
	type: string,
	visit: VisitDetails,
	remoteAddr: string | null,
) {
	return db.all(
		sql`${insertVisit} VALUES (NULL, ${domain}, ${type}, ${visitValues(visit)}, ${remoteAddr})`,
	);
}

export function insertLinkedVisit(
	db: Database,
	id: number,
	visit: VisitDetails,
	remoteAddr: string | null,
) {
	// PG locks and rechecks the link before the trigger increments the same row.
	// SQLite serializes the whole write statement.
	const lock = db.dialect === "pg" ? sql`FOR UPDATE` : sql.empty();
	return db.first<{ id: number }>(sql`${insertVisit}
		SELECT id, domain, NULL, ${visitValues(visit)}, ${remoteAddr} FROM links
		WHERE id = ${id} AND ${available(visit.date)} ${lock} RETURNING id`);
}

export function findVisitedLink(db: Database, id: number) {
	return db.first<Link>(sql`SELECT * FROM links WHERE id = ${id}`);
}

export function replaceRedirectRules(db: Database, id: number, encoded: string) {
	return db.first<Pick<Link, "long_url">>(sql`UPDATE links SET rules = ${encoded} WHERE id = ${id}
		RETURNING long_url`);
}
