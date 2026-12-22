import { redisConnection } from "./redis-connection";

export function redisPublisher(
	env: Record<string, string | undefined>,
): ((topic: string, data: string) => Promise<void>) | undefined {
	const enabled = env.REDIS_PUB_SUB_ENABLED?.trim().toLowerCase();
	if (enabled !== "true" && enabled !== "(true)" && enabled !== "1") return;
	const client = redisConnection(env);
	if (!client) return;

	let connecting: Promise<void> | undefined;
	return async (topic, data) => {
		try {
			// Share the first connection across concurrent events. During a reconnect,
			// the driver rejects publications instead of retaining a backlog.
			if (!connecting && (client.status === "wait" || client.status === "end")) {
				connecting = client.connect().finally(() => {
					connecting = undefined;
				});
			}
			if (connecting) await connecting;
			await client.publish(topic, data);
		} catch {
			throw new Error("Redis publication failed");
		}
	};
}
