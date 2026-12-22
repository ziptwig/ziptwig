# Feature: Shared query cache

## User scenarios and testing

### US1 — Share repeatable public reads

As an operator of a persistent Bun server, I want replicas to reuse the expensive public crawlable-code query on repeated requests to `robots.txt` without making Redis the source of truth.

1. Given two servers using the same database, cache and namespace, when one reads `robots.txt` and the other repeats that read, both return the same document and the second can reuse the cached code pages.
2. Given a warm cache, when a link is created, deleted or its crawlable status changes, a subsequent request reflects the committed change even if another replica or the native CLI made it. Unrelated link edits and visits do not invalidate the cache.
3. Given deployments using the same cache, when they use different namespaces or independent databases, neither uses the other's results. A restored database can reuse an entry only for the same catalog state.

### US2 — Keep serving through cache failures

As an operator, I want requests to continue reading directly from the database when Redis is disabled, unreachable, slow or returns unreadable data.

1. Given a cache outage during a link change, the change persists and the public document is current both during the outage and after recovery.
2. Given a warm cache, edits to redirect destinations, rules, visit limits or authentication are still evaluated by the existing authoritative paths. No private link data is copied into Redis.

## Requirements

- **FR-001:** Redis/Valkey caching is opt-in and shares the existing native connection settings. Scope entries by operator namespace, cache format and an authoritative catalog revision. Every entry expires within 60 seconds.
- **FR-002:** Cache only the public `robots.txt` crawlable-code pages. Never cache redirects, authorization, visitor data, link destinations or authenticated responses. Preserve pagination, rendering and `ROBOTS_ALLOW_ALL_SHORT_URLS` behavior.
- **FR-003:** A database transaction that changes the public catalog creates a new, non-sequential revision. Fill entries only with data read in the same snapshot as the stored revision. Cache failures must not block database writes or cause stale data to become current again.
- **FR-004:** Bound cache operation wait time independently of Redis topology and fall back to SQL on failure. Preserve Worker/D1 behavior without a Redis client or additional read queries.

This extends the operational scope of 007-live-integrations FR-003 without changing event delivery. It preserves 002-shlink-api FR-002, FR-004, FR-006 and FR-007; no HTTP requirement is superseded.

## Success criteria

Two independent native HTTP processes obtain warm hits from the same disposable Redis server. Tests show expiry, namespace and database isolation, correctness after a warm-cache mutation and an outage, and an unchanged redirect and authorization path. Existing installations can apply the additive migration without losing data.
