import { type SQL, sql } from "drizzle-orm";
import { restricted, type Scope } from "../../../domain/identity/access";
import type { Window } from "../../../domain/shared/pagination";
import { domainScope, linkScope } from "../access";
import { contains, counted, crossJson, type Database, pageLimit } from "../connection";
import { searchMatcher } from "../search";

export interface Visit {
	id: number | string;
	referer: string;
	date: string;
	userAgent: string;
	location: string;
	potentialBot: number;
	visitedUrl: string;
	redirectUrl: string | null;
	type: string | null;
}

export async function visitTotals(db: Database, scope: Scope) {
	const [totals] = await db.all<{
		linked: number | string;
		linkedBots: number | string;
		orphan: number | string;
		orphanBots: number | string;
	}>(sql`
		SELECT * FROM (
			SELECT coalesce(sum(total), 0) AS linked, coalesce(sum(bots), 0) AS "linkedBots" FROM links
			WHERE 1 = 1${linkScope(scope)}
		) AS linked_counts CROSS JOIN (
			SELECT count(*) AS orphan, coalesce(sum(potential_bot), 0) AS "orphanBots"
			FROM visits WHERE link_id IS NULL${scope.noOrphanVisits ? sql` AND 1 = 0` : sql.empty()}
		) AS orphan_counts
	`);
	return totals;
}

export function visibleDomain(db: Database, scope: Scope, domain: string) {
	return db.first(sql`SELECT 1 FROM domains AS d WHERE d.domain = ${domain}${domainScope(scope)}`);
}

function taggedLinks(db: Database, scope: Scope, tag: string) {
	return sql`SELECT l.id FROM links AS l ${crossJson(db, sql`l.tags`)} AS j
		WHERE j.value = ${tag}${linkScope(scope)}`;
}

export function visibleTag(db: Database, scope: Scope, tag: string) {
	return db.first(
		restricted(scope) ? taggedLinks(db, scope, tag) : sql`SELECT 1 FROM tags WHERE name = ${tag}`,
	);
}

export type VisitSelection =
	| { kind: "link"; id: number }
	| { kind: "orphan"; type: string | null; domain: string | null }
	| { kind: "linked"; tag: string | null; domain: string | null };

function visitConditions(db: Database, scope: Scope, selection: VisitSelection, cli: boolean) {
	const conditions: SQL[] = [];
	if (selection.kind === "link") {
		conditions.push(sql`link_id = ${selection.id}`);
	} else if (selection.kind === "orphan") {
		conditions.push(sql`link_id IS NULL`);
		if (scope.noOrphanVisits) conditions.push(sql`1 = 0`);
		if (selection.type !== null) conditions.push(sql`type = ${selection.type}`);
		// Shlink matches orphan domains against the original URL, not a joined link.
		if (selection.domain !== null)
			conditions.push(
				cli
					? db.dialect === "mssql"
						? searchMatcher(db, selection.domain)(sql`visited_url`)
						: sql`visited_url LIKE ${`%${selection.domain}%`}`
					: contains(db, sql`visited_url`, selection.domain),
			);
	} else {
		if (selection.tag !== null) {
			conditions.push(sql`link_id IN (${taggedLinks(db, scope, selection.tag)})`);
		} else if (restricted(scope)) {
			conditions.push(sql`link_id IN (SELECT id FROM links WHERE 1 = 1${linkScope(scope)})`);
		} else {
			conditions.push(sql`link_id IS NOT NULL`);
		}
		if (selection.domain !== null) conditions.push(sql`domain = ${selection.domain}`);
	}
	return conditions;
}

export async function readVisits(
	db: Database,
	scope: Scope,
	selection: VisitSelection,
	filter: { excludeBots: boolean; start: string | null; end: string | null; cli?: boolean },
	window: Window,
) {
	const conditions = visitConditions(db, scope, selection, filter.cli ?? false);
	if (filter.excludeBots) conditions.push(sql`potential_bot = 0`);
	if (filter.start) conditions.push(sql`visited_at >= ${filter.start}`);
	if (filter.end) conditions.push(sql`visited_at <= ${filter.end}`);
	const where = sql.join(conditions, sql` AND `);
	const type = filter.cli
		? sql`CASE WHEN import_token IS NOT NULL AND link_id IS NOT NULL THEN 'imported' ELSE type END`
		: sql`type`;
	const query = (before: Visit["id"] | null) => sql`
		SELECT id, referer, visited_at AS date, user_agent AS "userAgent", location, potential_bot AS "potentialBot",
		       visited_url AS "visitedUrl", redirect_url AS "redirectUrl", ${type} AS type
		FROM visits WHERE ${where}${before === null ? sql.empty() : sql` AND id < ${before}`}`;
	const orderBy = sql`ORDER BY id DESC`;
	// Bound D1 results; descending IDs exclude later inserts without rescanning the offset.
	const chunk = 512;
	const { data, total } = await counted<Visit>(
		db,
		{ rows: query(null), orderBy },
		Math.min(chunk, window.size ?? chunk),
		window.offset,
	);
	return {
		data,
		total,
		chunk,
		next: (cursor: Visit["id"], limit: number) =>
			db.all<Visit>(sql`${query(cursor)} ${orderBy} ${pageLimit(db, limit)}`),
	};
}
