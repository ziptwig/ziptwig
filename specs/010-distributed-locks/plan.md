# Distributed maintenance locks implementation plan

**Goal:** Coordinate overlapping native maintenance commands that share storage.

**Architecture:** A native Bun lease runner owns a short-lived Redis connection from 008, acquires a namespaced operation key, and passes a cooperative lease to the protected work. GeoLite refresh owns its lease below the CLI layer so a non-CLI caller uses the same lock.

**Tech stack:** Strict TypeScript, Bun, existing ioredis connection factory, Redis or Valkey, Bun tests.

**Spec:** [Distributed maintenance locks](spec.md)

## Global constraints

Do not add transport or topology logic, a dependency, database schema, Worker binding, or HTTP change. Maintain database transaction guards and atomic file replacement. A Redis failure is not an invitation to proceed unlocked.

## Design and verification

- `src/infrastructure/bun/maintenance-lock.ts` runs the callback with an optional lease. `SET NX PX` acquires; single-key Lua scripts compare the owner before `PEXPIRE` or `DEL`. Renew a 30-second lease every 2.5 seconds and validate again before replacing the GeoLite file. Report timed-out acquisition, lease loss and release failure without leaking connection details; preserve the command error if both work and cleanup fail.
- `src/adapters/cli/visits/geolocation.ts` skips duplicate `visit:locate` runs after confirmation, and checks lease health before each visit write. `src/infrastructure/bun/visits/geolite.ts` holds a blocking lease through the freshness check, download, validation and rename. Reuse an up-to-date file after waiting; abort a pending fetch if the lease is lost. No startup download is introduced.
- `src/adapters/cli/main.ts` and `server.ts` share one blocking key for explicit `db:create`, `db:migrate` and `migrate:pg` schema work. Implicit SQLite migration on normal connection open still uses the database's native lock, not Redis.
- `test/e2e/cli/visits.test.ts` uses a loopback mirror and two CLI processes to test contention and one download. It also checks coherent state after failure and reacquisition, together with focused tests for expiry, renewal, stale ownership and schema waiting.

## Review focus

- Check a losing `visit:locate` leaves visits and file untouched, while a different namespace can run.
- Check a waiter reuses the result of a successful scoped refresh, and retries when the prior refresh leaves no file.
- Force expiry and successor acquisition while an old holder is still alive; its heartbeat and release must not modify the successor.
- Refuse a configured but inaccessible Redis service rather than making unguarded changes.
- Hold the schema lease externally and verify that an explicit schema command does not create its database until admitted.

## Constitution check

Before and after design: operator scenarios are separately testable; existing HTTP behavior remains unchanged; no new inward dependencies on Redis are introduced; database and file updates keep their existing integrity safeguards. The pinned Shlink 5.2.1 image shows a non-blocking `visit:locate`, a blocking GeoLite refresh and blocking schema commands. ZipTwig uses one schema scope for its shared create/migrate implementation and different Redis keys from Shlink, and bounds waiting instead of blocking indefinitely. Tests use synthetic records and disposable loopback services.
