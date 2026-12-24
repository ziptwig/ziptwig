import { type SQL, sql } from "drizzle-orm";
import { restricted, type Scope } from "../../domain/identity/access";
import type { Window } from "../../domain/shared/pagination";
import { linkScope } from "./access";
import { crossJson, type Database, jsonEach, readPage } from "./connection";
import { searchMatcher } from "./search";

interface TagStats {
	tag: string;
	shortUrlsCount: number | string;
	total: number | string;
	bots: number | string;
}

type TagFilter = { search: string | null; field: string; descending: boolean };

function tagClauses(db: Database, filter: TagFilter) {
	return {
		where: filter.search ? sql`WHERE ${searchMatcher(db, filter.search)(sql`name`)}` : sql.empty(),
		order: filter.descending ? sql`DESC` : sql`ASC`,
	};
}

export function readTags(db: Database, scope: Scope, filter: TagFilter, window: Window) {
	const { where, order } = tagClauses(db, filter);
	const visible = restricted(scope)
		? sql`JOIN (
		SELECT DISTINCT j.value AS tag FROM links AS l ${crossJson(db, sql`l.tags`)} AS j
		WHERE 1 = 1${linkScope(scope)}
	) visible ON visible.tag = tags.name`
		: sql.empty();
	return readPage<{ name: string }>(
		db,
		{ rows: sql`SELECT name FROM tags ${visible} ${where}`, orderBy: sql`ORDER BY name ${order}` },
		window,
	);
}

export function readTagStats(db: Database, scope: Scope, filter: TagFilter, window: Window) {
	const { where, order } = tagClauses(db, filter);
	const name = sql`name`;
	let sort = name;
	const shortUrlsCount = sql.identifier("shortUrlsCount");
	if (filter.field === "shortUrlsCount") sort = sql`${shortUrlsCount}`;
	if (filter.field === "visits") sort = sql`total`;
	if (filter.field === "nonBotVisits") sort = sql`(coalesce(stats.total, 0) - coalesce(stats.bots, 0))`;
	const scoped = restricted(scope);
	return readPage<TagStats>(
		db,
		{
			rows: sql`
				SELECT name AS tag, coalesce(stats.n, 0) AS ${shortUrlsCount},
				       coalesce(stats.total, 0) AS total, coalesce(stats.bots, 0) AS bots
				FROM tags ${scoped ? sql`INNER` : sql`LEFT`} JOIN (
					SELECT j.value AS tag, count(*) AS n, sum(l.total) AS total, sum(l.bots) AS bots
					FROM links AS l ${crossJson(db, sql`l.tags`)} AS j
					WHERE 1 = 1${linkScope(scope)} GROUP BY j.value
				) stats ON stats.tag = tags.name
				${where}`,
			orderBy: sql`ORDER BY ${sort} ${order}${sort === name ? sql.empty() : sql`, name ASC`}`,
			// Only the scoped inner join can change which tags are visible.
			matches: scoped || window.size === null ? undefined : sql`SELECT name FROM tags ${where}`,
		},
		window,
	);
}

function collectTags(db: Database, elements: SQL, value: SQL, filter = sql.empty()) {
	if (db.dialect === "mssql")
		return sql`SELECT CONCAT(N'[',
  STRING_AGG(CONVERT(nvarchar(max), N'"' + STRING_ESCAPE(${value}, 'json') + N'"'), N',')
   WITHIN GROUP (ORDER BY CAST(j.[key] AS int)), N']') FROM ${elements} AS j ${filter}`;
	if (db.dialect === "mysql")
		return sql`SELECT coalesce(JSON_ARRAYAGG(${value}), '[]') FROM ${elements} AS j ${filter}`;
	return db.dialect === "pg"
		? sql`SELECT coalesce(json_agg(${value} ORDER BY j.ordinality)::text, '[]')
		      FROM ${elements} WITH ORDINALITY AS j(value, ordinality) ${filter}`
		: sql`SELECT json_group_array(${value}) FROM ${elements} AS j ${filter}`;
}

