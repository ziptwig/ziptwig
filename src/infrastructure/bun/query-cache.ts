import type { QueryCache } from "../database/query-cache";
import { redisConnection } from "./redis-connection";

const ttlSeconds = 60;
const waitMs = 100;
const retryDelayMs = 1000;
const maxEntryChars = 512 * 1024;

export function redisQueryCache(env: Record<string, string | undefined>): QueryCache | undefined {
	const enabled = env.REDIS_CACHE_ENABLED?.trim().toLowerCase();
	if (enabled !== "true" && enabled !== "(true)" && enabled !== "1") return;
	const namespace = env.CACHE_NAMESPACE?.trim() || "Shlink";
	if (!/^[\w.-]{1,64}$/.test(namespace)) {
		throw new Error("CACHE_NAMESPACE must be 1–64 letters, digits, underscores, dots or hyphens");
	}
	const client = redisConnection(env);
	if (!client) throw new Error("REDIS_CACHE_ENABLED requires REDIS_SERVERS");
	const prefix = `ziptwig:query:v1:${namespace}:`;
	let connecting: Promise<void> | undefined;
	let retryAt = 0;
	const attempt = async <T>(operation: () => Promise<T>): Promise<T | undefined> => {
		const { promise, reject } = Promise.withResolvers<never>();
		const timer = setTimeout(() => reject(new Error("Redis cache deadline exceeded")), waitMs);
		try {
			return await Promise.race([operation(), promise]);
		} catch {
			// Stop queued driver retries and avoid waiting on the same unhealthy server every request.
			if (performance.now() >= retryAt) {
				retryAt = performance.now() + retryDelayMs;
				client.disconnect();
			}
		} finally {
			clearTimeout(timer);
		}
	};

	return {
		async ready() {
			if (performance.now() < retryAt) return false;
			if (client.status === "wait" || client.status === "end") {
				connecting ??= attempt(() => client.connect()).finally(() => {
					connecting = undefined;
				});
			}
			if (connecting) await connecting;
			return client.status === "ready";
		},
		async get(key) {
			if (client.status !== "ready") return;
			const value = await attempt(() => client.get(prefix + key));
			if (value !== null && value !== undefined && value.length <= maxEntryChars) return value;
		},
		async set(key, value) {
			if (client.status === "ready" && value.length <= maxEntryChars) {
				await attempt(() => client.set(prefix + key, value, "EX", ttlSeconds));
			}
		},
	};
}
