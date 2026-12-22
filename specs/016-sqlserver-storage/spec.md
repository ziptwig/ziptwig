# Microsoft SQL Server storage

## User scenarios

1. An operator provisions a dedicated SQL Server 2022 database, migrates it from the native executable and generates a key. After restart and migration replay, that key still accesses the original links and reports. An invalid URL or unavailable database must not create a SQLite installation.
2. A client creates two case-distinct slugs on a server with a case-insensitive default collation. Each resolves to its own destination. Only one competing redirect can spend the final visit; its report and the counter agree.
3. An operator imports a catalog with visits, transfers key ownership and edits tags. Rerunning the import neither doubles visits nor grants access to unrelated records. A credential conflict rolls the transfer back.

## Requirements

- **FR-001** Extend 002-shlink-api FR-006 and FR-008 and 003-management-console FR-002 with an optional native SQL Server database and embedded, replayable migrations. Reject unsafe or malformed configuration without printing credentials. Preserve SQLite, PostgreSQL, Worker/D1 and hosted deployment requirements.
- **FR-002** Apply 003-management-console FR-001 and 002-shlink-api FR-013 and FR-015 to the new destination: shared HTTP and CLI data, exact indexed redirects, scoped keys, atomic visit limits, catalog changes, imports and analytics. No HTTP contract or Shlink source format changes.

## Success criteria

A disposable loopback installation passes migration replay, cross-process authentication, conflict and reuse races, visitor-count reconciliation, filtered reporting and rollback checks. No test touches a pre-existing application database.
