import { expect, it } from "bun:test";
import { redisPublisher } from "../../../src/infrastructure/bun/redis";

it("does not configure Redis without both opt-in and an endpoint", () => {
	expect(redisPublisher({ REDIS_SERVERS: "tcp://127.0.0.1:6379" })).toBeUndefined();
	expect(redisPublisher({ REDIS_PUB_SUB_ENABLED: "true" })).toBeUndefined();
});

it("rejects Redis topologies not supported by Bun instead of publishing to the wrong server", () => {
	const env = { REDIS_PUB_SUB_ENABLED: "true", REDIS_SERVERS: "tcp://one:6379" };
	expect(() => redisPublisher({ ...env, REDIS_SENTINEL_SERVICE: "primary" })).toThrow("Sentinel");
	expect(() => redisPublisher({ ...env, REDIS_SERVERS: `${env.REDIS_SERVERS},tcp://two:6379` })).toThrow(
		"Cluster",
	);
});

const port = Bun.env.ZIPTWIG_TEST_REDIS_PORT;

it.skipIf(!port)("publishes the canonical Shlink channel and JSON bytes unchanged", async () => {
	const topic = "https://shlink.io/new-visit/sale";
	const data = '{ "title": "Café" }';
	const subscriber = new Bun.RedisClient(`redis://127.0.0.1:${port}`, { autoReconnect: false });
	const received = Promise.withResolvers<{ message: string; channel: string }>();
	try {
		await subscriber.subscribe(topic, (message, channel) => received.resolve({ message, channel }));
		const publish = redisPublisher({
			REDIS_PUB_SUB_ENABLED: "true",
			REDIS_SERVERS: ` tcp://127.0.0.1:${port} `,
			CACHE_NAMESPACE: "not-a-channel-prefix",
		});
		if (!publish) throw new Error("Redis publisher should be configured");
		AbortSignal.timeout(1500).addEventListener("abort", () =>
			received.reject(new Error("No Redis message received")),
		);
		await Promise.all([
			publish(topic, data),
			expect(received.promise).resolves.toEqual({ message: data, channel: topic }),
		]);
	} finally {
		subscriber.close();
	}
});
