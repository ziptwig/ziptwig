import { constants } from "node:fs";
import { link, open, rename, rm, writeFile } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { z } from "zod";
import { validateCredentials } from "../../domain/shared/configuration";
import { defaults, deployment } from "../../runtime/settings";

export const options = new Set([
	...Object.keys(defaults),
	"SQLITE_PATH",
	"DATABASE_URL",
	"API_KEY",
	"HOST",
	"PORT",
	"GEOLITE_DB_PATH",
	"GEOLITE_LICENSE_KEY",
	"MERCURE_JWT_SECRET",
	"DISABLE_TRACKING_FROM",
]);
const schema = z.record(
	z.string().refine((key) => options.has(key)),
	z.string().regex(/^[^\r\n\0]*$/),
);

export function validateConfig(input: unknown) {
	const settings = schema.parse(input);
	deployment(settings);
	validateCredentials(settings.API_KEY);
	const origin = URL.parse(settings.DEFAULT_ORIGIN);
	if (!origin || !["http:", "https:"].includes(origin.protocol) || origin.href !== `${origin.origin}/`)
		throw new Error("Invalid public origin.");
	if (Boolean(settings.SQLITE_PATH) === Boolean(settings.DATABASE_URL))
		throw new Error("Select one database.");
	if (settings.SQLITE_PATH && !isAbsolute(settings.SQLITE_PATH))
		throw new Error("Absolute SQLite path required.");
	if (
		settings.DATABASE_URL &&
		!["postgres:", "postgresql:"].includes(URL.parse(settings.DATABASE_URL)?.protocol ?? "")
	)
		throw new Error("Invalid PostgreSQL URL.");
	if (settings.PORT && (!/^\d+$/.test(settings.PORT) || Number(settings.PORT) > 65535))
		throw new Error("Invalid port.");
	for (const [name, value] of Object.entries(defaults)) {
		if (
			(value === "true" || value === "false") &&
			settings[name] !== undefined &&
			!["true", "false"].includes(settings[name])
		)
			throw new Error("Expected true or false.");
	}
	return settings;
}

export async function readConfig(path: string) {
	const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
	try {
		const info = await file.stat();
		if (!info.isFile() || (info.mode & 0o077) !== 0 || info.size > 65536)
			throw new Error("Expected a private configuration file.");
		return validateConfig(JSON.parse(await file.readFile("utf8")));
	} finally {
		await file.close();
	}
}

export async function saveConfig(path: string, settings: Record<string, string>, replace: boolean) {
	const temp = `${path}.${crypto.randomUUID()}`;
	const data = `${JSON.stringify(settings, null, 2)}\n`;
	if (Buffer.byteLength(data) > 65536) throw new Error("Configuration is too large.");
	try {
		await writeFile(temp, data, { flag: "wx", mode: 0o600 });
		if (replace) await rename(temp, path);
		else await link(temp, path);
	} finally {
		await rm(temp, { force: true });
	}
}
