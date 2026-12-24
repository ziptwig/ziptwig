# ZipTwig constitution

## I. Start with an operator or client outcome

For new behavior, write a Spec Kit feature under `specs/` before implementation. Define the user, the outcome, the closest failure, measurable success and what stays unchanged. Resolve material ambiguities before planning. Each story must be independently testable. Editorial changes and mechanical refactors do not require a feature directory.

## II. Preserve the contract

The numbered features in [`specs/`](../../specs/) are the source of truth for accepted requirements. A new spec must identify each requirement it changes by feature number and requirement ID, and explain the effect on existing clients. Compare ambiguous HTTP and CLI behavior with the pinned Shlink server. Record deliberate differences with concrete evidence. Never weaken a comparison to make a check pass.

## III. Keep boundaries enforceable

Use strict TypeScript and Bun for project code and tests. Domain logic and use cases do not depend on host runtimes, HTTP frameworks or database drivers. Inject external effects; keep transactions and provider credentials in adapters. Verify affected behavior across SQLite, PostgreSQL and D1. Protect indexed lookups, ownership and atomic visit limits.

## IV. Prove behavior and protect data

Start each behavior change with a failing scenario and the nearest valid counterexample. Verify the smallest fix and its callers. Use synthetic data, disposable storage and loopback listeners. Never record real credentials, visitor details or private destinations. Identify migration, recovery and privacy risks before integration.

## V. Reuse established solutions

Before writing a general-purpose implementation, check existing project code, platform APIs and well-established, maintained libraries. Use a compatible solution when it meets the requirements. This applies to the server, CLI, storage, website, tests and tooling. Keep ZipTwig-specific rules in the project. If existing solutions fall short, document the concrete gap in the plan and write only the code needed to close it. This keeps maintenance and security fixes with the upstream project.

## Governance

The plan must check these principles before and after design. Name the solutions reused and justify any custom implementations. Explain exceptions with alternatives and risks, and obtain maintainer approval before implementation. Link the spec, plan, tasks and verification evidence in the PR. Only mark tasks complete when verified. Publication and cloud deployment require separate authorization.

Amend this constitution by reviewed PR. Apply SemVer to the rules: major for incompatible changes, minor for new principles and patch for clarifications. Update affected commands and templates together.

**Version**: 1.1.0 | **Ratified**: 2026-12-22 | **Last amended**: 2026-12-25
