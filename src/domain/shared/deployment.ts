const topics = new Map([
	["new-short-url", "NEW_SHORT_URL"],
	["new-orphan-visit", "NEW_ORPHAN_VISIT"],
	["new-visit", "NEW_VISIT"],
	["new-visit/", "NEW_SHORT_URL_VISIT"],
]);

export function enabledTopics(config: string, names: string[]) {
	if (!config) return names;
	const enabled = config.split(",").map((topic) => topic.trim());
	return names.filter((name) => {
		const key = topics.get(name.startsWith("new-visit/") ? "new-visit/" : name);
		return key !== undefined && enabled.includes(key);
	});
}

function webOrigin(value: string) {
	const url = URL.parse(value);
	return url && (url.protocol === "https:" || url.protocol === "http:") && url.origin === value;
}

export function corsOrigin(config: string, origin: string, credentials: boolean) {
	if (config === "*") return credentials ? null : "*";
	if (config === "<origin>") return !credentials && webOrigin(origin) ? origin : null;
	return config.split(",").some((item) => item.trim().toLowerCase() === origin) ? origin : null;
}

export function basePath(path: string) {
	if (path === "" || path === "/") return "";
	if (
		!/^\/?[a-zA-Z0-9._~-]+(?:\/[a-zA-Z0-9._~-]+)*\/?$/.test(path) ||
		path.split("/").some((segment) => segment === "." || segment === "..")
	)
		throw new Error("BASE_PATH must contain unambiguous URL path segments.");
	return `/${path.replace(/^\/|\/$/g, "")}`;
}

export function validateDeployment(settings: Record<string, string>, secret?: string) {
	const check = (name: string, valid: boolean) => {
		if (!valid) throw new Error(`Invalid ${name} configuration.`);
	};
	const seconds = (value: string) =>
		/^(?:0|[1-9]\d*)$/.test(value) && Number.isSafeInteger(Number(value));
	check(
		"REDIRECT_EXTRA_PATH_MODE",
		["default", "append", "ignore"].includes(settings.REDIRECT_EXTRA_PATH_MODE),
	);
	check("REDIRECT_CACHE_VISIBILITY", ["public", "private"].includes(settings.REDIRECT_CACHE_VISIBILITY));
	check(
		"REDIRECT_CACHE_LIFETIME",
		seconds(settings.REDIRECT_CACHE_LIFETIME) && Number(settings.REDIRECT_CACHE_LIFETIME) > 0,
	);
	check("ROBOTS_ALLOW_ALL_SHORT_URLS", ["false", "true"].includes(settings.ROBOTS_ALLOW_ALL_SHORT_URLS));
	check("ROBOTS_USER_AGENTS", !/[\r\n\0]/.test(settings.ROBOTS_USER_AGENTS));
	check("CORS_MAX_AGE", seconds(settings.CORS_MAX_AGE));
	check("CORS_ALLOW_CREDENTIALS", ["false", "true"].includes(settings.CORS_ALLOW_CREDENTIALS));
	const origins = settings.CORS_ALLOW_ORIGIN;
	check(
		"CORS_ALLOW_ORIGIN",
		origins === "*" || origins === "<origin>"
			? settings.CORS_ALLOW_CREDENTIALS !== "true"
			: origins.split(",").every((origin) => webOrigin(origin.trim().toLowerCase())),
	);
	try {
		new Intl.DateTimeFormat("en", { timeZone: settings.TIMEZONE });
	} catch {
		throw new Error("Invalid TIMEZONE configuration.");
	}
	const enabled = settings.REAL_TIME_UPDATES_TOPICS;
	const valid = [...topics.values()];
	check(
		"REAL_TIME_UPDATES_TOPICS",
		!enabled || enabled.split(",").every((key) => valid.includes(key.trim())),
	);
	check("MERCURE_VERSION", ["legacy", "stable"].includes(settings.MERCURE_VERSION));
	if (!settings.MERCURE_PUBLIC_HUB_URL) {
		check("MERCURE_PUBLIC_HUB_URL", !settings.MERCURE_INTERNAL_HUB_URL);
		return;
	}
	check("MERCURE_JWT_SECRET", Boolean(secret && secret.length >= 32));
	for (const name of ["MERCURE_PUBLIC_HUB_URL", "MERCURE_INTERNAL_HUB_URL"]) {
		if (!settings[name]) continue;
		const url = URL.parse(settings[name]);
		check(
			name,
			Boolean(
				url &&
					url.protocol === "https:" &&
					!url.username &&
					!url.password &&
					!/[?#\\\s]/.test(settings[name]),
			),
		);
	}
}
