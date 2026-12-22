import { defaults } from "../../runtime/settings";

// Parse only a leading native prefix. The Shlink parser owns everything from
// the command (or its first global option) onward, including literal -- values.
const settings: Record<string, string> = {
	...defaults,
	ZIPTWIG_CONFIG: "",
	SQLITE_PATH: "",
	HOST: "",
	PORT: "8787",
	PG_POOL_SIZE: "8",
	DISABLE_TRACKING_FROM: "",
	SKIP_INITIAL_GEOLITE_DOWNLOAD: "false",
	GEOLOCATION_STRATEGIES: "",
	REDIS_PUB_SUB_ENABLED: "false",
	REDIS_SERVERS: "",
	RABBITMQ_ENABLED: "false",
	RABBITMQ_HOST: "",
	RABBITMQ_PORT: "5672",
	RABBITMQ_VHOST: "",
	RABBITMQ_USE_SSL: "false",
	MATOMO_ENABLED: "false",
	MATOMO_LIVE_ENABLED: "false",
	MATOMO_BASE_URL: "",
	MATOMO_SITE_ID: "",
	MATOMO_VISIT_TYPE_DIMENSION_ID: "",
	MATOMO_IS_ORPHAN_DIMENSION_ID: "",
	MATOMO_VISIT_DOMAIN_DIMENSION_ID: "",
	REDIS_SENTINEL_SERVICE: "",
	CACHE_NAMESPACE: "Shlink",
	REDIS_CACHE_ENABLED: "false",
	MSSQL_POOL_SIZE: "8",
	MYSQL_POOL_SIZE: "8",
	GEOLITE_DB_PATH: "",
	GEOLITE_DOWNLOAD_URL: "",
	TRUST_CF_CONNECTING_IP: "false",
};

function invalid(): never {
	console.error("Invalid runtime flag. See --runtime-help. Keep secrets in private configuration.");
	process.exit(1);
}

export function runtimeArgs(argv: string[]) {
	let index = 2;
	while (argv[index]?.startsWith("--")) {
		const option = argv[index];
		if (option === "--runtime-help") {
			console.info(
				"Usage: ziptwig [--flag value ...] [command [options]]\nFlags override environment variables and file settings. Use true or false for switches.",
			);
			for (const key of Object.keys(settings).sort()) {
				const flag = key === "ZIPTWIG_CONFIG" ? "config" : key.toLowerCase().replaceAll("_", "-");
				console.info(`--${flag} <value>  ${key}`);
			}
			process.exit(0);
		}
		const equals = option.indexOf("=");
		const flag = option.slice(2, equals < 0 ? undefined : equals);
		if (!/^[a-z][a-z0-9-]*$/.test(flag)) break;
		const key = flag === "config" ? "ZIPTWIG_CONFIG" : flag.toUpperCase().replaceAll("-", "_");
		if (!Object.hasOwn(settings, key)) {
			if (/(?:password|secret|api-key|token|license-key|database-url)/.test(flag)) invalid();
			break;
		}
		const value = equals < 0 ? argv[++index] : option.slice(equals + 1);
		if (!value || value.startsWith("-") || /[\r\n\0]/.test(value)) invalid();
		if (["true", "false"].includes(settings[key]) && value !== "true" && value !== "false") invalid();
		if (key === "PORT" && (!/^\d+$/.test(value) || Number(value) > 65535)) invalid();
		if (
			key.endsWith("_POOL_SIZE") &&
			(!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < 1)
		)
			invalid();
		if (key.endsWith("_URL") && /:\/\/[^/]*@/.test(value)) invalid();
		if (key === "REDIS_SERVERS" && /[@?#]/.test(value)) invalid();
		Bun.env[key] = value;
		if (key === "SQLITE_PATH") {
			// An explicit local target must not silently open an inherited network DB.
			Bun.env.DATABASE_URL = "";
			delete Bun.env.POSTGRES_PASSWORD_FILE;
		}
		index++;
	}
	return argv.slice(index);
}
