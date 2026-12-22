# Feature: Manage a ZipTwig installation from the terminal

**Status**: Implemented | **Created**: 2026-12-22

## User scenarios and testing

### US1 — Operate the same records as HTTP (P1)

As an operator, I want to manage links, keys and imports with the installed server executable so that I do not have to run a second service.

1. **Manage records** (FR-001): When an operator creates a short URL and resolves it in another process, the destination matches and is available through HTTP.
2. **Manage credentials** (FR-001): When an operator generates and then disables a key, HTTP accepts it only while enabled.
3. **Reject invalid commands** (FR-001): When an operator passes an unknown command, the executable reports failure without starting a listener.
4. **Import short URLs** (FR-001): When an operator imports a quoted CSV or a paginated Shlink export with visits, the destination, metadata and associated history can be read from the same installation.
5. **Opt in to a Shlink cutover** (FR-001): When an operator explicitly selects domain redirects, API keys or link ownership during a Shlink import, ZipTwig preserves selected redirects and credential restrictions, rejects conflicting credentials and never assigns ownership to an unrelated link; ordinary imports retain the original prompts and do not read a source database.

### US2 — Upgrade and identify an installation (P2)

As an operator, I want to preserve my data during an upgrade and distinguish my installed ZipTwig version from the supported Shlink version.

1. **Upgrade an installation** (FR-002): When a legacy database is migrated twice, its records survive and each pending migration is applied once.
2. **Single initial migration** (FR-002): When a new database is initialized or a pre-release database completes its upgrade, the migration journal records a single baseline and replay preserves existing links, visits, domain IDs and key ownership.
3. **Read metadata** (FR-003): When a client reads health or a problem response, the site is https://ziptwig.org and health distinguishes the package release from Shlink 5.2.1.
4. **Look up a problem type** (FR-003): When a client follows a ZipTwig problem type URL, the documentation site provides the status, cause and corrective action at that path.

### US3 — Change one adapter in isolation (P2)

As a contributor, I want to run a single test level without loading unrelated services or moving runtime dependencies into business rules.

1. **Run one verification level** (FR-004): When a contributor selects unit, component, integration or end-to-end tests, only the selected level runs with its required dependencies.

## Functional requirements

- **FR-001 — Shlink console compatibility.** The Bun executable must support the Shlink 5.2.1 console commands, arguments, prompts, output and exit statuses using the installation's data.
- **FR-002 — Migration continuity.** Drizzle must apply migrations on SQLite, D1 and PostgreSQL without requiring Wrangler.
- **FR-003 — ZipTwig identity.** HTTP responses must identify ZipTwig independently of the supported Shlink release.
- **FR-004 — Independent layers.** Domain and application code must remain independent of controllers, database drivers and host runtimes. Production code must not import test tooling.

## Success criteria

A change made in one process is visible through HTTP and the next CLI invocation. Replaying a migration preserves ownership and history. An invalid command neither starts a listener nor changes data. Each test level runs independently.
