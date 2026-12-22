# Contributing to ZipTwig

Read the [Code of Conduct](CODE_OF_CONDUCT.md) and [security policy](SECURITY.md). Search existing issues first. Use one issue per reproducible problem or proposal. For a mismatch, name the Shlink version and operation, show a sanitized request and both responses, and state which runtime and database you used. For a proposal, explain who needs it, what should happen and how clients could be affected. Discuss breaking changes before writing code.

## From scenario to pull request

1. Follow the [setup instructions](README.md). Use Bun with the frozen lockfile. Write application code, tooling and tests in strict TypeScript (`.ts`). JavaScript bundles are build outputs only. Prefer maintained dependencies and explain any new permissions or bundle cost.
2. For a behavior change, follow the [OpenSpec and test-first workflow](.agents/skills/ziptwig-contract/SKILL.md). Write a concrete success case and the closest failure case. Capture the failing assertion before implementing the fix. Resolve disagreements between schema and behavior against the pinned server, then document the decision.
3. Keep the change focused. Domain rules and use cases do not import provider bindings, HTTP frameworks or database drivers. Inject ports for writes. Keep SQL in adapters and read projections, and preserve transaction boundaries across all three backends.
4. Run `bun run format`, `bun run check` and the affected tests. For API or storage changes, follow the [runtime checks](.agents/skills/ziptwig-runtime/SKILL.md). For documentation only, verify the examples and links you changed.
5. Open a PR linking the issue and OpenSpec scenario. Include red and green evidence, a compatibility assessment, and migration and rollback instructions when relevant. State which checks you did not run. Never include a real short URL, API key, personal data or production logs.

Reviewers should check observable behavior, access control, data retention, concurrent writes, backend parity and the cost of the redirect path. Request changes for missing evidence or a weakened assertion. Keep unrelated refactors separate. Contributions are licensed under the [MIT license](LICENSE), except for files with their own attribution and terms.
