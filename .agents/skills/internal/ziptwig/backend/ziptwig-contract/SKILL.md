---
name: ziptwig-contract
description: Use for ZipTwig HTTP behavior, compatibility claims, upstream updates and regressions, including redirect, authentication and visit semantics.
---

Treat the pinned server as an independent oracle. A passing example for every operation proves coverage of those examples, not equivalence for all inputs.

1. Find the operation in `contract/open-api-spec.json`, its callers and the current [API requirement](../../../../../../specs/002-shlink-api/spec.md). Follow [Plan a feature](../../../../../../CONTRIBUTING.md#plan-a-feature). Write or amend the Spec Kit scenario, plan and tasks under `specs/<number>-<feature>/`. Identify any superseded requirement by feature number and requirement ID. Define success and failure before implementation.
2. Add the smallest test of a client-visible difference. Cover the nearest valid counterexample. For ambiguous behavior compare with the pinned Docker release using synthetic data. Never use a real API key. Run `bun test test/<area>.test.ts -t '<scenario>'` and check for the expected failure, not a setup error.
3. Implement through an inward-facing use case in strict TypeScript (`.ts`), including scripts and tests. Prefer inference; validate wire data instead of asserting its type. Keep policy independent of controllers and SQL. For a database race, test competing requests and persisted results, not just return codes. Keep the guard and counter mutation in one database transaction.
4. Rerun the failing test, refactor, then run affected callers, `bun run check` and the [runtime matrix](../ziptwig-runtime/SKILL.md) as applicable. Preserve comparison of status, media type, Location, payloads and error fields. Validate volatile fields before normalizing them.
5. Run `bun run spec:check`. Mark tasks in the feature's `tasks.md` complete only for verified results. Describe evidence, differences and untested environments in the PR. A pure rename needs static checks, not a fabricated failing behavioral test.
