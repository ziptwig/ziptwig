import { type SQL, sql } from "drizzle-orm";
import { restricted, type Scope } from "../../../domain/identity/access";
import type { LinkFilter } from "../../../domain/links/filter";
import type { Link } from "../../../domain/links/link";
import type { Window } from "../../../domain/shared/pagination";
import { linkScope } from "../access";
import { type Database, jsonEach, readPage } from "../connection";
import { searchMatcher } from "../search";

const ordering: Record<LinkFilter["order"]["field"], { expression: SQL; text?: true }> = {
	longUrl: { expression: sql`long_url`, text: true },
	shortCode: { expression: sql`code`, text: true },
	dateCreated: { expression: sql`created_at` },
	title: { expression: sql`coalesce(title, '')`, text: true },
	visits: { expression: sql`total` },
	nonBotVisits: { expression: sql`(total - bots)` },
};

// Pass each whole set as one JSON parameter, independent of D1's bound-variable limit.
function wantedTags(db: Database, values: ReadonlySet<string>) {
	if (!values.size) return null;
	const json = JSON.stringify([...values]);
	const elements = jsonEach(db, sql`${json}`);
	return { json, rows: sql`SELECT wanted.value FROM ${elements} AS wanted` };
}

function matchesTags(db: Database, all: boolean, wanted: { json: string; rows: SQL }) {
	if (db.dialect === "mysql") {
		return all
			? sql`JSON_CONTAINS(links.tags, ${wanted.json})`
			: sql`JSON_OVERLAPS(links.tags, ${wanted.json})`;
	}
	const tags = jsonEach(db, sql`links.tags`);
	return all
		? sql`NOT EXISTS (${wanted.rows} EXCEPT SELECT j.value FROM ${tags} AS j)`
		: sql`EXISTS (SELECT 1 FROM ${tags} AS j WHERE j.value IN (${wanted.rows}))`;
}

export function readLinks(
	db: Database,
	scope: Scope,
	filter: LinkFilter,
	window: Window,
	includeAuthor = false,
) {
	const { order, start, end, validAt, tags, excluded, domain, author, search } = filter;
	if (domain === undefined) return Promise.resolve({ data: [], total: 0 });
	const { expression, text } = ordering[order.field];
	// Sort with the database locale; keep byte-exact slug identity for lookups and uniqueness.
	const column = text && db.dialect === "pg" ? sql`${expression} COLLATE "default"` : expression;
	const sort = order.descending ? sql`DESC` : sql`ASC`;
	const clauses: SQL[] = [];
	if (restricted(scope)) clauses.push(sql`1 = 1${linkScope(scope)}`);
	if (start) clauses.push(sql`created_at >= ${start}`);
	if (end) clauses.push(sql`created_at <= ${end}`);
	if (filter.excludeMax) clauses.push(sql`(max_visits IS NULL OR total < max_visits)`);
	if (validAt) clauses.push(sql`(valid_until IS NULL OR valid_until >= ${validAt})`);
	const wanted = wantedTags(db, tags.values);
	const unwanted = wantedTags(db, excluded.values);
	if (wanted) clauses.push(matchesTags(db, tags.all, wanted));
	if (unwanted) clauses.push(sql`NOT (${matchesTags(db, excluded.all, unwanted)})`);
	if (domain !== null) clauses.push(sql`domain = ${domain}`);
	if (author !== null)
		clauses.push(sql`(api_key_name = ${author} OR managed_api_key_id =
			(SELECT key_id FROM ziptwig_api_keys WHERE name = ${author}))`);
	// Shlink treats the PHP-falsy term "0" as no short URL search.
	if (search && search !== "0") {
		const matches = searchMatcher(db, search);
		const alternatives = [sql`long_url`, sql`code`, sql`title`, sql`domain`].map(matches);
		if (filter.includeDefaultDomain) alternatives.push(sql`domain = ''`);
		// With an ANY inclusion filter only the matching tag rows participate in search.
		if (!wanted || !tags.all) {
			const match = matches(sql`j.value`);
			const subset = wanted ? sql` AND j.value IN (${wanted.rows})` : sql.empty();
			// MySQL cannot reliably evaluate JSON_TABLE on an outer LONGTEXT column.
			alternatives.push(
				db.dialect === "mysql"
					? sql`id IN (SELECT l.id FROM links AS l CROSS JOIN ${jsonEach(db, sql`l.tags`)} AS j WHERE ${match}${subset})`
					: sql`EXISTS (SELECT 1 FROM ${jsonEach(db, sql`links.tags`)} AS j WHERE ${match}${subset})`,
			);
		}
		clauses.push(sql`(${sql.join(alternatives, sql` OR `)})`);
	}
	const conditions = clauses.length ? sql` WHERE ${sql.join(clauses, sql` AND `)}` : sql.empty();
	const columns = includeAuthor
		? sql`*, (SELECT name FROM ziptwig_api_keys WHERE key_id = links.managed_api_key_id) AS managed_author_name`
		: sql`*`;
	return readPage<Link & { managed_author_name?: string | null }>(
		db,
		{
			rows: sql`SELECT ${columns} FROM links${conditions}`,
			orderBy: sql`ORDER BY ${column} ${sort}, id ${sort}`,
		},
		window,
	);
}
