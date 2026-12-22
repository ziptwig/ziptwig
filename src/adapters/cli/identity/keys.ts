import {
	type ApiKeyRoles,
	type ApiKeyStore,
	generateApiKey,
} from "../../../application/identity/manage-api-keys";
import { validateCredentials } from "../../../domain/shared/configuration";
import { formatCalendarDate, parseLinkDate } from "../../../domain/shared/dates";
import { isRecord } from "../../../domain/shared/validation";
import { managedApiKeys, managedDomainId } from "../../../infrastructure/bun/database/api-keys";
import { type Command, CommandError, type Context } from "../console/context";
import { block, color } from "../console/terminal";

export function environmentKeys(ctx: Context) {
	const names = new Set([ctx.env.API_KEY_NAME || undefined]);
	const keys = new Set([ctx.env.API_KEY]);
	if (ctx.env.API_KEYS) {
		let entries: unknown;
		try {
			entries = JSON.parse(ctx.env.API_KEYS);
		} catch {
			throw new CommandError("Invalid API_KEYS configuration.");
		}
		if (Array.isArray(entries)) {
			for (const entry of entries) {
				if (!isRecord(entry)) continue;
				if (typeof entry.name === "string") names.add(entry.name);
				if (typeof entry.key === "string") keys.add(entry.key);
			}
		}
	}
	return { names, keys };
}

function roles({ authorOnly, domain, noOrphanVisits }: ApiKeyRoles) {
	const list = [];
	if (authorOnly) list.push({ name: "AUTHORED_SHORT_URLS", friendly: "Author only", metadata: "" });
	if (domain !== null)
		list.push({
			name: "DOMAIN_SPECIFIC",
			friendly: `Domain only: ${domain}`,
			metadata: `'authority' => ${domain}`,
		});
	if (noOrphanVisits)
		list.push({ name: "NO_ORPHAN_VISITS", friendly: "No orphan visits", metadata: "" });
	return list;
}

async function askKeyName(ctx: Context, question: string) {
	try {
		return (await ctx.ask(question)) || undefined;
	} finally {
		ctx.print("");
	}
}

async function selectKey(ctx: Context, store: ApiKeyStore, operation: "delete" | "disable") {
	if (ctx.args[0] !== undefined) return ctx.args[0];
	if (!ctx.interactive) {
		ctx.print(block("WARNING", "An API key name was not provided."));
		throw new CommandError("", 2);
	}
	const names = (await store.list(operation === "disable")).map(({ name }) => name);
	if (!names.length) throw new CommandError("Choice question must have at least 1 choice available.");
	let invalidChoice: string | undefined;
	while (true) {
		let choice: string;
		try {
			choice = await ctx.ask(`What API key do you want to ${operation}?`, undefined, { choices: names });
		} catch (error) {
			if (invalidChoice !== undefined && error instanceof Error && error.message === "Aborted.")
				throw new CommandError(invalidChoice);
			ctx.print("");
			throw error;
		}
		ctx.print("");
		if (names.includes(choice)) return choice;
		const name = /^(?:0|[1-9]\d*)$/.test(choice) ? names[Number(choice)] : undefined;
		if (name !== undefined) return name;
		invalidChoice = `Value "${choice}" is invalid`;
		ctx.print(block("ERROR", invalidChoice));
	}
}

async function retireKey(ctx: Context, operation: "delete" | "disable") {
	const store = managedApiKeys(ctx.db);
	const name = await selectKey(ctx, store, operation);
	if (operation === "delete" && ctx.interactive) {
		ctx.print(block("WARNING", "You are about to delete an API key. This action cannot be undone."));
		if (!(await ctx.confirm("Are you sure you want to delete the API key?"))) {
			ctx.print("");
			throw new CommandError("", 2);
		}
	}
	if (!(await store[operation](name))) {
		const message = `API key with name "${name}" not found`;
		if (operation === "disable") throw new CommandError(message);
		ctx.print(block("ERROR", message));
		throw new CommandError("");
	}
	ctx.print(block("OK", `API key "${name}" properly ${operation}d`));
}

