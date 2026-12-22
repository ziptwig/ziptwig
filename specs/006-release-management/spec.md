# Feature: Check contributions and publish stable releases

**Status**: Implemented | **Created**: 2026-12-22

## User scenarios and testing

### US1 — Predict the impact of a pull request (P1)

As a contributor, I want feedback on my branch, commits and PR title before merging so that a squash merge preserves the intended version change.

1. **An accepted contribution** (FR-001): When a pull request from `fix/redirect-loop` has a `fix: stop redirect loops` title, conventional commits and passing builds, the required checks pass and the squash title preserves the change type.
2. **An invalid edit** (FR-001): When a contributor changes the title to `update`, uses a malformed branch or adds a nonconforming commit, the policy check fails without interpreting the contributor's text as shell commands.

### US2 — Publish a verified revision (P2)

As a maintainer, I want scheduled and manual releases to use the same checks, version and changelog without a manual version edit or tag push.

1. **Release cadence** (FR-002): The workflow considers a stable release at 04:17 UTC every other Monday starting 4 January 2027, or when a maintainer starts it manually on protected `main`. Both paths require all checks to pass. Intervening weeks, PRs and ordinary pushes run checks without publishing.
2. **Select a stable version** (FR-002): Start at `v0.1.0`. After that, take the highest applicable increment: major for breaking changes, minor for features and patch for fixes, performance improvements or reverts. The release notes, changelog, packaged executable and image identify the same version.
3. **Skip a release** (FR-002): When only nonbreaking documentation, tooling or test changes have accumulated since a release, checks still run but no new release is published.
4. **Isolate writes** (FR-002): A run outside `ziptwig/ziptwig`, a PR, a tag push, a failed build or a superseded commit cannot publish a release or move the stable image tag.

## Functional requirements

- **FR-001 — Check contributions before merge.** The repository must validate the source branch, PR title and each new commit. The merge gate must require both policy validation and the application and native checks.
- **FR-002 — Automatic releases.** The release workflow must use verified `main` revisions every two weeks or on manual dispatch. It must calculate semantic versions and a Conventional Changelog without requiring manual version bumps or tag pushes.

## Success criteria

Only a verified, current revision of protected `main` can publish. An eligible run produces one stable version across GitHub Releases, the changelog, native archives and GHCR. A failed gate, an ineligible event or maintenance-only changes produce no release.
