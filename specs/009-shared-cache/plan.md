# Shared query cache Implementation Plan

> **Execution:** Follow the plan handoff below. Steps use checkbox (`- [ ]`) syntax for tracking. A plan records work; it does not authorize integration.

**Goal:** Reuse public crawlable-code pages across native server replicas without changing the HTTP contract.

**Architecture:** Keep cache transport in the Bun composition root and query invalidation in SQL. Gate every cached page on the current durable revision, and use the database's read transaction when filling it.

**Tech Stack:** Strict TypeScript, Bun, the existing ioredis topology factory, SQLite/D1 and PostgreSQL.

**Spec:** [Shared query cache](spec.md)

## Global Constraints

- No new dependencies, Worker Redis client, or changes to the redirect, visit and authorization lookup paths.
- Only `robots.txt` code pages; entries expire within 60 seconds.
- Verify against synthetic loopback services. The cache is optional and the database is authoritative.

## Research and design

Shlink's [5.2.1 cache configuration](https://github.com/shlinkio/shlink/blob/v5.2.1/config/autoload/cache.global.php) enables a namespaced Redis cache. The pinned image's `shlink-common/src/Doctrine/ConfigurationFactory.php` passes that pool to Doctrine for metadata, query and result caching. ZipTwig uses Drizzle SQL rather than Doctrine and does not have those ORM cache artifacts. The analogous reusable optimization is caching a repeatable query result. The public crawlable-code query is the only expensive public catalog read independent of destinations, authorization and visit state. Domain metadata, reports and other authenticated results are excluded rather than introducing a second, sensitive consumer.

Use a new additive migration with a random `robots-codes` revision in `ziptwig_query_revisions`. Database triggers replace the revision in the same transaction as inserts, updates or deletes that can affect the public list. An independent database starts with a different token; a restored snapshot can reuse only entries from the same restored contents and subsequent writes create a fresh token. On a miss, read the SQL page and its revision as part of one read snapshot, so a writer racing a fill cannot attach a new page to an old revision.

`REDIS_CACHE_ENABLED` enables caching independently of Pub/Sub. Validate `CACHE_NAMESPACE` as a short key-safe label and use it in a versioned prefix. Use the existing connection factory and no more than 100 ms of wait per cache operation; skip commands temporarily on a failure. The generic query cache accepts only explicitly selected queries and validators. Key input includes cursor and revision; the stored projection contains only code strings already present in the public document. Leave HTTP rendering and streaming in the HTTP adapter.

## Constitution check

Before and after design: additive migration and independently testable operator stories; no differences to versioned HTTP behavior; infrastructure owns transport, revision transactions and data validation; existing indexed redirects and atomic visit limits are untouched. Evidence covers real Redis, SQL migration replay and caller behavior with synthetic data. Roll back by disabling the cache; previously public entries expire automatically.

## Review focus

- A miss racing a committed mutation must not publish the page under the wrong revision.
- A mutation while Redis is offline must bypass old entries after it returns.
- A restored or forked snapshot must not reuse entries from later writes.
- Repeated requests crossing the 1,000-row boundary must preserve page ordering and termination.
- Cache errors and malformed entries must not affect API authorization, redirects or database writes.

## Implementation handoff

- `migrations/` and migration wiring: initialize and update revisions transactionally on SQLite/D1 and PostgreSQL.
- `src/infrastructure/database/query-cache.ts` and `redirects.ts`: opt in only `crawlableCodes`, validate pages and fill from a consistent snapshot.
- `src/infrastructure/bun/query-cache.ts`, `server.ts`, runtime options and the robots handler: configure the shared cache and pass it only into the eligible read path.
- `test/e2e/deployment/query-cache.test.ts`: prove multi-process hits, committed changes, failure, revision isolation and bounded retention with disposable Redis.
