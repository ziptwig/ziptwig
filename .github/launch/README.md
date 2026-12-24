# ZipTwig v1.0.0 launch

**1 January 2027, 00:00 UTC** starts the public cutover, not announcements. The [domain purchase](domain.md) can wait. Follow the [Product Hunt and Show HN checklist](promotion.md) only after a public install works.

## Before launch

- [ ] Review the source, Git history, issues, pull requests, Actions logs and artifacts for private data. Check licenses, release notes and build contents. Merge the reviewed changes and confirm **Merge gate** passed on the approved `main` commit.
- [ ] Confirm there’s no `v1.0.0` draft, tag, release or image. Check that the GHCR package is absent or linked to this repository with Actions write access. Publishing uses `GITHUB_TOKEN`; don’t give the workflow an administrator token.
- [ ] With owner approval, set the Actions repository variable `RELEASES_ENABLED=true`. This opts into [recurring releases](../../CONTRIBUTING.md#automatic-releases) as well. Keep the launch operator’s authenticated machine online and awake. Disable the variable to cancel before cutover.

## At midnight UTC

1. The launch operator checks the approved `main` revision and release opt-in, then makes `ziptwig/ziptwig` public. GitHub Free supports branch protection here only after the visibility change. These are separate operations: don’t push during cutover.
2. Immediately protect `main`, including administrators. Require pull requests, up-to-date branches and the **Merge gate** check from GitHub Actions. Block force pushes and deletion. If protection fails, repair it before dispatching. Reverting visibility cannot recall public copies.
3. After verifying protection, dispatch [CI and releases](https://github.com/ziptwig/ziptwig/actions/workflows/ci.yml) once on `main`. If automation stops, check the current visibility, rules and queued runs before resuming at the first incomplete step. Confirm the selected tag is `v1.0.0` and the revision is current.

## Verify before announcing

- [ ] After the first push, review **every version and tag** in the [GHCR package](https://github.com/orgs/ziptwig/packages/container/ziptwig). Only change [package visibility](https://docs.github.com/en/packages/learn-github-packages/configuring-a-packages-access-control-and-visibility) to public if all versions are approved for distribution. Public source does not make the package public. This change is permanent and exposes the entire package.
- [ ] Check the release has four archives, `CHANGELOG.md` and `SHA256SUMS`. Verify [the archive for your platform](../../docs/guide/getting-started.md#standalone-binary) and confirm `/rest/health` reports `1.0.0`. Test downloads signed out.
- [ ] Without registry credentials, check that both tags share one index digest with `linux/amd64` and `linux/arm64`. Follow the [quick start](https://ziptwig.github.io/guide/getting-started#docker) with fresh data.

```sh
image=ghcr.io/ziptwig/ziptwig
docker buildx imagetools inspect "$image:v1.0.0"
docker buildx imagetools inspect "$image:latest"
docker pull "$image:v1.0.0"
```

## If publication stops

Disable `RELEASES_ENABLED` and stop announcements. Cancel queued and active release runs explicitly: changing the variable won’t stop them. Record the tested commit, draft, release tag and GHCR digest. If nothing was written, correct the failure, set `RELEASES_ENABLED=true` and dispatch once. Otherwise recover only missing files or tags from the verified artifacts or matching index digest, with owner approval. Do not overwrite a version, rebuild it under the same tag or move `latest` to an unverified image. For a bad public release, warn users, restore the previous known-good `latest` if one exists and ship a new patch version.
