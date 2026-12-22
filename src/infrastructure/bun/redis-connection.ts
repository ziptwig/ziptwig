import { Cluster, Redis, type RedisOptions } from "ioredis";

const options = {
	lazyConnect: true,
	connectTimeout: 2000,
	commandTimeout: 2000,
	autoResendUnfulfilledCommands: false,
} satisfies RedisOptions;

function invalidEndpoint() {
	return new Error("Redis endpoints in REDIS_SERVERS must be valid server URIs");
}

function decode(value: string) {
	try {
		return decodeURIComponent(value);
	} catch {
		throw invalidEndpoint();
	}
}

function endpoint(value: string, defaultPort: number) {
	const input = value.trim();
	const uri = input.includes("://") ? input : `redis://${input}`;
	const url = URL.parse(uri);
	if (!url || /\s/.test(input) || url.hash) throw invalidEndpoint();

	const unix = url.protocol === "unix:" || url.protocol === "redis+unix:";
	const secure = url.protocol === "tls:" || url.protocol === "rediss:";
	const port = url.port ? Number(url.port) : defaultPort;
	const valid = unix
		? !url.hostname && url.pathname.length > 1
		: url.hostname && port > 0 && (secure || url.protocol === "tcp:" || url.protocol === "redis:");
	if (!valid) {
		throw invalidEndpoint();
	}
	const database = url.searchParams.get("database") ?? (unix ? "" : url.pathname.slice(1));
	const db = Number(database);
	if (!/^\d*$/.test(database) || !Number.isSafeInteger(db)) {
		throw new Error("Redis database index must be a non-negative integer");
	}

	return {
		host: url.hostname.replace(/^\[|\]$/g, ""),
		port,
		path: unix ? decode(url.pathname) : undefined,
		secure,
		username: decode(url.username) || undefined,
		password: decode(url.password) || undefined,
		db,
	};
}

function connection(env: Record<string, string | undefined>, servers: string) {
	const name = env.REDIS_SENTINEL_SERVICE?.trim();
	const nodes = servers.split(",").map((value) => endpoint(value, name ? 26379 : 6379));
	const [first] = nodes;
	const { host, port, path, secure, username, password, db } = first;
	const tls = secure ? {} : undefined;
	if (!name && nodes.length === 1) {
		return new Redis({
			...options,
			host,
			port,
			path,
			tls,
			username,
			password,
			db,
			enableOfflineQueue: false,
		});
	}

	if (nodes.some((node) => node.path || node.secure !== secure)) {
		throw new Error("Redis topology endpoints must use the same TCP or TLS transport");
	}
	if (name) {
		if (nodes.some((node) => node.username !== username || node.password !== password)) {
			throw new Error("Redis Sentinel endpoints must use the same credentials");
		}
		return new Redis({
			...options,
			name,
			sentinels: nodes.map(({ host, port }) => ({ host, port })),
			sentinelUsername: username,
			sentinelPassword: password,
			sentinelTLS: tls,
			sentinelCommandTimeout: options.commandTimeout,
			sentinelRetryStrategy: () => null,
			username: env.REDIS_SERVERS_USER,
			password: env.REDIS_SERVERS_PASSWORD,
			failoverDetector: true,
			enableOfflineQueue: false,
		});
	}

	if (nodes.some((node) => node.db !== 0)) throw new Error("Redis Cluster requires database zero");
	return new Cluster(
		nodes.map(({ host, port, username, password }) => ({ host, port, username, password })),
		{
			lazyConnect: true,
			enableOfflineQueue: false,
			redisOptions: { ...options, tls, username, password },
		},
	);
}

/** Create a native Redis client. Connect explicitly before sending commands; offline queueing is disabled. */
export function redisConnection(env: Record<string, string | undefined>) {
	const servers = env.REDIS_SERVERS?.trim();
	if (!servers) return;
	const client = connection(env, servers);
	// The driver otherwise prints unhandled errors. Callers handle operation failures at their boundary.
	client.on("error", () => {});
	return client;
}
