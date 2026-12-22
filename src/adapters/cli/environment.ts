import type { Context } from "./console/context";
import { block } from "./console/terminal";

// Shlink 5.2.1 EnvVars. Never expose unrelated host environment variables.
const names = [
	"APP_ENV",
	"DELETE_SHORT_URL_THRESHOLD",
	"DB_DRIVER",
	"DB_NAME",
	"DB_USER",
	"DB_PASSWORD",
	"DB_HOST",
	"DB_UNIX_SOCKET",
	"DB_PORT",
	"DB_USE_ENCRYPTION",
	"GEOLITE_LICENSE_KEY",
	"GEOLOCATION_STRATEGIES",
	"CACHE_NAMESPACE",
	"REDIS_SERVERS",
	"REDIS_SENTINEL_SERVICE",
	"REDIS_SERVERS_USER",
	"REDIS_SERVERS_PASSWORD",
	"REDIS_PUB_SUB_ENABLED",
	"MERCURE_ENABLED",
	"MERCURE_PUBLIC_HUB_URL",
	"MERCURE_INTERNAL_HUB_URL",
	"MERCURE_JWT_SECRET",
	"MERCURE_VERSION",
	"RABBITMQ_ENABLED",
	"RABBITMQ_HOST",
	"RABBITMQ_PORT",
	"RABBITMQ_USER",
	"RABBITMQ_PASSWORD",
	"RABBITMQ_VHOST",
	"RABBITMQ_USE_SSL",
	"MATOMO_ENABLED",
	"MATOMO_BASE_URL",
	"MATOMO_SITE_ID",
	"MATOMO_API_TOKEN",
	"MATOMO_VISIT_TYPE_DIMENSION_ID",
	"MATOMO_IS_ORPHAN_DIMENSION_ID",
	"MATOMO_VISIT_DOMAIN_DIMENSION_ID",
	"DEFAULT_INVALID_SHORT_URL_REDIRECT",
	"DEFAULT_REGULAR_404_REDIRECT",
	"DEFAULT_BASE_URL_REDIRECT",
	"REDIRECT_STATUS_CODE",
	"REDIRECT_CACHE_LIFETIME",
	"REDIRECT_CACHE_VISIBILITY",
	"BASE_PATH",
	"SHORT_URL_TRAILING_SLASH",
	"SHORT_URL_MODE",
	"ANONYMIZE_REMOTE_ADDR",
	"TRACK_ORPHAN_VISITS",
	"DISABLE_TRACK_PARAM",
	"DISABLE_TRACKING",
	"DISABLE_IP_TRACKING",
	"DISABLE_REFERRER_TRACKING",
	"DISABLE_UA_TRACKING",
	"DISABLE_TRACKING_FROM",
	"DEFAULT_SHORT_CODES_LENGTH",
	"IS_HTTPS_ENABLED",
	"DEFAULT_DOMAIN",
	"AUTO_RESOLVE_TITLES",
	"REDIRECT_EXTRA_PATH_MODE",
	"MULTI_SEGMENT_SLUGS_ENABLED",
	"ROBOTS_ALLOW_ALL_SHORT_URLS",
	"ROBOTS_USER_AGENTS",
	"TIMEZONE",
	"MEMORY_LIMIT",
	"INITIAL_API_KEY",
	"SKIP_INITIAL_GEOLITE_DOWNLOAD",
	"REAL_TIME_UPDATES_TOPICS",
	"CORS_ALLOW_ORIGIN",
	"CORS_ALLOW_CREDENTIALS",
	"CORS_MAX_AGE",
	"TRUSTED_PROXIES",
	"LOGS_FORMAT",
];
const defaults: Record<string, string | undefined> = {
	APP_ENV: "prod",
	MEMORY_LIMIT: "512M",
	TIMEZONE: "UTC",
	DEFAULT_SHORT_CODES_LENGTH: "5",
	SHORT_URL_MODE: "strict",
	IS_HTTPS_ENABLED: "true",
	AUTO_RESOLVE_TITLES: "true",
	MULTI_SEGMENT_SLUGS_ENABLED: "false",
	SHORT_URL_TRAILING_SLASH: "false",
	CACHE_NAMESPACE: "Shlink",
	REDIRECT_EXTRA_PATH_MODE: "default",
	REDIS_PUB_SUB_ENABLED: "false",
	MATOMO_ENABLED: "false",
	ROBOTS_ALLOW_ALL_SHORT_URLS: "false",
	DB_NAME: "shlink",
	DB_DRIVER: "sqlite",
	DB_USE_ENCRYPTION: "false",
	MERCURE_VERSION: "legacy",
	RABBITMQ_ENABLED: "false",
	RABBITMQ_USE_SSL: "false",
	RABBITMQ_PORT: "5672",
	RABBITMQ_VHOST: "/",
	REDIRECT_STATUS_CODE: "302",
	REDIRECT_CACHE_LIFETIME: "30",
	ANONYMIZE_REMOTE_ADDR: "true",
	TRACK_ORPHAN_VISITS: "true",
	DISABLE_TRACKING: "false",
	DISABLE_IP_TRACKING: "false",
	DISABLE_REFERRER_TRACKING: "false",
	DISABLE_UA_TRACKING: "false",
	CORS_ALLOW_ORIGIN: "*",
	CORS_ALLOW_CREDENTIALS: "false",
	CORS_MAX_AGE: "3600",
	LOGS_FORMAT: "console",
};

