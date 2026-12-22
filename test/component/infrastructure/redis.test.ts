import { expect, it } from "bun:test";
import { redisPublisher } from "../../../src/infrastructure/bun/redis";

const enabled = { REDIS_PUB_SUB_ENABLED: "true" };

it("does not configure Redis Pub/Sub without both opt-in and an endpoint", () => {
	expect(redisPublisher({ REDIS_SERVERS: "not-an-endpoint" })).toBeUndefined();
	expect(redisPublisher({ ...enabled, REDIS_SERVERS: " " })).toBeUndefined();
});

it("accepts a list of Redis Cluster seed endpoints", () => {
	expect(
		redisPublisher({ ...enabled, REDIS_SERVERS: " tcp://localhost:6380, redis://localhost:6381 " }),
	).toBeFunction();
});

it("accepts one Sentinel endpoint for a named primary", () => {
	expect(
		redisPublisher({
			...enabled,
			REDIS_SERVERS: "tcp://localhost:26379",
			REDIS_SENTINEL_SERVICE: "primary",
		}),
	).toBeFunction();
});

it.each([
	[
		"malformed credentials",
		"redis://user:example%not-escaped@localhost:6379",
		undefined,
		"Redis endpoints in REDIS_SERVERS must be valid server URIs",
	],
	[
		"empty seed",
		"tcp://localhost:6380,",
		undefined,
		"Redis endpoints in REDIS_SERVERS must be valid server URIs",
	],
	[
		"nonzero Cluster database",
		"tcp://localhost:6380?database=2,tcp://localhost:6381",
		undefined,
		"Redis Cluster requires database zero",
	],
	[
		"mixed transports",
		"tcp://localhost:6380,tls://localhost:6381",
		undefined,
		"Redis topology endpoints must use the same TCP or TLS transport",
	],
	[
		"different Sentinel credentials",
		"redis://:example@localhost:26379,redis://:different@localhost:26380",
		"primary",
		"Redis Sentinel endpoints must use the same credentials",
	],
])("rejects %s without echoing connection details", (_, endpoints, service, reason) => {
	expect(() =>
		redisPublisher({ ...enabled, REDIS_SERVERS: endpoints, REDIS_SENTINEL_SERVICE: service }),
	).toThrow(new RegExp(`^${reason}$`));
});
