export function redisPublisher(
	env: Record<string, string | undefined>,
): ((topic: string, data: string) => Promise<void>) | undefined {
	const enabled = env.REDIS_PUB_SUB_ENABLED?.trim().toLowerCase();
	const server = env.REDIS_SERVERS?.trim();
	if (!server || (enabled !== "true" && enabled !== "(true)" && enabled !== "1")) return;
	if (env.REDIS_SENTINEL_SERVICE?.trim()) {
		throw new Error("Redis Pub/Sub with Bun does not support Redis Sentinel");
	}
	if (server.includes(",")) {
		throw new Error(
			"Redis Pub/Sub with Bun does not support Redis Cluster; provide one REDIS_SERVERS endpoint",
		);
	}

	const endpoint = server
		.replace(/^tcp:\/\//i, "redis://")
		.replace(/^tls:\/\//i, "rediss://")
		.replace(/^unix:\/\//i, "redis+unix://");
	const url = URL.parse(endpoint);
	if (
		!url ||
		!(url.protocol === "redis+unix:"
			? url.pathname.length > 1
			: (url.protocol === "redis:" || url.protocol === "rediss:") && url.hostname)
	) {
		throw new Error("REDIS_SERVERS must contain a Redis server URI");
	}
	const database = url.searchParams.get("database");
	if (database !== null && url.protocol !== "redis+unix:") {
		if (!/^\d+$/.test(database)) throw new Error("Redis database index must be a non-negative integer");
		url.pathname = `/${database}`;
		url.searchParams.delete("database");
	}

	const client = new Bun.RedisClient(url.href);
	return async (topic, data) => {
		await client.publish(topic, data);
	};
}
