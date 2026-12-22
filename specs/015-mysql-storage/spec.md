# Feature: Run ZipTwig on MySQL or MariaDB

**Created**: 2026-12-22

## User scenarios and testing

### US1 — Install and recover (P1)

An operator with a dedicated MySQL 8.4 or MariaDB 11.8 database can migrate it with the standalone binary, create a managed key using the CLI and start the server without an environment key. An absent or mismatched database URL must fail the migration, not create SQLite storage. Replaying a migration after restart must preserve links, credentials and visits.

### US2 — Share links and analytics (P1)

Writers using separate connections can reuse a matching link, but cannot take another author's link. Duplicate custom slugs conflict only on the same domain. With one tracked visit left, exactly one concurrent visitor gets the destination. Reports and deletions reflect the same stored visit. Link edits, rules, tags, domains and imports remain available through their existing interfaces.

## Functional requirements

- **FR-001:** Select either engine as primary native storage through DATABASE_URL. Embed a replayable migration in the CLI and document backup and recovery. Serverless deployments still require PostgreSQL; Workers retain D1.
- **FR-002:** Preserve scoped credentials, imports, byte-sensitive slug identity and existing management operations. Keep SQL and credentials in adapters.
- **FR-003:** Preserve indexed redirect lookup and enforce tracked limits, visit history and counters in one transaction.
- **FR-004:** Provide opt-in, repeatable checks on both real engines with isolated synthetic data and loopback listeners.

This extends 002-shlink-api FR-006 and FR-008 and 005-server-and-cli FR-001 without superseding them. It does not change the HTTP contract, migrate a Shlink schema in place, or automatically copy records between backends.

## Success criteria

The same executable passes both database scenarios, including migration replay, restricted access, concurrent writes, persisted visit counts and CLI reads. No operator credentials or external database are required for verification.
