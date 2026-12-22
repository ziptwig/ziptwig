import { type SQL, sql } from "drizzle-orm";
import type { Scope } from "../../domain/identity/access";
import { type DomainRedirects, redirectFields } from "../../domain/redirects/domain-redirects";
import { domainScope, linkScope } from "./access";
import type { Database } from "./connection";

const redirectColumns = {
	baseUrlRedirect: "base_url_redirect",
	regular404Redirect: "regular_404_redirect",
	invalidShortUrlRedirect: "invalid_short_url_redirect",
} satisfies Record<keyof DomainRedirects, string>;

const redirects = sql.join(
	redirectFields.map(
		(field) => sql`${sql.identifier(redirectColumns[field])} AS ${sql.identifier(field)}`,
	),
	sql`, `,
);

export async function patchDomainRedirects(
	db: Database,
	domain: string,
	patch: Partial<DomainRedirects>,
	{ scope = {}, defaultAuthority }: { scope?: Scope; defaultAuthority?: string } = {},
) {
	const columns: SQL[] = [sql`domain`];
	const values: SQL[] = [sql`${domain}`];
	const updates: SQL[] = [db.dialect === "mysql" ? sql`domain = domain` : sql`domain = excluded.domain`];
	for (const field of redirectFields) {
		const value = patch[field];
		if (value === undefined) continue;
		const column = sql.identifier(redirectColumns[field]);
		columns.push(sql`${column}`);
		values.push(sql`${value}`);
		updates.push(
			db.dialect === "mysql" ? sql`${column} = ${value}` : sql`${column} = excluded.${column}`,
		);
	}

	const permitted =
		scope.author === undefined
			? sql.empty()
			: sql` WHERE EXISTS (
		SELECT 1 FROM links WHERE domain <> '' AND domain = ${domain}${linkScope(scope)}
	)`;
	if (db.dialect === "mssql") {
		const assignments = columns.map((column, i) => sql`${column} = ${values[i]}`);
		const statements = [
			sql`IF EXISTS (SELECT 1 ${permitted}) BEGIN
   UPDATE domains SET ${sql.join(assignments, sql`, `)} WHERE domain = ${domain};
   IF @@ROWCOUNT = 0 INSERT INTO domains (${sql.join(columns, sql`, `)}) VALUES (${sql.join(values, sql`, `)});
   SELECT ${redirects} FROM domains WHERE domain = ${domain}; END`,
		];
		if (domain === "" && defaultAuthority !== undefined && scope.author === undefined)
			statements.push(sql`INSERT INTO ziptwig_domain_ids (authority) SELECT ${defaultAuthority}
    WHERE NOT EXISTS (SELECT 1 FROM ziptwig_domain_ids WHERE authority = ${defaultAuthority})`);
		const [[result]] = await db.batch<DomainRedirects>(statements);
		return result ?? null;
	}
	if (db.dialect === "mysql") {
		return db.transaction(async (tx) => {
			if (scope.author !== undefined && !(await tx.first(sql`SELECT 1${permitted}`))) return null;
			await tx.execute(sql`INSERT INTO domains (${sql.join(columns, sql`, `)}) VALUES (${sql.join(values, sql`, `)})
				ON DUPLICATE KEY UPDATE ${sql.join(updates, sql`, `)}`);
			if (domain === "" && defaultAuthority !== undefined && scope.author === undefined)
				await tx.execute(
					sql`INSERT INTO ziptwig_domain_ids (authority) VALUES (${defaultAuthority}) ON DUPLICATE KEY UPDATE authority = authority`,
				);
			return tx.first<DomainRedirects>(sql`SELECT ${redirects} FROM domains WHERE domain = ${domain}`);
		});
	}
	// Updating supplied columns only also preserves concurrent patches of different fields.
	const update = sql`
		INSERT INTO domains (${sql.join(columns, sql`, `)}) SELECT ${sql.join(values, sql`, `)}${permitted}
		ON CONFLICT (domain) DO UPDATE SET ${sql.join(updates, sql`, `)}
		RETURNING ${redirects}
	`;
	if (domain !== "" || defaultAuthority === undefined || scope.author !== undefined)
		return db.first<DomainRedirects>(update);
	const [[result]] = await db.batch<DomainRedirects>([
		update,
		sql`INSERT INTO ziptwig_domain_ids (authority)
			SELECT ${defaultAuthority} WHERE NOT EXISTS (
				SELECT 1 FROM ziptwig_domain_ids WHERE authority = ${defaultAuthority}
			) ON CONFLICT DO NOTHING`,
	]);
	return result ?? null;
}

export function listDomains(db: Database, scope: Scope) {
	return db.all<DomainRedirects & { domain: string }>(sql`
		SELECT domain, ${redirects} FROM domains AS d
		WHERE (domain = '' OR base_url_redirect IS NOT NULL OR regular_404_redirect IS NOT NULL
		   OR invalid_short_url_redirect IS NOT NULL OR EXISTS (SELECT 1 FROM links WHERE domain = d.domain))
		   ${domainScope(scope)}
		ORDER BY domain
	`);
}

export async function deleteVisits(db: Database, linkId: number | null): Promise<number> {
	const where = linkId === null ? sql`link_id IS NULL` : sql`link_id = ${linkId}`;
	const deletion = sql`DELETE FROM visits WHERE ${where}`;
	if (db.dialect === "mssql") {
		const count = await db.first<{ n: number }>(sql`${deletion}; SELECT @@ROWCOUNT AS n`);
		return count?.n ?? 0;
	}
	if (db.dialect === "mysql") {
		return db.transaction(async (tx) => {
			if (linkId !== null) await tx.first(sql`SELECT id FROM links WHERE id = ${linkId} FOR UPDATE`);
			return tx.execute(deletion);
		}, "visit");
	}
	if (db.dialect === "pg") {
		const [count] = await db.all<{ n: number | string }>(sql`
			WITH deleted AS (${deletion} RETURNING 1) SELECT count(*) AS n FROM deleted
		`);
		return Number(count.n);
	}
	// SQLite cannot count RETURNING rows in SQL; keep the count and delete in the same transaction.
	const [[count]] = await db.batch<{ n: number }>(
		[sql`SELECT count(*) AS n FROM visits WHERE ${where}`, deletion],
		"write",
	);
	return count.n;
}
