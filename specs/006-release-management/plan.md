# Implementation plan: Check contributions and publish stable releases

## Context

The project builds a single executable per platform. Version information comes from `package.json`. The merge gate requires automated checks but does not depend on a second maintainer’s approval.

## Goals and scope

Keep installation and the first redirect in the README, operating instructions in VitePress and development procedures in the contributor guide. Require conventional contributions and tested binaries. Do not deploy to user infrastructure, change package visibility or give bots a bypass on `main`.

## Decisions

- Use a type prefix and kebab-case branch description, Conventional Commits and PR titles, and squash merges. A stable check name protects the branch even when the build matrix changes. Treat event fields as data.
- Dispatch the first checks after the repository goes public and `main` is protected, starting at 00:00 UTC on 1 January 2027. Keep the weekly upstream check and select alternate Mondays from 4 January 2027. Manual dispatch skips the cadence but not the launch date. Require explicit opt-in. Pushes never publish releases.
- Serialize publication. Use pinned git-cliff to select the next version and group changes. `feat` increments minor; `fix`, `perf` and `revert` increment patch; breaking changes take precedence. Start at `v1.0.0`. Skip publication when there are no releasable commits.
- Stamp the version in the build workspace before testing. Attach the complete `CHANGELOG.md` to the release and use the new section for GitHub release notes. The repository keeps its source build version; no generated commit, approval token or second workflow is needed.
- Publish only from the current protected `main` revision of public `ziptwig/ziptwig`. Use read-only, SHA-pinned build jobs. The publisher consumes this run’s files without checking out or executing the application. Use the built-in token for GitHub and GHCR. Verify the versioned index digest before publishing the draft, then update `latest`.
- For `v1.0.0` only, compare both public tags with the tested index before and after cleanup. Check the original GHCR version by ID and digest and require exactly one tag, `bootstrap`. Delete by version ID with the publisher’s `GITHUB_TOKEN`. A failed check stops cleanup without repeating publication.

## Risks and trade-offs

The squash title determines release impact; use `!` there for breaking changes. GitHub Releases and GHCR do not share a transaction. Stage files as a draft and do not overwrite a published version. Check the draft and registry before recovery.

## Verification and constitution check

Exercise release timing, version selection and notes against disposable histories. Test invalid PR edits and untrusted text, then lint the workflow and check the merge gate. Use the [tested distribution artifacts](../005-server-and-cli/spec.md). No runtime, schema or hosted deployment changes are needed.
