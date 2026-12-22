---
name: ziptwig-contract
description: Use for ZipTwig HTTP behavior, compatibility claims, upstream updates and regressions, including redirect, authentication and visit semantics.
---

Treat the pinned server as an independent oracle. A passing example for every operation proves coverage of those examples, not equivalence for all inputs.

1. Find the operation in `contract/open-api-spec.json`, its existing callers and the current requirement. Use `bun run spec list` and `bun run spec status --change <name>`. Amend the active change or begin one with `bun run spec new change <name>`. Include the proposal, design, observable scenarios and tasks in `openspec/changes/<name>/` before implementation.
2. Add the smallest test of a client-visible difference. Cover the nearest valid counterexample. For ambiguous behavior compare with the pinned Docker release using synthetic data. Never use a real API key. Run `bun test test/<area>.test.ts -t '<scenario>'` and check for the expected failure, not a setup error.
3. Implement through an inward-facing use case in strict TypeScript (`.ts`), including scripts and tests. Prefer inference; validate wire data instead of asserting its type. Keep policy independent of controllers and SQL. For a database race, test competing requests and persisted results, not just return codes. Keep the guard and counter mutation in one database transaction.
4. Rerun the failing test, refactor, then run affected callers, `bun run check` and the [runtime matrix](../ziptwig-runtime/SKILL.md) as applicable. Preserve comparison of status, media type, Location, payloads and error fields. Validate volatile fields before normalizing them.
5. Update OpenSpec tasks only for verified results. Describe evidence, differences and untested environments in the PR. Archive after acceptance, not before. A pure rename needs static checks, not a fabricated failing behavioral test.
