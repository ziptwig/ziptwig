# Proposal

## Why

Operators currently need a checkout and a build toolchain to follow the first-link guide. One release should provide both the HTTP server and its management commands.

## What Changes

- Attach native executables and SHA-256 checksums to GitHub Releases.
- Publish the tested Linux images through GHCR, without a second build.
- Document installation, first use and persistent storage for both formats.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `shlink-api`: Extend standalone distribution and release isolation to downloadable artifacts.

## Impact

Changes GitHub Actions, installation guides and release permissions. No API, database or command syntax changes.
