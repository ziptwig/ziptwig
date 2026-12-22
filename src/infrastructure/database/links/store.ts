import { type SQL, sql } from "drizzle-orm";
import type { Creation, LinkFields, LinkInsert, SavedLink } from "../../../application/links/create";
import type { Scope } from "../../../domain/identity/access";
import type { Link } from "../../../domain/links/link";
import { linkScope } from "../access";
import { changed, type Database, exactCode, jsonEach, pageLimit } from "../connection";
export function findStoredLink(db: Database, domain: string, code: string, scope: Scope) {
	return db.first<Link>(
		sql`SELECT * FROM links WHERE domain = ${domain} AND ${exactCode(db, code)}${linkScope(scope)}`,
	);
}

function reusableLink(
	db: Database,
	fields: LinkFields,
	domain: string,
	custom: string | null,
	scope: Scope,
) {
	const clauses: SQL[] = [];
	if (custom !== null) clauses.push(exactCode(db, custom));
	if (domain) clauses.push(sql`domain = ${domain}`);
	for (const column of ["long_url", "max_visits", "valid_since", "valid_until"] as const) {
		const value = fields[column];
		if (value != null) clauses.push(sql`${sql.identifier(column)} = ${value}`);
	}
	const tags = fields.tags;
	if (tags && tags !== "[]") {
		const sameLength =
			db.dialect === "mssql"
				? sql`(SELECT COUNT(*) FROM OPENJSON(links.tags)) = (SELECT COUNT(*) FROM OPENJSON(${tags}))`
				: db.dialect === "pg"
					? sql`json_array_length(links.tags::json) = json_array_length(${tags}::json)`
					: db.dialect === "mysql"
						? sql`JSON_LENGTH(links.tags) = JSON_LENGTH(${tags})`
						: sql`json_array_length(links.tags) = json_array_length(${tags})`;
		clauses.push(
			sameLength,
			db.dialect === "mysql"
				? sql`JSON_CONTAINS(links.tags, ${tags})`
				: sql`NOT EXISTS (
				SELECT j.value FROM ${jsonEach(db, sql`links.tags`)} AS j
				EXCEPT SELECT wanted.value FROM ${jsonEach(db, sql`${tags}`)} AS wanted
			)`,
		);
	}
	return sql`SELECT * FROM links WHERE ${sql.join(clauses, sql` AND `)}${linkScope(scope)} ORDER BY id ${pageLimit(db, 1)}`;
}

export function findReusableLink(db: Database, { fields, domain, custom }: Creation, scope: Scope) {
	return db.first<Link>(reusableLink(db, fields, domain, custom, scope));
}

export async function insertLink(
	db: Database,
	input: LinkInsert,
	scope: Scope,
	managedKeyId?: string,
): Promise<SavedLink | null> {
	const { code, fields, domain, createdAt, keyName, reuse } = input;
	const columns = ["code", "domain", "created_at", "api_key_name", ...Object.keys(fields)];
	const values = [code, domain, createdAt, keyName, ...Object.values(fields)];
	const parameters = values.map((value) => sql`${value}`);
	if (managedKeyId !== undefined) {
		columns[3] = "managed_api_key_id";
		parameters[3] = sql`(SELECT key_id FROM ziptwig_api_keys WHERE key_id = ${managedKeyId})`;
	}
	const into = sql`INSERT INTO links (${sql.join(columns.map(sql.identifier), sql`, `)})`;
	const params = sql.join(parameters, sql`, `);
	if (db.dialect === "mssql") {
		const match = reuse && reusableLink(db, fields, domain, reuse.custom, scope);
		const insert = sql`${into} SELECT ${params} WHERE NOT EXISTS (
   SELECT 1 FROM links WHERE domain = ${domain} AND ${exactCode(db, code)}
  )${match ? sql` AND NOT EXISTS (${match})` : sql.empty()};
  SELECT * FROM links WHERE id = SCOPE_IDENTITY()`;
		const [[created], existing] = await db.batch<Link>(match ? [insert, match] : [insert]);
		if (created) return { kind: "created", link: created };
		return existing?.[0] ? { kind: "existing", link: existing[0] } : null;
	}
	if (db.dialect === "mysql") {
		return db.transaction(async (tx) => {
			if (reuse) {
				const existing = await tx.first<Link>(reusableLink(db, fields, domain, reuse.custom, scope));
				if (existing) return { kind: "existing", link: existing };
			}
			const identity = sql`domain = ${domain} AND ${exactCode(db, code)}`;
			if (await tx.first(sql`SELECT 1 FROM links WHERE ${identity}`)) return null;
			await tx.execute(sql`${into} VALUES (${params})`);
			const link = await tx.first<Link>(sql`SELECT * FROM links WHERE id = LAST_INSERT_ID()`);
			if (!link) throw new Error("Missing inserted link.");
			return { kind: "created", link };
		});
	}
	const returning = sql`ON CONFLICT (domain, code) DO NOTHING RETURNING *`;
	if (!reuse) {
		const [created] = await db.all<Link>(sql`${into} VALUES (${params}) ${returning}`);
		return created ? { kind: "created", link: created } : null;
	}
	const match = reusableLink(db, fields, domain, reuse.custom, scope);
	// Look up after the guarded insert so conflicts with concurrent standalone inserts can be reused.
	const [[created], [existing]] = await db.batch<Link>(
		[sql`${into} SELECT ${params} WHERE NOT EXISTS (${match}) ${returning}`, match],
		"write",
	);
	if (created) return { kind: "created", link: created };
	return existing ? { kind: "existing", link: existing } : null;
}

export async function updateStoredLink(
	db: Database,
	domain: string,
	code: string,
	fields: LinkFields,
	scope: Scope,
): Promise<Link | null> {
	const assignments = Object.entries(fields).map(
		([field, value]) => sql`${sql.identifier(field)} = ${value}`,
	);
	const identity = sql`domain = ${domain} AND ${exactCode(db, code)}`;
	const where = sql`${identity}${linkScope(scope)}`;
	const update = sql`UPDATE links SET ${sql.join(assignments, sql`, `)} WHERE ${where}`;
	if (db.dialect === "mysql") {
		return db.transaction(async (tx) => {
			await tx.execute(update);
			return tx.first<Link>(sql`SELECT * FROM links WHERE ${where}`);
		});
	}
	if (db.dialect === "mssql") {
		const [[updated]] = await db.batch<Link>([
			sql`${update}; SELECT * FROM links
   WHERE @@ROWCOUNT > 0 AND ${identity}`,
		]);
		return updated ?? null;
	}
	return db.first<Link>(sql`${update} RETURNING *`);
}

export async function deleteStoredLink(
	db: Database,
	domain: string,
	code: string,
	threshold: number | null,
	scope: Scope,
): Promise<boolean> {
	if (db.dialect === "mysql") {
		const limit = threshold === null ? sql.empty() : sql` AND total < ${threshold}`;
		return db.transaction(
			async (tx) =>
				(await tx.execute(sql`DELETE FROM links
			WHERE domain = ${domain} AND ${exactCode(db, code)}${linkScope(scope)}${limit}`)) > 0,
		);
	}
	const limit =
		threshold === null ? sql.empty() : sql` AND total < CAST(${threshold} AS DOUBLE PRECISION)`;
	const deleted = await db.first(
		changed(
			db,
			sql`DELETE FROM links WHERE domain = ${domain}
  AND ${exactCode(db, code)}${linkScope(scope)}${limit}`,
			sql`id`,
		),
	);
	return Boolean(deleted);
}
