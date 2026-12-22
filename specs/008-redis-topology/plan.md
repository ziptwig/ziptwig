# Native Redis topologies Implementation Plan

> **Execution:** Follow the proof and implementation sequence in [tasks.md](tasks.md). A plan does not authorize integration.

**Goal:** Publish existing ZipTwig events to standalone Redis, Redis Cluster and Redis Sentinel.

**Architecture:** Keep endpoint parsing and driver creation in `src/infrastructure/bun/redis-connection.ts`. A lazy `redisConnection(env)` returns the driver for the selected topology without enabling Pub/Sub. `redisPublisher(env)` maintains the opt-in check and uses one command client for regular `PUBLISH`.

**Tech Stack:** Strict TypeScript, Bun, Redis, ioredis pinned in `package.json` and `bun.lock`.

**Spec:** [Native Redis topologies](spec.md).

## Constitution check and global constraints

- Extend 007-live-integrations FR-001; preserve storage, event filtering and HTTP contracts. No schema, cache, lock or Worker changes.
- Use Bun with pinned dependencies; keep driver code within the native adapter. Use only disposable, loopback Redis fixtures and synthetic credentials.
- Test opt-out and invalid input locally, and publication against real Redis. Preserve the existing failure isolation and redact raw driver failures.

## Pinned upstream evidence

[Shlink 5.2.1 maps the five Redis settings](https://github.com/shlinkio/shlink/blob/v5.2.1/config/autoload/cache.global.php). Its pinned image contains [shlink-common 9.1.0 RedisFactory](https://github.com/shlinkio/shlink-common/blob/ea369d0210ad42d7bda99c686d2934027f27029c/src/Cache/RedisFactory.php) and Predis 3.8.2. The factory trims comma-separated endpoints, uses standalone for one and Redis Cluster for a list, reads `?database=N`, and uses URI credentials on the configured endpoints. Sentinel passes `REDIS_SERVERS_USER` and `REDIS_SERVERS_PASSWORD` to discovered data nodes, not to the Sentinel endpoints. The pinned Predis factory flattens a one-endpoint list before applying replication options; ZipTwig honors an explicit Sentinel service even with one endpoint. Keep the existing standalone `/N` form as well as `?database=N`.

## Review focus

- Malformed credential escapes, empty seed list entries and nonzero Cluster databases must be rejected before connecting and without echoing input.
- Standalone credentials and database query selection must survive topology support; test real authentication and data isolation.
- Cluster must authenticate to discovered peers and use regular Pub/Sub across nodes; test an independent subscriber.
- Sentinel must authenticate independently to its endpoints and to the primary, then recover after promotion; test with distinct credentials and a ready replica.
- Operator guidance must explain how the cluster addresses are discovered, which credentials apply to which connection, and the delivery limit.

## Implementation sequence

1. Replace prior rejection assertions in `test/component/infrastructure/redis.test.ts` with acceptance and invalid-input regressions; capture the failing baseline with the focused test.
2. Implement the native client factory and switch the publisher to it. Keep the publisher's caller and event contract unchanged.
3. Run a separately enabled integration test using a disposable Redis fixture and the real native HTTP server, and verify feature prerequisites. Document settings and the reproducible local command.