function rewriteMysqlTags(replacement: SQL, membership: SQL) {
	// DISTINCT materializes the original arrays before MySQL overwrites the JSON_TABLE input.
	return sql`UPDATE links JOIN (
		SELECT DISTINCT id, (${replacement}) AS changed FROM links WHERE EXISTS (${membership})
	) AS edits ON links.id = edits.id SET links.tags = edits.changed`;
}

export async function renameTag(
	db: Database,
	oldName: string,
	newName: string,
): Promise<"renamed" | "missing" | "conflict"> {
	const existing = sql`SELECT 1 FROM tags WHERE name = ${oldName}`;
	if (oldName === newName) return (await db.first(existing)) ? "renamed" : "missing";

	const elements = jsonEach(db, sql`links.tags`);
	const membership = sql`SELECT 1 FROM ${elements} AS j WHERE j.value = ${oldName}`;
	const replacement = collectTags(
		db,
		elements,
		sql`CASE j.value WHEN ${oldName} THEN ${newName} ELSE j.value END`,
	);
	if (db.dialect === "mysql") {
		return db.transaction(async (tx) => {
			if (!(await tx.first(existing))) return "missing";
			if (await tx.first(sql`SELECT 1 FROM tags WHERE name = ${newName}`)) return "conflict";
			await tx.execute(sql`UPDATE tags SET name = ${newName} WHERE name = ${oldName}`);
			await tx.execute(rewriteMysqlTags(replacement, membership));
			return "renamed";
		});
	}
	if (db.dialect === "pg") {
		// RETURNING gates both writes on claiming the new name, even if a concurrent insert wins it.
		const [[result]] = await db.batch<{ found: boolean; renamed: boolean }>(
			[
				sql`
			WITH existing AS (${existing} FOR UPDATE),
			renamed AS (
				INSERT INTO tags (name)
				SELECT ${newName} FROM existing WHERE NOT EXISTS (SELECT 1 FROM tags WHERE name = ${newName})
				ON CONFLICT (name) DO NOTHING RETURNING name
			), updated_links AS (
				UPDATE links SET tags = (${replacement}) WHERE EXISTS (SELECT 1 FROM renamed) AND EXISTS (${membership})
			), removed_tag AS (
				DELETE FROM tags WHERE name = ${oldName} AND EXISTS (SELECT 1 FROM renamed)
			)
			SELECT EXISTS (SELECT 1 FROM existing) AS found, EXISTS (SELECT 1 FROM renamed) AS renamed
		`,
			],
			"write",
		);
		return !result.found ? "missing" : result.renamed ? "renamed" : "conflict";
	}

	const [found, renamed] = await db.batch(
		[
			existing,
			db.dialect === "mssql"
				? sql`UPDATE tags SET name = ${newName} OUTPUT inserted.name
    WHERE name = ${oldName} AND NOT EXISTS (SELECT 1 FROM tags WHERE name = ${newName})`
				: sql`UPDATE OR IGNORE tags SET name = ${newName} WHERE name = ${oldName} RETURNING name`,
			sql`UPDATE links SET tags = (${replacement}) WHERE NOT EXISTS (${existing}) AND EXISTS (${membership})`,
		],
		"write",
	);
	return !found.length ? "missing" : renamed.length ? "renamed" : "conflict";
}

export async function deleteTags(db: Database, names: readonly string[]): Promise<void> {
	if (!names.length) return;
	const elements = jsonEach(db, sql`links.tags`);
	const targets = sql`SELECT targets.value FROM ${jsonEach(db, sql`${JSON.stringify(names)}`)} AS targets`;
	const keep = collectTags(db, elements, sql`j.value`, sql`WHERE j.value NOT IN (${targets})`);
	const membership = sql`SELECT 1 FROM ${elements} AS j WHERE j.value IN (${targets})`;
	await db.batch(
		[
			db.dialect === "mysql"
				? rewriteMysqlTags(keep, membership)
				: sql`UPDATE links SET tags = (${keep}) WHERE EXISTS (${membership})`,
			sql`DELETE FROM tags WHERE name IN (${targets})`,
		],
		"write",
	);
}
