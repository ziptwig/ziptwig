# Microsoft SQL Server Storage Implementation Plan

> **Execution:** Follow the plan handoff below. Steps use checkbox (`- [ ]`) syntax for tracking. A plan records work; it does not authorize integration.

**Goal:** Use SQL Server 2022 as the primary database of a native ZipTwig installation.

**Architecture:** Route the native server and console through the same URL selector. Keep the TDS pool and migration runner in Bun infrastructure and compile Drizzle SQL fragments to bound parameters. Use SQL Server row locks and set-based triggers for visits, and transaction-owned application locks for catalog writes and schema changes.

**Tech Stack:** Strict TypeScript, Bun, Drizzle SQL, mssql with Tedious, SQL Server 2022.

**Spec:** [Feature 016](spec.md)

## Global Constraints

The existing Workers bundle has no TDS dependency. Hosted functions still require PostgreSQL. All integration data is synthetic and disposable.

## Review Focus

- Reject invalid URL options without exposing secrets or selecting SQLite.
- Reapplying the embedded migration preserves keys and visitor history.
- A case-insensitive database must not alias case-distinct slugs.
- Race losers must not insert linked visits or increment totals.
- An ownership conflict must roll back newly inserted keys.

---

## Constitution check and implementation order

Before design: both stories and failures map to FR-001 or FR-002; the upstream HTTP contract stays unchanged. After design: database-specific decisions remain below the application boundary. Drizzle's stable drivers do not provide a SQL Server migrator; reuse the embedded journal and run its SQL in a locked native transaction. Require a backup before upgrade and restore into a separate database on rollback.

1. [x] Exercise invalid configuration and migration through the CLI; implement selection, pooling and the embedded schema in `src/infrastructure/bun` and `migrations/sqlserver`.
2. [x] Add dialect-specific expressions to `src/infrastructure/database` and managed key and import writes to the Bun adapter. Run the opt-in SQL Server integration scenario and affected SQLite tests.
3. [x] Check native migration and reporting outside the checkout and document deployment and recovery.
