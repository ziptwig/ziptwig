# Implementation plan: Manage a ZipTwig installation from the terminal

## Context

The Bun executable already owns SQLite and PostgreSQL setup. Keep the Worker independent of Bun.

## Goals and scope

Match the pinned CLI without running PHP or a second HTTP service. Preserve HTTP contracts and existing environment credentials.

## Decisions

Dispatch console commands before listening. Reuse existing operations in process. Keep local maintenance and credentials behind adapters. Group tests by their strongest real dependency. Run external integration and end-to-end comparisons explicitly; share only fixtures and validators through test support.

Group policies and use cases by feature inside `domain` and `application`. Keep HTTP and CLI entry points under `adapters`, SQL and host services under `infrastructure`, and environment bindings under `runtime`. Preserve the test levels. Within each level, group tests by the feature or adapter they exercise. Move contract evidence and fixture paths with their tests.

Use Commander for option parsing, cli-table3 for terminal layout and the CSV libraries for streamed imports and escaped exports. Keep Symfony-specific aliases and the pinned command descriptions at the console boundary. Use Drizzle migration history with legacy adoption, not a provider CLI. Health reports the package version and a separate Shlink version. Compare each product’s identity before comparing shared response fields.

Use the project homepage, `https://ziptwig.org`, for health links and as the origin of each problem type. Keep the error paths stable. Verify the absolute URLs independently in the HTTP tests and check the corresponding pages in the documentation build.

## Risks and trade-offs

Incorrect command parsing can cause unintended writes. Reject unknown input and test changes with disposable databases. Compare command behavior with the pinned release before claiming equivalence.

## Verification and constitution check

Compare console behavior with the pinned Shlink server. Use disposable storage to check migration replay and cross-process visibility. Keep CLI parsing and database access outside the domain. Preserve the [HTTP contract](../002-shlink-api/spec.md).
