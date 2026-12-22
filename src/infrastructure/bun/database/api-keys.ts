import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import type { ApiKeyStore } from "../../../application/identity/manage-api-keys";
import type { Principal } from "../../../domain/identity/access";
import { type Database, changed as returningName } from "../../database/connection";

interface KeyRow {
	name: string;
	enabled: number;
	expires_at: number | bigint | string | null;
	author_only: number;
	domain: string | null;
	no_orphan_visits: number;
}

const columns = sql`name, enabled, expires_at, author_only, domain, no_orphan_visits`;
const enabled = sql`enabled = 1`;
const active = () => sql`${enabled} AND (expires_at IS NULL OR expires_at > ${Date.now()})`;
export const apiKeyHash = (key: string) => createHash("sha256").update(key).digest("hex");
const nextOrdinal = sql`(SELECT COALESCE(MAX(ordinal), 0) + 1 FROM ziptwig_api_keys)`;
const keyWriteLock = (db: Database) =>
	db.dialect === "pg" ? [sql`LOCK TABLE ziptwig_api_keys IN SHARE ROW EXCLUSIVE MODE`] : [];

export async function hasManagedApiKeys(db: Database) {
	return (
		(await db.first(sql`
  SELECT ${db.dialect === "mssql" ? sql`TOP (1)` : sql.empty()} 1 FROM ziptwig_api_keys WHERE ${active()} ${db.dialect === "mssql" ? sql.empty() : sql`LIMIT 1`}
	`)) !== null
	);
}

export function managedKeyLookup(db: Database): (key: string) => Promise<Principal | null> {
	return async (key) => {
		const row = await db.first<
			Pick<KeyRow, "name" | "author_only" | "domain" | "no_orphan_visits"> & { key_id: string }
		>(sql`
			SELECT key_id, name, author_only, domain, no_orphan_visits
			FROM ziptwig_api_keys WHERE key_hash = ${apiKeyHash(key)} AND ${active()}
		`);
		return (
			row && {
				keyName: row.name,
				managedKeyId: row.key_id,
				scope: {
					author: row.author_only ? row.name : undefined,
					managedAuthorId: row.author_only ? row.key_id : undefined,
					domain: row.domain ?? undefined,
					noOrphanVisits: Boolean(row.no_orphan_visits),
				},
			}
		);
	};
}

export async function managedDomainId(db: Database, domain: string) {
	const row = await db.first<{ id: number | string }>(
		sql`SELECT id FROM ziptwig_domain_ids WHERE authority = ${domain}`,
	);
	if (!row) throw new Error("Missing domain identity.");
	return row.id;
}

