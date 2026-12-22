## ADDED Requirements

### Requirement: Downloadable server and CLI

ZipTwig SHALL distribute a single server and CLI executable per supported platform, with checksums, and publish its tested Linux images through GHCR.

#### Scenario: Installing without a checkout
- **WHEN** an operator selects a Linux or macOS archive for x86-64 or ARM64 from a release
- **THEN** they can verify the archive, run the server and inspect its links with the included CLI without installing Bun

#### Scenario: Using the published image
- **WHEN** an operator runs the image with a persistent SQLite volume and creates a link over HTTP
- **THEN** the CLI in the running container can read the link, which survives a restart

#### Scenario: Release isolation and channels
- **WHEN** all checks succeed for a pushed version tag
- **THEN** a stable version updates the stable channels and a prerelease is marked separately without replacing them
- **AND** other events and failed checks cannot publish releases or images
