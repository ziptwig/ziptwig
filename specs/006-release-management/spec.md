# Feature: Check contributions and publish stable releases

**Status**: Implemented | **Created**: 2026-12-22

## User scenarios and testing

### US1: Predict the impact of a pull request (P1)

As a contributor, I want feedback on my branch, commits and PR title before merging so that a squash merge preserves the intended version change.

1. **An accepted contribution** (FR-001): When a pull request from `fix/redirect-loop` has a `fix: stop redirect loops` title, conventional commits and passing builds, the required checks pass and the squash title preserves the change type.
2. **An invalid edit** (FR-001): When a contributor changes the title to `update`, uses a malformed branch or adds a nonconforming commit, the policy check fails without interpreting the contributor's text as shell commands.

### US2: Publish a verified revision (P2)

As a maintainer, I want scheduled and manual releases to use the same checks, version and changelog without a manual version edit or tag push.

1. **Release cadence** (FR-002): With publication enabled on protected `main`, start checks at 00:00 UTC on 1 January 2027 and every other Monday from 4 January 2027. Manual runs cannot release before launch. Every path requires all checks to pass. Intervening weeks, PRs and ordinary pushes run checks without publishing.
2. **Select a stable version** (FR-002): Start at `v1.0.0`. After that, take the highest applicable increment: major for breaking changes, minor for features and patch for fixes, performance improvements or reverts. The release notes, changelog, packaged executable and image identify the same version.
3. **Skip a release** (FR-002): When only nonbreaking documentation, tooling or test changes have accumulated since a release, checks still run but no new release is published.
4. **Isolate writes** (FR-002): A run outside `ziptwig/ziptwig`, a PR, a tag push, a failed build or a superseded commit cannot publish a release or move the stable image tag.
5. **Remove the launch image** (FR-003): After `v1.0.0` goes live, remove the original `bootstrap` version and verify that both release tags still resolve to the tested index. If the bootstrap has another tag or either release tag points elsewhere, leave the package untouched.

## Functional requirements

- **FR-001: Check contributions before merge.** The repository must validate the source branch, PR title and each new commit. The merge gate must require both policy validation and the application and native checks.
- **FR-002: Automatic releases.** After the initial launch, the release workflow must use verified `main` revisions every two weeks or on manual dispatch. It must calculate semantic versions and a Conventional Changelog without requiring manual version bumps or tag pushes.
- **FR-003: One-time registry cleanup.** Only the first release may delete the bootstrap version. Require a published release, matching public `v1.0.0` and `latest` digests, and the original version ID, digest and sole `bootstrap` tag. Never delete the package or a release image.

## Success criteria

Only a verified, current revision of protected `main` in the public repository can publish. An eligible run produces one stable version across GitHub Releases, the changelog, native archives and GHCR. Verify the Linux AMD64 and ARM64 index digest before the draft goes live. A failed gate, an ineligible event or maintenance-only changes produce no release.