export const keyCommands = {
	"api-key:generate": {
		async run(ctx) {
			const expiration = ctx.value("expiration-date");
			const expiresAt =
				expiration === undefined ? null : parseLinkDate(expiration, ctx.env.TIMEZONE || "UTC").getTime();
			if (expiresAt !== null && !Number.isFinite(expiresAt))
				throw new CommandError(`Failed to parse time string (${expiration})`);
			const domain = ctx.value("domain-only") ?? null;
			const name = ctx.value("name");
			const { names, keys } = environmentKeys(ctx);
			const store = managedApiKeys(ctx.db);
			if (domain === new URL(ctx.origin).host) {
				if (name && name !== "0" && (names.has(name) || (await store.hasName(name))))
					throw new CommandError(`Another API key with name "${name}" already exists`);
				throw new CommandError(
					'You cannot create an API key with the "DOMAIN_SPECIFIC" role attached to the default domain. The role is currently limited to non-default domains.',
				);
			}
			const details = {
				name,
				expiresAt,
				domain,
				authorOnly: ctx.flag("author-only"),
				noOrphanVisits: ctx.flag("no-orphan-visits"),
			};
			const key = await generateApiKey(
				store,
				() => {
					let candidate: string;
					do candidate = crypto.randomUUID();
					while (keys.has(candidate));
					return candidate;
				},
				(candidate) => !names.has(candidate),
				details,
			);
			if (!key) throw new CommandError(`Another API key with name "${name}" already exists`);
			ctx.print(block("OK", `Generated API key: "${key}"`));
			if (ctx.interactive) {
				ctx.print(
					block(
						"WARNING",
						"Save the key in a secure location. You will not be able to get it afterwards.",
					),
				);
			}
			const assigned = roles(details);
			if (assigned.length) {
				const domainId = domain === null ? null : await managedDomainId(ctx.db, domain);
				ctx.table(
					["Role name", "Role metadata"],
					assigned.map(({ name, metadata }) => [
						name,
						name === "DOMAIN_SPECIFIC" ? `'domain_id' => ${domainId}\n${metadata}` : metadata,
					]),
					{ title: "Roles" },
				);
			}
		},
	},
	"api-key:initial": {
		async run(ctx) {
			const key = ctx.args[0];
			if (key === undefined) throw new CommandError('Not enough arguments (missing: "api-key").');
			validateCredentials(key);
			const { names, keys } = environmentKeys(ctx);
			let name: string;
			do {
				name = `Initial API key ${crypto.randomUUID().slice(0, 8)}`;
			} while (names.has(name));
			const store = managedApiKeys(ctx.db);
			if ((keys.has(key) || !(await store.initialize(key, name))) && ctx.flag("verbose")) {
				ctx.print("Other API keys already exist. Initial API key creation skipped.");
			}
		},
	},
	"api-key:list": {
		async run(ctx) {
			const enabledOnly = ctx.flag("enabled-only");
			const now = Date.now();
			const store = managedApiKeys(ctx.db);
			const keys = await store.list(enabledOnly);
			const timeZone = ctx.env.TIMEZONE || "UTC";
			ctx.table(
				["Name", ...(enabledOnly ? [] : ["Is enabled"]), "Expiration date", "Roles"],
				keys.map((key) => {
					const { expiresAt } = key;
					const assigned = roles(key);
					const expired = expiresAt !== null && expiresAt <= now;
					const style = !key.enabled ? "31" : expired ? "33" : "32";
					return [
						key.name && color(key.name, style, ctx.ansi),
						...(enabledOnly ? [] : [color(key.enabled && !expired ? "+++" : "---", style, ctx.ansi)]),
						expiresAt === null ? "-" : formatCalendarDate(new Date(expiresAt), timeZone),
						assigned.length ? assigned.map(({ friendly }) => friendly).join("\n") : "Admin",
					];
				}),
				{ separators: true },
			);
		},
	},
	"api-key:delete": { run: (ctx) => retireKey(ctx, "delete") },
	"api-key:disable": { run: (ctx) => retireKey(ctx, "disable") },
	"api-key:rename": {
		async run(ctx) {
			const oldName =
				ctx.args[0] ??
				(ctx.interactive ? await askKeyName(ctx, "What API key do you want to rename?") : undefined);
			const name =
				ctx.args[1] ??
				(ctx.interactive ? await askKeyName(ctx, "What is the new name you want to set?") : undefined);
			if (oldName === undefined || name === undefined) {
				const missing = [oldName === undefined && "old-name", name === undefined && "new-name"]
					.filter(Boolean)
					.join(", ");
				throw new CommandError(`Not enough arguments (missing: "${missing}").`);
			}
			const { names } = environmentKeys(ctx);
			const store = managedApiKeys(ctx.db);
			const renamed = await store.rename(oldName, name, names.has(name));
			if (renamed === "conflict")
				throw new CommandError(`An API key with name "${name}" already exists`);
			if (renamed === "missing") throw new CommandError(`API key with name "${oldName}" not found`);
			ctx.print(block("OK", "API key properly renamed"));
		},
	},
} satisfies Record<string, Command>;