export function managedApiKeys(db: Database) {
	const namedKey = (name: string) =>
		db.dialect === "mysql"
			? sql`name_digest = UNHEX(SHA2(${name}, 256)) AND name = ${name}`
			: sql`name = ${name}`;
	return {
		async hasName(name: string) {
			return (await db.first(sql`SELECT 1 FROM ziptwig_api_keys WHERE ${namedKey(name)}`)) !== null;
		},
		async create(key, { name, expiresAt, authorOnly, domain, noOrphanVisits }) {
			const keyId = crypto.randomUUID();
			const hash = apiKeyHash(key);
			if (db.dialect === "mysql") {
				return db.transaction(async (tx) => {
					if (
						await tx.first(
							sql`SELECT 1 FROM ziptwig_api_keys WHERE (${namedKey(name)}) OR key_hash = ${hash}`,
						)
					)
						return false;
					await tx.execute(sql`INSERT INTO ziptwig_api_keys (name, key_id, key_hash, expires_at, author_only, domain, no_orphan_visits)
						VALUES (${name}, ${keyId}, ${hash}, ${expiresAt}, ${Number(authorOnly)}, ${domain}, ${Number(noOrphanVisits)})`);
					if (domain === "")
						await tx.execute(
							sql`INSERT INTO ziptwig_domain_ids (authority) VALUES ('') ON DUPLICATE KEY UPDATE authority = authority`,
						);
					else if (domain !== null)
						await tx.execute(
							sql`INSERT INTO domains (domain) VALUES (${domain}) ON DUPLICATE KEY UPDATE domain = domain`,
						);
					return true;
				});
			}
			const values = sql`${name}, ${keyId}, ${hash}, ${expiresAt}, ${Number(authorOnly)}, ${domain}, ${Number(noOrphanVisits)}, ${nextOrdinal}`;
			const into = sql`INSERT INTO ziptwig_api_keys (name, key_id, key_hash, expires_at, author_only, domain, no_orphan_visits, ordinal)`;
			if (db.dialect === "mssql") {
				const statements = [
					sql`${into} OUTPUT inserted.name SELECT ${values} WHERE NOT EXISTS (
     SELECT 1 FROM ziptwig_api_keys WHERE name = ${name} OR key_hash = ${hash})`,
				];
				if (domain !== null) {
					const table = domain === "" ? sql`ziptwig_domain_ids` : sql`domains`;
					const column = domain === "" ? sql`authority` : sql`domain`;
					statements.push(sql`INSERT INTO ${table} (${column}) SELECT domain FROM ziptwig_api_keys
      WHERE key_id = ${keyId} AND NOT EXISTS (SELECT 1 FROM ${table} WHERE ${column} = ${domain})`);
				}
				const [created] = await db.batch(statements);
				return created.length > 0;
			}
			const insert = sql`${into} VALUES (${values}) ON CONFLICT DO NOTHING RETURNING name`;
			if (domain === null) return (await db.first(insert)) !== null;
			// A literal empty role authority is distinct from the default-domain row.
			const registration =
				domain === ""
					? sql`INSERT INTO ziptwig_domain_ids (authority) SELECT domain FROM ziptwig_api_keys
					WHERE key_id = ${keyId} AND NOT EXISTS (SELECT 1 FROM ziptwig_domain_ids WHERE authority = '')
					ON CONFLICT DO NOTHING`
					: sql`INSERT INTO domains (domain) SELECT domain FROM ziptwig_api_keys
					WHERE key_id = ${keyId} ON CONFLICT DO NOTHING`;
			const [created] = await db.batch([insert, registration]);
			return created.length > 0;
		},
		async initialize(key, name) {
			if (db.dialect === "mysql") {
				return db.transaction(async (tx) => {
					if (await tx.first(sql`SELECT 1 FROM ziptwig_api_keys LIMIT 1`)) return false;
					await tx.execute(
						sql`INSERT INTO ziptwig_api_keys (name, key_id, key_hash) VALUES (${name}, ${crypto.randomUUID()}, ${apiKeyHash(key)})`,
					);
					return true;
				});
			}
			const results = await db.batch([
				...keyWriteLock(db),
				returningName(
					db,
					sql`
				INSERT INTO ziptwig_api_keys (name, key_id, key_hash, ordinal)
				SELECT ${name}, ${crypto.randomUUID()}, ${apiKeyHash(key)}, ${nextOrdinal}
				WHERE NOT EXISTS (SELECT 1 FROM ziptwig_api_keys)
   `,
					sql`name`,
				),
			]);
			return results[results.length - 1].length > 0;
		},
		async list(enabledOnly) {
			const rows = await db.all<KeyRow>(sql`
				SELECT ${columns} FROM ziptwig_api_keys
				${enabledOnly ? sql`WHERE ${enabled}` : sql.empty()} ORDER BY ordinal, name
			`);
			return rows.map((row) => ({
				name: row.name,
				enabled: Boolean(row.enabled),
				expiresAt: row.expires_at === null ? null : Number(row.expires_at),
				authorOnly: Boolean(row.author_only),
				domain: row.domain,
				noOrphanVisits: Boolean(row.no_orphan_visits),
			}));
		},
		async disable(name) {
			if (db.dialect === "mysql") {
				return db.transaction(
					async (tx) =>
						(await tx.execute(sql`UPDATE ziptwig_api_keys SET enabled = 0 WHERE ${namedKey(name)}`)) > 0,
				);
			}
			return (
				(await db.first(
					returningName(
						db,
						sql`UPDATE ziptwig_api_keys SET enabled = 0 WHERE ${namedKey(name)}`,
						sql`name`,
					),
				)) !== null
			);
		},
		async delete(name) {
			if (db.dialect === "mysql")
				return db.transaction(
					async (tx) =>
						(await tx.execute(sql`DELETE FROM ziptwig_api_keys WHERE ${namedKey(name)}`)) > 0,
				);
			return (
				(await db.first(
					returningName(db, sql`DELETE FROM ziptwig_api_keys WHERE ${namedKey(name)}`, sql`name`),
				)) !== null
			);
		},
		async rename(previous, name, reserved = false) {
			if (db.dialect === "mysql") {
				return db.transaction(async (tx) => {
					if (!(await tx.first(sql`SELECT 1 FROM ziptwig_api_keys WHERE ${namedKey(previous)}`)))
						return "missing";
					if (
						reserved ||
						(previous !== name &&
							(await tx.first(sql`SELECT 1 FROM ziptwig_api_keys WHERE ${namedKey(name)}`)))
					)
						return "conflict";
					await tx.execute(sql`UPDATE ziptwig_api_keys SET name = ${name} WHERE ${namedKey(previous)}`);
					return "renamed";
				});
			}
			const available =
				previous === name
					? sql`1 = 1`
					: sql`NOT EXISTS (SELECT 1 FROM ziptwig_api_keys WHERE ${namedKey(name)})`;
			const results = await db.batch([
				...keyWriteLock(db),
				returningName(
					db,
					sql`UPDATE ziptwig_api_keys SET name = ${name}
     WHERE ${namedKey(previous)} AND ${reserved ? sql`1 = 0` : available}`,
					sql`name`,
				),
				sql`SELECT name FROM ziptwig_api_keys WHERE ${namedKey(previous)}`,
			]);
			const [changed, stillExists] = results.slice(-2);
			return changed.length ? "renamed" : stillExists.length ? "conflict" : "missing";
		},
	} satisfies ApiKeyStore;
}
