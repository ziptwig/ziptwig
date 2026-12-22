# Implementation plan: Check contributions and publish stable releases

## Context

The project builds a single executable per platform. Version information comes from `package.json`. The private repository has one maintainer, so a second human approval cannot be a prerequisite for every merge.

## Goals and scope

Keep installation and the first redirect in the README, operating instructions in VitePress and development procedures in the contributor guide. Require conventional contributions and tested binaries. Do not deploy to user infrastructure, change package visibility, give bots a bypass on `main` or provision a long-lived token.

## Decisions

- Use a type prefix and kebab-case branch description, Conventional Commits and PR titles, and squash merges. A stable check name protects the branch even when the build matrix changes. Treat event fields as data.
- Keep the weekly upstream drift check. Select alternate Mondays at 04:17 UTC for stable releases, starting 4 January 2027. Count weeks from a fixed date to handle years with 53 ISO weeks. A manual dispatch on protected `main` uses the same stable release path without waiting for the next window. Pushes never publish.
- Serialize publication. Use pinned git-cliff to select the next version and group changes. `feat` increments minor; `fix`, `perf` and `revert` increment patch; breaking changes take precedence. Start at `v0.1.0`. Skip publication when there are no releasable commits.
- Stamp the version in the build workspace before testing. Attach the complete `CHANGELOG.md` to the release and use the new section for GitHub release notes. The repository keeps its source build version; no generated commit, approval token or second workflow is needed.
- Publish only from the current `main` revision with the built-in token. Use read-only, SHA-pinned build jobs. The publisher consumes this run’s files without checking out or executing the application. Publish the draft as the latest GitHub Release, then point the GHCR `latest` tag at the versioned image.

## Risks and trade-offs

The squash title determines release impact; use `!` there for breaking changes. GitHub Releases and GHCR do not share a transaction. Stage files as a draft and do not overwrite a published version. Retrying a failed publication requires checking the draft and image state first. A private repository needs a plan supporting rulesets for server-side enforcement.

## Verification and constitution check

Exercise release timing, version selection and notes against disposable histories. Test invalid PR edits and untrusted text, then lint the workflow and check the merge gate. Use the [tested distribution artifacts](../005-server-and-cli/spec.md). No runtime, schema or hosted deployment changes are needed.
