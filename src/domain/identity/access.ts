import { authority, validateCredentials } from "../shared/configuration";
import { isRecord } from "../shared/validation";

export interface Scope {
	author?: string;
	managedAuthorId?: string;
	domain?: string;
	noOrphanVisits?: boolean;
}

export interface Principal {
	keyName: string | null;
	managedKeyId?: string;
	scope: Scope;
}

export interface Credential {
	name: string;
	key: string;
	scope: Scope;
	expires: number;
}

const fields = ["name", "key", "authorOnly", "domain", "noOrphanVisits", "enabled", "expiresAt"];

function invalidConfig(): never {
	throw new Error(
		"Invalid API_KEYS: use unique names and keys, valid domains, booleans and ISO expiration dates.",
	);
}

function expiration(value: unknown): number {
	if (value === undefined) return Infinity;
	if (
		typeof value !== "string" ||
		!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value)
	)
		invalidConfig();
	const time = Date.parse(value);
	const calendar = value.slice(0, 10);
	if (!Number.isFinite(time) || new Date(calendar).toISOString().slice(0, 10) !== calendar)
		invalidConfig();
	return time;
}

export function credentials(
	raw: string,
	primary: string,
	primaryName: string,
	origin: string,
): Credential[] {
	let entries: unknown;
	try {
		entries = JSON.parse(raw);
	} catch {
		invalidConfig();
	}
	if (!Array.isArray(entries)) invalidConfig();
	const names = new Set([primaryName]);
	const keys = new Set([primary]);
	const result: Credential[] = [];
	for (const item of entries) {
		if (!isRecord(item) || Object.keys(item).some((k) => !fields.includes(k))) invalidConfig();
		const {
			name,
			key,
			authorOnly = false,
			domain,
			noOrphanVisits = false,
			enabled = true,
			expiresAt,
		} = item;
		if (
			typeof name !== "string" ||
			!name.trim() ||
			name !== name.trim() ||
			names.has(name) ||
			typeof key !== "string" ||
			keys.has(key) ||
			typeof authorOnly !== "boolean" ||
			typeof noOrphanVisits !== "boolean" ||
			typeof enabled !== "boolean"
		)
			invalidConfig();
		validateCredentials(key);
		names.add(name);
		keys.add(key);
		let host: string | undefined;
		if (domain !== undefined) {
			const canonical = authority(origin, domain);
			if (canonical === null || canonical === new URL(origin).host) invalidConfig();
			host = canonical;
		}
		const expires = expiration(expiresAt);
		if (enabled)
			result.push({
				key,
				name,
				expires,
				scope: { author: authorOnly ? name : undefined, domain: host, noOrphanVisits },
			});
	}
	return result;
}

export function restricted(scope: Scope) {
	return scope.author !== undefined || scope.domain !== undefined;
}
