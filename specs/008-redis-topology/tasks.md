# Native Redis topology tasks

- [x] T001 Verify Shlink 5.2.1's Redis environment mapping, client options and publish command against the pinned source and image.
- [x] T002 Write and run the topology acceptance, opt-out and invalid-config regressions in `test/component/infrastructure/redis.test.ts` (FR-001, FR-002).
- [x] T003 Pin ioredis and implement lazy direct, Cluster and Sentinel connection selection in `src/infrastructure/bun/redis-connection.ts`; integrate the factory with the existing publisher in `src/infrastructure/bun/redis.ts` (FR-001 to FR-004).
- [x] T004 Run real standalone, cross-node Cluster and authenticated Sentinel notification tests, including Sentinel promotion, through the native server (SC-001, SC-002).
- [x] T005 Document supported configurations in `docs/deploy/configuration.md` and the real test command in `CONTRIBUTING.md`; run feature prerequisites and focused checks.
