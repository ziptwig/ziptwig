import { Database } from "bun:sqlite";
import { resolve } from "node:path";
import { SQL } from "bun";
import { parseLinkDate } from "../../../domain/shared/dates";
import { apiKeyHash } from "./api-keys";

export interface ShlinkKey {
	id: string;
	name: string;
	hash: string;
	enabled: boolean;
	expiresAt: number | null;
	authorOnly: boolean;
	noOrphanVisits: boolean;
	domain: string | null;
}

export interface ShlinkOwner {
	code: string;
	domain: string | null;
	longUrl: string;
	keyId: string;
}

type Query = <T>(statement: string) => T[] | Promise<T[]>;

// Only these fixed diagnostics may leave the reader. Driver errors may contain
// source credentials, and broken values can themselves be plaintext keys.
class SourceError extends Error {}

function expiration(value: unknown, timeZone: string): number | null {
	if (value === null) return null;
	// Doctrine stores the wall time without its zone. Do not allow relative dates
	// or normalize an invalid calendar date into a later expiration.
	if (
		typeof value === "string" &&
		/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?$/.test(value)
	) {
		const time = parseLinkDate(value, timeZone, true).getTime();
		if (Number.isFinite(time)) return time;
	}
	throw new SourceError("Invalid Shlink API key expiration.");
}

function enabled(value: unknown): boolean {
	if (value === true || value === 1 || value === "1") return true;
	if (value === false || value === 0 || value === "0") return false;
	throw new SourceError("Invalid Shlink API key state.");
}

function applyRole(key: ShlinkKey, role: unknown, value: unknown, domains: Map<string, string>) {
	const invalid = () => new SourceError("Unsupported or invalid Shlink API key role.");
	let meta: unknown;
	try {
		meta = typeof value === "string" ? JSON.parse(value) : undefined;
	} catch {
		throw invalid();
	}
	if (typeof meta !== "object" || meta === null) throw invalid();
	if (
		role === "DOMAIN_SPECIFIC" &&
		key.domain === null &&
		!Array.isArray(meta) &&
		"domain_id" in meta &&
		typeof meta.domain_id === "string" &&
		(!("authority" in meta) || typeof meta.authority === "string") &&
		Object.keys(meta).every((field) => field === "domain_id" || field === "authority")
	) {
		// The stored authority is only a display label. Shlink scopes by domain ID.
		const domain = domains.get(meta.domain_id);
		if (!domain) throw invalid();
		key.domain = domain;
		return;
	} else if (Object.keys(meta).length === 0) {
		if (role === "AUTHORED_SHORT_URLS" && !key.authorOnly) {
			key.authorOnly = true;
			return;
		}
		if (role === "NO_ORPHAN_VISITS" && !key.noOrphanVisits) {
			key.noOrphanVisits = true;
			return;
		}
	}
	throw invalid();
}

