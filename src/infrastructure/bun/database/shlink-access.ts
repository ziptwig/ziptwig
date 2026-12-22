import { type SQL, sql } from "drizzle-orm";
import type { Database, MysqlSession } from "../../database/connection";
import type { ShlinkKey, ShlinkOwner } from "./shlink-source";

// Only an exact replay may reuse a key. Any other name/hash collision must fail the
// transaction, not update a local credential or silently bind its links to another key.
function insertKey(key: ShlinkKey) {
	const { name, hash, domain, expiresAt } = key;
	const enabled = Number(key.enabled);
	const authorOnly = Number(key.authorOnly);
	const noOrphanVisits = Number(key.noOrphanVisits);
	return sql`INSERT INTO ziptwig_api_keys
		(name, key_id, key_hash, enabled, expires_at, author_only, domain, no_orphan_visits, ordinal)
		SELECT ${name}, ${crypto.randomUUID()}, ${hash}, ${enabled}, ${expiresAt},
			${authorOnly}, ${domain}, ${noOrphanVisits}, COALESCE((SELECT MAX(ordinal) FROM ziptwig_api_keys), 0) + 1
		WHERE NOT EXISTS (
			SELECT 1 FROM ziptwig_api_keys WHERE name = ${name} AND key_hash = ${hash}
			AND enabled = ${enabled} AND expires_at IS NOT DISTINCT FROM ${expiresAt}
			AND author_only = ${authorOnly} AND domain IS NOT DISTINCT FROM ${domain}
			AND no_orphan_visits = ${noOrphanVisits}
		)`;
}

function assignOwners(batch: SQL[], keys: ShlinkKey[], owners: ShlinkOwner[], mssql: boolean) {
	const names = new Map(keys.map((key) => [key.id, key.name]));
	// LEFT JOIN + NOT NULL turns missing, ambiguous or differently owned targets into
	// a rollback. Use the source code, not a local code generated on collision.
	if (!mssql)
		batch.push(
			sql`CREATE TEMP TABLE shlink_owners (link_id BIGINT NOT NULL PRIMARY KEY, key_id TEXT NOT NULL)`,
		);
	for (let start = 0; start < owners.length; start += 500) {
		const values: SQL[] = [];
		for (let i = start; i < Math.min(start + 500, owners.length); i++) {
			const { code, domain, longUrl, keyId } = owners[i];
			values.push(sql`(${code}, ${domain ?? ""}, ${longUrl}, ${names.get(keyId) ?? null})`);
		}
		const tuples = sql.join(values, sql`, `);
		const into = mssql
			? sql`DECLARE @owners TABLE (link_id int NOT NULL PRIMARY KEY, key_id nvarchar(36) NOT NULL);
   INSERT INTO @owners(link_id, key_id) SELECT l.id, k.key_id FROM (VALUES ${tuples}) i(code, domain, url, name)`
			: sql`WITH incoming(code, domain, url, name) AS (VALUES ${tuples})
    INSERT INTO shlink_owners(link_id, key_id) SELECT l.id, k.key_id FROM incoming i`;
		batch.push(sql`${into}
			LEFT JOIN ziptwig_api_keys k ON k.name = i.name
			LEFT JOIN links l ON l.import_source = 'shlink' AND l.import_code = i.code
				AND l.domain = i.domain AND l.long_url = i.url AND l.api_key_name IS NULL
    AND (l.managed_api_key_id IS NULL OR l.managed_api_key_id = k.key_id)
    ${
			mssql
				? sql`; UPDATE l SET managed_api_key_id = o.key_id FROM links l JOIN @owners o ON o.link_id = l.id
     WHERE l.managed_api_key_id IS NULL`
				: sql.empty()
		}`);
	}
	if (!mssql)
		batch.push(
			sql`UPDATE links SET managed_api_key_id = o.key_id FROM shlink_owners o
			WHERE links.id = o.link_id AND links.managed_api_key_id IS NULL`,
			sql`DROP TABLE shlink_owners`,
		);
}

