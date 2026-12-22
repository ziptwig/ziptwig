# Distributed maintenance locks

This feature extends 008-redis-topology FR-004 to use the same optional Redis connection for specific native maintenance operations. It does not change the HTTP API, the Worker or the on-disk database format.

## Operator scenarios

- **Locate visits once (P1):** While an operator runs `visit:locate`, a second process using the same namespace skips with `Command "visit:locate" is already in progress. Skipping.` and exit status 2. It neither refreshes GeoLite nor updates visits. Another namespace can locate visits independently.
- **Refresh without a duplicate download (P1):** When `visit:download-db` and the implicit refresh in `visit:locate` overlap, the second process waits, then rechecks the shared file. With a successful first download, both commands can finish and the mirror receives one request.
- **Serialize schema maintenance (P1):** Explicit schema creation and migration wait for the same lease, including the native `migrate:pg` entry point. The database's own migration transaction remains authoritative.
- **Recover after failure (P1):** If a command fails, another can acquire its lease. If the owner dies, the lease expires. A former owner cannot extend or remove a successor's lease. When the configured Redis service cannot confirm ownership, the command fails instead of continuing without a lease.

## Requirements

- **FR-001:** With configured `REDIS_SERVERS`, use the existing standalone, Sentinel or Cluster connection independently of `REDIS_PUB_SUB_ENABLED`. Native lease keys use `CACHE_NAMESPACE` (default `Shlink`) and a ZipTwig-specific prefix. Without Redis, preserve the existing behavior and database-level guards.
- **FR-002:** Make the visit location lease non-blocking after confirmation. Use blocking leases for GeoLite refresh and explicit schema maintenance. Limit contention waits to three minutes; recheck file freshness or schema state once admitted.
- **FR-003:** Acquire atomically with a unique owner and expiry, renew while active, and condition release and renewal on current ownership. Fail with a diagnostic that does not contain Redis credentials or raw transport errors. Stop further protected steps when the lease is lost; do not claim rollback of completed or in-flight changes.
- **FR-004:** Keep leases off the HTTP request path and out of Worker/D1. Redis primary failover, key eviction and administrative deletion can remove a live lease; this is coordination, not a fencing mechanism or a replacement for database transactions.

## Success criteria

Independent native CLI processes sharing disposable Redis demonstrate contention, namespace isolation, one mirror request for concurrent refresh, and recovery after a failed owner. A successor survives both renewal and release attempts by the previous owner. Existing no-Redis GeoLite behavior remains intact.