function parseValue(value: string | undefined) {
	if (value === undefined) return;
	const text = value.trim();
	switch (text.toLowerCase()) {
		case "true":
		case "(true)":
			return "true";
		case "false":
		case "(false)":
			return "false";
		case "empty":
		case "(empty)":
			return "";
		case "null":
		case "(null)":
			return;
	}
	return /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(text)
		? String(Math.trunc(Number(text)))
		: text;
}

export async function load(name: string): Promise<string | undefined> {
	const direct = parseValue(Bun.env[name]);
	if (direct !== undefined) return direct;
	const file = Bun.env[`${name}_FILE`];
	if (file && (await Bun.file(file).exists())) {
		const value = await Bun.file(file).text();
		const parsed = value && value !== "0" ? parseValue(value) : undefined;
		if (parsed !== undefined) return parsed;
	}
	switch (name) {
		case "DB_HOST":
			return load("DB_UNIX_SOCKET");
		case "DB_PORT": {
			const driver = await load("DB_DRIVER");
			return driver === "postgres" ? "5432" : driver === "mssql" ? "1433" : "3306";
		}
		case "MERCURE_ENABLED":
			return String((await load("MERCURE_PUBLIC_HUB_URL")) !== undefined);
		case "MERCURE_INTERNAL_HUB_URL":
			return load("MERCURE_PUBLIC_HUB_URL");
		default:
			return defaults[name];
	}
}

export async function readVariable(
	name: string | undefined,
	io: Pick<Context, "ask" | "print">,
	interactive: boolean,
) {
	if (name !== undefined && !names.includes(name)) {
		if (!interactive) {
			// The reference fails before Symfony catches the invalid enum value.
			// Preserve its exit status without exposing a PHP stack or file paths.
			io.print(`"${name}" is not a valid Shlink environment variable`);
			return 255;
		}
		throw new Error(`${name} is not a valid Shlink environment variable`);
	}
	let invalid: string | undefined;
	while (name === undefined) {
		let choice: string;
		try {
			choice = await io.ask("Select the env var to read", "", { choices: names });
		} catch (error) {
			if (invalid && error instanceof Error && error.message === "Aborted.") throw new Error(invalid);
			throw error;
		}
		io.print("");
		const selected = /^(?:0|[1-9]\d*)$/.test(choice) ? names[Number(choice)] : choice;
		if (names.includes(selected)) name = selected;
		else {
			invalid = `Value "${choice}" is invalid`;
			io.print(block("ERROR", invalid));
		}
	}
	io.print((await load(name)) ?? "");
	return 0;
}
