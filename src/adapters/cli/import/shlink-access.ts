import { authority } from "../../../domain/shared/configuration";
import { apiKeyHash } from "../../../infrastructure/bun/database/api-keys";
import { importShlinkAccess } from "../../../infrastructure/bun/database/shlink-access";
import { readShlinkSource } from "../../../infrastructure/bun/database/shlink-source";
import { CommandError, type Context } from "../console/context";
import { environmentKeys } from "../identity/keys";

async function sourceLocation(ctx: Context) {
	const path = (
		await ctx.ask("Shlink SQLite snapshot path or @file containing the database URL?")
	).trim();
	if (path.startsWith("@")) {
		const url = await Bun.file(path.slice(1))
			.text()
			.catch(() => "");
		if (/^(postgres(?:ql)?|mysql):\/\//.test(url.trim())) return url.trim();
		throw new CommandError("Cannot read a PostgreSQL or MySQL URL from the supplied file.");
	}
	if (!path || path.includes("://"))
		throw new CommandError("Enter a SQLite snapshot path or @file, not a connection URL.");
	return path;
}

export async function prepareAccess(ctx: Context, secret: string, timeZone: string) {
	const ownership = await ctx.confirm("Preserve short URL ownership?", false);
	const { keys, owners } = await readShlinkSource(await sourceLocation(ctx), timeZone, ownership);
	const digest = apiKeyHash(secret);
	const admin = keys.find((key) => key.hash === digest);
	if (
		!admin?.enabled ||
		admin.authorOnly ||
		admin.noOrphanVisits ||
		admin.domain !== null ||
		(admin.expiresAt !== null && admin.expiresAt <= Date.now())
	) {
		throw new CommandError("Use an active administrator API key from the same Shlink database.");
	}
	const reserved = environmentKeys(ctx);
	const hashes = new Set<string>();
	for (const key of reserved.keys) if (key) hashes.add(apiKeyHash(key));
	const defaultHost = new URL(ctx.origin).host;
	function checkDomain(domain: string | null) {
		if (domain !== null && (authority(ctx.origin, domain) !== domain || domain === defaultHost))
			throw new CommandError(
				"A source domain cannot be represented separately from the ZipTwig default domain. Check DEFAULT_ORIGIN and the source authorities.",
			);
	}
	for (const key of keys) {
		checkDomain(key.domain);
		if (reserved.names.has(key.name) || hashes.has(key.hash))
			throw new CommandError(
				"A Shlink credential conflicts with API_KEY, API_KEY_NAME or API_KEYS. Use separate destination credentials.",
			);
	}
	// The HTTP catalog and database snapshot must agree before granting access.
	const pending = new Map<string, string>();
	for (const owner of owners) {
		checkDomain(owner.domain);
		pending.set(`${owner.domain ?? ""}/${owner.code}`, owner.longUrl);
	}
	return {
		observe(code: string, domain: string | undefined, longUrl: string) {
			if (!pending.size) return;
			const id = `${domain ?? ""}/${code}`;
			if (pending.get(id) === longUrl) pending.delete(id);
		},
		async save() {
			if (pending.size)
				throw new CommandError(
					"Shlink ownership does not match the HTTP catalog. Pause writes and refresh the database snapshot.",
				);
			await importShlinkAccess(ctx.db, keys, owners);
			ctx.print(` Migrated ${keys.length} API keys and ${owners.length} link ownership records.`);
		},
	};
}
