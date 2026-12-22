import type { Credential, Principal } from "../domain/identity/access";
import { basePath, validateDeployment } from "../domain/shared/deployment";
import type { Database } from "../infrastructure/database/connection";
import type { QueryCache } from "../infrastructure/database/query-cache";
import type { MatomoTracker } from "../infrastructure/services/matomo";
import type { TitleTransport } from "../infrastructure/services/title";

export const defaults = {
	BASE_PATH: "",
	TIMEZONE: "UTC",
	CORS_ALLOW_ORIGIN: "*",
	CORS_ALLOW_CREDENTIALS: "false",
	CORS_MAX_AGE: "3600",
	REDIRECT_EXTRA_PATH_MODE: "default",
	REDIRECT_CACHE_VISIBILITY: "private",
	REDIRECT_CACHE_LIFETIME: "30",
	ROBOTS_ALLOW_ALL_SHORT_URLS: "false",
	ROBOTS_USER_AGENTS: "*",
	MERCURE_INTERNAL_HUB_URL: "",
	REAL_TIME_UPDATES_TOPICS: "",
	MERCURE_PUBLIC_HUB_URL: "",
	MERCURE_VERSION: "legacy",
	MERCURE_JWT_ISSUER: "Shlink",
	API_KEY_NAME: "",
	AUTO_RESOLVE_TITLES: "false",
	TITLE_ALLOWED_ORIGINS: "",
	DEFAULT_ORIGIN: "",
	MULTI_SEGMENT_SLUGS_ENABLED: "false",
	SHORT_URL_TRAILING_SLASH: "false",
	DEFAULT_SHORT_CODES_LENGTH: "5",
	SHORT_URL_MODE: "strict",
	DELETE_SHORT_URL_THRESHOLD: "15",
	REDIRECT_STATUS_CODE: "302",
	DISABLE_TRACK_PARAM: "",
	TRACK_ORPHAN_VISITS: "true",
	DISABLE_TRACKING: "false",
	DISABLE_REFERRER_TRACKING: "false",
	DISABLE_UA_TRACKING: "false",
	DISABLE_IP_TRACKING: "false",
	ANONYMIZE_REMOTE_ADDR: "true",
	DEFAULT_BASE_URL_REDIRECT: "",
	DEFAULT_REGULAR_404_REDIRECT: "",
	DEFAULT_INVALID_SHORT_URL_REDIRECT: "",
};

function fromEnvironment<K extends string>(
	base: Record<K, string>,
	source: Record<string, string | undefined>,
) {
	const settings = { ...base };
	for (const name in base) settings[name] = source[name] ?? base[name];
	return settings;
}

export function deployment(source: Record<string, string | undefined>) {
	const settings = fromEnvironment(defaults, source);
	settings.BASE_PATH = basePath(settings.BASE_PATH);
	validateDeployment(settings, source.MERCURE_JWT_SECRET);
	return settings;
}

export type Env = typeof defaults & {
	DB: Database;
	API_KEY: string;
	API_KEYS?: string | Credential[];
	findManagedApiKey?: (key: string) => Promise<Principal | null>;
	DISABLE_TRACKING_FROM?: string | string[];
	MERCURE_JWT_SECRET?: string;
	fetchTitle?: TitleTransport;
	brokers?: ((topic: string, data: string) => Promise<void>)[];
	queryCache?: QueryCache;
	trackPage?: MatomoTracker;
};
