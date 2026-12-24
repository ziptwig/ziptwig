# Feature: Install the server and CLI without a checkout

**Status**: Implemented | **Created**: 2026-12-22

## User scenarios and testing

### US1: Install a tested build (P1)

As an operator, I want one verified download or image containing the server and management commands so that I can create and inspect links without a build toolchain.

1. **Installing without a checkout** (FR-001): When an operator selects a Linux or macOS archive for x86-64 or ARM64 from a release, they can verify the archive, run the server and inspect its links with the included CLI without installing Bun.
2. **Using the published image** (FR-001): When an operator runs the image with a persistent SQLite volume and creates a link over HTTP, the CLI in the running container can read the link, which survives a restart.
3. **Release isolation and channels** (FR-001): When a scheduled or manual run on protected `main` passes the [release checks](../006-release-management/spec.md) and selects a version, the tested image is published under that version and `latest`. Other events and failed checks cannot publish releases or images.

## Functional requirements

- **FR-001: Downloadable server and CLI.** ZipTwig must distribute a single server and CLI executable per supported platform, with checksums, and publish the tested Linux image index through GHCR.

## Success criteria

All four archives contain a working server and CLI and have SHA-256 checksums. The Linux image runs on both supported architectures. A link created over HTTP survives a restart and is visible to the CLI.
