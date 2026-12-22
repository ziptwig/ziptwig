# Design

## Context

The existing native Linux jobs test Compose but rebuild images in a privileged job. No executable is attached to a release.

## Goals / Non-Goals

Distribute the tested server and CLI without changing runtime behavior. Cloud deployment, Apple notarization and registry visibility changes are outside the workflow.

## Decisions

- Extract the executable from each tested Linux image. Compile on native GitHub-hosted macOS runners. Exercise each archive outside the checkout.
- Transfer archives and saved images within the tag run. Only the publisher can write to GHCR or GitHub Releases. Publish the release after uploading its files and assembling the image index.
- Derive release destinations from the repository. Never send readers to an unverified package owner.

## Risks / Trade-offs

Saved images use temporary Actions storage but prevent a second build. Checksums detect damaged downloads, not a compromised publisher. Protect release tags and verify package visibility before announcing a release.
