# MySQL and MariaDB Implementation Plan

> **Execution:** Follow the plan handoff below. Steps use checkbox (`- [ ]`) syntax for tracking. A plan records work; it does not authorize integration.

**Goal:** Run the native server and CLI against a shared MySQL or MariaDB database.

**Architecture:** Select storage in the native entry points. Compile existing Drizzle SQL fragments with the MySQL dialect and bind them with Bun SQL. Use explicit transaction reads for writes without RETURNING; serialize catalog mutations separately from per-link redirect locks.

**Tech Stack:** Bun 1.5.0, strict TypeScript, Drizzle ORM, InnoDB, Docker.

**Spec:** [015-mysql-storage](spec.md)

## Global Constraints

Keep database APIs out of application and domain code. Do not add a Worker driver or change existing backend selection. Use the existing embedded migration metadata. MySQL DDL commits implicitly: serialize migrations, make each statement replayable and record completion only after success.

## Review Focus

- A wrong URL must not initialize a different backend.
- A replay must not reset data or duplicate triggers.
- A managed name reused after deletion must not reclaim links.
- Concurrent reuse and last-visit checks must hold across connections.
- Deletion and import must preserve counters and historical ownership.

## Constitution check and execution

Before design: both user stories have observable failures and preserve the pinned contract. After design: runtime imports stay in native infrastructure, SQL uses bound values, and disposable Docker databases exercise separate connections without publishing. No exceptions.

- [ ] US1: Exercise migration failure, then wire server.ts and CLI selection, schema and migration journal. Verify replay on both engines.
- [ ] US2: Adapt links, reports, imports and key persistence. Run the focused Docker scenarios against the executable, then check affected local callers and operator instructions.
