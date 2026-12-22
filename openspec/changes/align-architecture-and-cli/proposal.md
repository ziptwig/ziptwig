## Why

Production adapters share a directory with comparison tools. Mixed tests obscure which dependencies they need. The executable has no Shlink management console.

## What Changes

Separate test levels, isolate adapters and policy, and implement Shlink 5.2.1 commands against the same stored data as HTTP.
Use Drizzle migrations on all three storage targets. Publish ZipTwig’s release version and website in HTTP responses while retaining the upstream compatibility version separately.

## Capabilities

### New Capabilities
- `management-console`: Manage the local installation from the terminal.
- `project-boundaries`: Keep verification and production dependencies separate.

## Impact

Bun executable, authentication, persistence, packaging, CI, tests and operator instructions.
