# Implementation plan: Install the server and CLI without a checkout

## Context

Operators need a server and CLI without building from source. Rebuilding in a privileged job would publish an image different from the one tested in Compose.

## Goals and scope

Distribute the tested server and CLI without changing runtime behavior. Cloud deployment, Apple notarization and registry visibility changes are outside the workflow.

## Decisions

- Extract the executable from each tested Linux image. Compile on native GitHub-hosted macOS runners. Exercise each archive outside the checkout.
- Transfer archives and saved images within the same workflow run. Only the publisher can write to GHCR or GitHub Releases. Publish the release after uploading its files and verifying the image index on GHCR.
- Derive release destinations from the repository. Never send readers to an unverified package owner.

## Risks and trade-offs

Saved images use temporary Actions storage but prevent a second build. Checksums detect damaged downloads, not a compromised publisher. Protect release tags and verify package visibility before announcing a release.

## Verification and constitution check

Exercise the [standalone executable](../002-shlink-api/spec.md) and [console](../003-management-console/spec.md) outside the source tree. Check both Compose databases. No API, schema or command syntax changes are needed. Follow the [release policy](../006-release-management/spec.md) for all writes.
