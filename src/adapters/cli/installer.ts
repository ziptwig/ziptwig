import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { postgres } from "../../infrastructure/bun/database/postgres";
import { openDatabase } from "../../infrastructure/bun/database/sqlite";
import {
	options,
	readConfig,
	saveConfig,
	validateConfig,
} from "../../infrastructure/bun/installer-config";
import { withMaintenanceLock } from "../../infrastructure/bun/maintenance-lock";
import { refreshGeoLite } from "../../infrastructure/bun/visits/geolite";
import { parse } from "./console/arguments";
import { terminal } from "./console/terminal";
import { runConsole } from "./main";

const usage =
	"Usage: ziptwig installer install | update | set-option | init [--initial-api-key] [--skip-download-geolite]";
const secrets = new Set(["DATABASE_URL", "API_KEY", "GEOLITE_LICENSE_KEY", "MERCURE_JWT_SECRET"]);

async function initialize(settings: NodeJS.ProcessEnv, skipDownload: boolean) {
	await withMaintenanceLock(Bun.env, "db:schema", async () => {
		if (settings.DATABASE_URL) {
			const pg = postgres(settings.DATABASE_URL, 1);
			try {
				await pg.migrate();
			} finally {
				await pg.close();
			}
		} else {
			if (!settings.SQLITE_PATH && !existsSync(".local")) await Bun.write(".local/.gitignore", "*\n");
			openDatabase(settings.SQLITE_PATH || ".local/ziptwig.sqlite").close();
		}
	});
	if (!skipDownload && (settings.GEOLITE_LICENSE_KEY || settings.GEOLITE_DOWNLOAD_URL)) {
		const result = await refreshGeoLite({ ...Bun.env, ...settings }, () =>
			console.info("Downloading GeoLite2..."),
		);
		if (result === "download-failed" || result === "update-failed")
			throw new Error("GeoLite2 unavailable.");
	}
}

export async function installer([action, ...args]: string[], url?: string) {
	if (!action || action === "--help" || action === "help") {
		console.info(usage);
		return 0;
	}
	if (action === "init") {
		if (args.some((arg) => !["--initial-api-key", "--skip-download-geolite"].includes(arg))) {
			console.error(usage);
			return 1;
		}
		await initialize({ ...Bun.env, DATABASE_URL: url }, args.includes("--skip-download-geolite"));
		console.info("Database initialized.");
		return args.includes("--initial-api-key") ? runConsole(["api-key:generate", "-n"], url) : 0;
	}
	if (args.length || !["install", "update", "set-option"].includes(action)) {
		console.error(usage);
		return 1;
	}
	const path = Bun.env.ZIPTWIG_CONFIG;
	if (!path || !process.stdin.isTTY || !process.stdout.isTTY) {
		console.error("Pass --config <private file> before installer and run the wizard in a terminal.");
		return 1;
	}
	const existing = existsSync(path);
	if (existing && action === "install") {
		console.error("Configuration exists. Use update or set-option.");
		return 1;
	}
	const io = terminal(parse(["list"]));
	const settings: Record<string, string> = {};
	if (action === "update") {
		const source = await io.ask("Previous ZipTwig configuration file", existing ? path : "");
		if (existing && source !== path) await readConfig(path);
		Object.assign(settings, await readConfig(source));
	} else if (action === "set-option") {
		Object.assign(settings, await readConfig(path));
		io.print([...options].sort().join(", "));
		const name = await io.ask("Option name");
		if (!options.has(name)) {
			io.error("Unknown option.");
			return 1;
		}
		if (secrets.has(name)) {
			const value = Bun.env[name];
			if (!value) {
				io.error(`Export ${name} before changing this secret.`);
				return 1;
			}
			settings[name] = value;
		} else settings[name] = await io.ask("New value");
		if (name === "DATABASE_URL") delete settings.SQLITE_PATH;
		if (name === "SQLITE_PATH") {
			delete settings.DATABASE_URL;
			settings.SQLITE_PATH = resolve(settings.SQLITE_PATH);
		}
	} else {
		settings.DEFAULT_ORIGIN = await io.ask(
			"Public HTTP(S) origin without a path",
			"http://127.0.0.1:8787",
		);
		const engine = await io.ask(
			"Database: sqlite or postgres (export DATABASE_URL first for postgres)",
			"sqlite",
		);
		if (engine === "sqlite")
			settings.SQLITE_PATH = resolve(await io.ask("SQLite file", "ziptwig.sqlite"));
		else if (engine === "postgres" && Bun.env.DATABASE_URL) settings.DATABASE_URL = Bun.env.DATABASE_URL;
		else {
			io.error("Choose sqlite or export a PostgreSQL DATABASE_URL and choose postgres.");
			return 1;
		}
		settings.DISABLE_TRACKING = await io.ask("Disable visit tracking (true/false)", "false");
		settings.TIMEZONE = await io.ask("Time zone", "UTC");
		settings.API_KEY = crypto.randomUUID();
	}
	if (settings.SQLITE_PATH === resolve(path)) {
		io.error("Use different database and configuration paths.");
		return 1;
	}
	try {
		validateConfig(settings);
	} catch {
		io.error("Invalid configuration. Check the public origin, database and option values.");
		return 1;
	}
	if (
		!(await io.confirm("Initialize this database and save the private configuration? (yes/no)", false))
	) {
		io.error("Cancelled.");
		return 1;
	}
	await initialize(settings, false);
	await saveConfig(path, settings, existing);
	io.print("Saved. Use --config <file> for the server and CLI. Read API_KEY from the private file.");
	return 0;
}
