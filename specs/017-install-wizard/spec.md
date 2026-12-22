# Native installation wizard

Operators can install and reconfigure the standalone binary without putting secrets in shell arguments. Use a separate installer entry point like [Shlink](https://getshlink.org/documentation/command-line-interface/installation-tool/); do not change the pinned console catalog.

- FR-001: Guide an operator through a public origin, database, tracking and optional settings. Initialize the schema and create an administrator credential. Both the HTTP server and CLI must use the resulting configuration when selected explicitly.
- FR-002: Import an earlier installation, edit individual options and initialize a database without a terminal. Support existing SQLite and PostgreSQL deployments.
- FR-003: Validate before saving, require confirmation and a terminal for interactive changes, protect secrets, avoid implicit working-directory configuration, and refuse accidental overwrite.
- FR-004: Prefer leading native flags for non-secret settings. Accept separate or attached values, let flags override the environment and explicit configuration file, and leave command options and literal operands untouched. Never expose secret options or their values in diagnostics.