async function collect(query: Query, mysql: boolean, timeZone: string, ownership: boolean) {
	const asText = (column: string) => `CAST(${column} AS ${mysql ? "CHAR" : "TEXT"})`;
	const keyColumn = mysql ? "k.`key`" : 'k."key"';
	const rows = await query<{
		id: string;
		name: string | null;
		key_hash: string;
		enabled: unknown;
		expiration_date: string | null;
	}>(`
		SELECT ${asText("k.id")} AS id, k.name, ${keyColumn} AS key_hash, k.enabled,
			${asText("k.expiration_date")} AS expiration_date
		FROM api_keys k ORDER BY k.id`);
	const hashes = new Set<string>();
	for (const row of rows) {
		if (
			typeof row.key_hash !== "string" ||
			!/^[0-9a-f]{64}$/.test(row.key_hash) ||
			hashes.has(row.key_hash)
		)
			throw new SourceError("Invalid or duplicate Shlink API key hash.");
		hashes.add(row.key_hash);
	}

	const keys = new Map<string, ShlinkKey>();
	const names = new Set<string>();
	for (const row of rows) {
		const { id } = row;
		if (!/^[1-9][0-9]*$/.test(id) || keys.has(id)) throw new SourceError("Invalid Shlink API key ID.");
		if (typeof row.name !== "string" && row.name !== null)
			throw new SourceError("Invalid Shlink API key name.");
		// Shlink uses a custom key as its fallback name, including INITIAL_API_KEY.
		const name = row.name && !hashes.has(apiKeyHash(row.name)) ? row.name : `shlink-key-${id}`;
		if (names.has(name))
			throw new SourceError("Shlink API key names conflict after removing plaintext key names.");
		names.add(name);
		keys.set(id, {
			id,
			name,
			hash: row.key_hash,
			enabled: enabled(row.enabled),
			expiresAt: expiration(row.expiration_date, timeZone),
			authorOnly: false,
			noOrphanVisits: false,
			domain: null,
		});
	}

	const roles = await query<{ key_id: string; role_name: string; meta: unknown }>(`
		SELECT ${asText("api_key_id")} AS key_id, role_name, ${asText("meta")} AS meta FROM api_key_roles`);
	const domains = new Map<string, string>();
	if (ownership || roles.some((role) => role.role_name === "DOMAIN_SPECIFIC")) {
		for (const { id, authority } of await query<{ id: string; authority: string }>(`
			SELECT ${asText("id")} AS id, authority FROM domains`)) {
			if (typeof authority !== "string" || !authority)
				throw new SourceError("Invalid Shlink source domain.");
			domains.set(id, authority);
		}
	}
	for (const role of roles) {
		const key = keys.get(role.key_id);
		if (!key) throw new SourceError("A Shlink API key role references a missing key.");
		applyRole(key, role.role_name, role.meta, domains);
	}

	const owners: ShlinkOwner[] = [];
	if (ownership) {
		const links = await query<{
			short_code: string;
			original_url: string;
			domain_id: string | null;
			key_id: string;
		}>(`
			SELECT short_code, original_url, ${asText("domain_id")} AS domain_id, ${asText("author_api_key_id")} AS key_id
			FROM short_urls WHERE author_api_key_id IS NOT NULL ORDER BY id`);
		for (const link of links) {
			const domain = link.domain_id === null ? null : domains.get(link.domain_id);
			if (
				!keys.has(link.key_id) ||
				domain === undefined ||
				typeof link.short_code !== "string" ||
				!link.short_code ||
				typeof link.original_url !== "string" ||
				!link.original_url
			)
				throw new SourceError("Invalid Shlink short URL ownership.");
			owners.push({ code: link.short_code, domain, longUrl: link.original_url, keyId: link.key_id });
		}
	}
	return { keys: [...keys.values()], owners };
}

export async function readShlinkSource(
	location: string,
	timeZone: string,
	ownership: boolean,
): Promise<{
	keys: ShlinkKey[];
	owners: ShlinkOwner[];
}> {
	try {
		const mysql = location.startsWith("mysql://");
		if (mysql || /^postgres(?:ql)?:\/\//.test(location)) {
			const sql = new SQL(location, { max: 1, connectionTimeout: 8 });
			try {
				if (!mysql) {
					return await sql.begin("ISOLATION LEVEL REPEATABLE READ READ ONLY", (tx) =>
						collect(<T>(statement: string) => tx.unsafe<T[]>(statement), false, timeZone, ownership),
					);
				}
				const connection = await sql.reserve();
				try {
					await connection`SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ`;
					return await connection.begin("WITH CONSISTENT SNAPSHOT, READ ONLY", (tx) =>
						collect(<T>(statement: string) => tx.unsafe<T[]>(statement), true, timeZone, ownership),
					);
				} finally {
					connection.release();
				}
			} finally {
				await sql.close();
			}
		}
		if (/^[a-z][a-z\d+.-]*:\/\//i.test(location))
			throw new SourceError("Use a Shlink SQLite path, PostgreSQL URL or MySQL URL.");
		const db = new Database(resolve(location), { readonly: true });
		try {
			db.run("BEGIN");
			const result = await collect(
				<T>(statement: string) => db.query<T, []>(statement).all(),
				false,
				timeZone,
				ownership,
			);
			db.run("COMMIT");
			return result;
		} finally {
			db.close();
		}
	} catch (error) {
		if (error instanceof SourceError) throw error;
		throw new SourceError(
			"Could not read the Shlink source database. Check the connection, permissions and Shlink 5.2.1 schema.",
		);
	}
}