async function importMysqlAccess(tx: MysqlSession, keys: ShlinkKey[], owners: ShlinkOwner[]) {
	const names = new Map<string, string>();
	for (const key of keys) {
		const { name, hash, domain, expiresAt } = key;
		names.set(key.id, name);
		const enabled = Number(key.enabled);
		const authorOnly = Number(key.authorOnly);
		const noOrphanVisits = Number(key.noOrphanVisits);
		const replay =
			await tx.first(sql`SELECT 1 FROM ziptwig_api_keys WHERE name = ${name} AND key_hash = ${hash}
			AND enabled = ${enabled} AND expires_at <=> ${expiresAt} AND author_only = ${authorOnly}
			AND domain <=> ${domain} AND no_orphan_visits = ${noOrphanVisits}`);
		if (!replay)
			await tx.execute(sql`INSERT INTO ziptwig_api_keys
			(name, key_id, key_hash, enabled, expires_at, author_only, domain, no_orphan_visits)
			VALUES (${name}, ${crypto.randomUUID()}, ${hash}, ${enabled}, ${expiresAt}, ${authorOnly}, ${domain}, ${noOrphanVisits})`);
		if (domain !== null)
			await tx.execute(
				sql`INSERT INTO domains (domain) VALUES (${domain}) ON DUPLICATE KEY UPDATE domain = domain`,
			);
	}
	for (let start = 0; start < owners.length; start += 500) {
		const incoming = owners
			.slice(start, start + 500)
			.map(({ code, domain, longUrl, keyId }) => [code, domain ?? "", longUrl, names.get(keyId)]);
		// With CLIENT_FOUND_ROWS an exact replay counts as a match, but a missing or
		// differently owned link fails the whole transaction, including key creation.
		const assigned =
			await tx.execute(sql`UPDATE links l JOIN JSON_TABLE(${JSON.stringify(incoming)}, '$[*]' COLUMNS(
			code LONGTEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin PATH '$[0]',
			domain LONGTEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin PATH '$[1]',
			url LONGTEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin PATH '$[2]',
			name LONGTEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin PATH '$[3]'
		)) i ON l.import_source = 'shlink' AND l.import_digest = UNHEX(SHA2(i.code, 256))
			AND l.import_code = i.code AND l.domain = i.domain AND l.long_url = i.url
		JOIN ziptwig_api_keys k ON k.name = i.name SET l.managed_api_key_id = k.key_id
		WHERE l.api_key_name IS NULL AND (l.managed_api_key_id IS NULL OR l.managed_api_key_id = k.key_id)`);
		if (assigned !== incoming.length) throw new Error("Unmatched Shlink author.");
	}
}

export async function importShlinkAccess(db: Database, keys: ShlinkKey[], owners: ShlinkOwner[]) {
	try {
		if (db.dialect === "mysql") return await db.transaction((tx) => importMysqlAccess(tx, keys, owners));
		const batch: SQL[] = [];
		if (db.dialect === "pg") {
			batch.push(sql`LOCK TABLE ziptwig_api_keys IN SHARE ROW EXCLUSIVE MODE`);
			if (owners.length) batch.push(sql`LOCK TABLE links IN SHARE ROW EXCLUSIVE MODE`);
		}
		for (const key of keys) batch.push(insertKey(key));
		for (const domain of new Set(keys.map((key) => key.domain))) {
			if (domain !== null)
				batch.push(
					db.dialect === "mssql"
						? sql`INSERT INTO domains (domain) SELECT ${domain} WHERE NOT EXISTS (SELECT 1 FROM domains WHERE domain = ${domain})`
						: sql`INSERT INTO domains (domain) VALUES (${domain}) ON CONFLICT DO NOTHING`,
				);
		}
		if (owners.length) assignOwners(batch, keys, owners, db.dialect === "mssql");
		await db.batch(batch);
	} catch {
		// Driver messages can include bound key hashes. Never pass them to the console.
		throw new Error(
			"Could not import credentials. Check for key or ownership conflicts and database permissions. No keys or ownership changes were applied.",
		);
	}
}
