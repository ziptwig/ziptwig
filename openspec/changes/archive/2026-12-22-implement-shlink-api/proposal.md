## Why

Shlink clients need a server that speaks the same HTTP protocol without a PHP runtime, a database server to manage, or an always-on host. ZipTwig targets the published Shlink 5.2.1 contract on Cloudflare Workers.

## What Changes

- Pin the upstream OpenAPI document and use the matching release as an independent behavioral reference.
- Serve management requests, public redirects, pixels and reports from one Worker backed by D1.
- Run the same service on Vercel, AWS Lambda and self-hosted Compose with durable storage. Use Drizzle ORM and Bun without a separate JavaScript runtime.
- Test pull requests on standard GitHub-hosted runners and publish versioned OCI images to GHCR from release tags.
- Provide reproducible local tests, a differential comparison and deployment instructions.
- Extend the comparison beyond unrestricted keys and default settings. Cover scoped access, title resolution, visit metadata, rule matching and input validation.
- Match additional date expressions, domain inputs, rule ordering and visit metadata without weakening access control, outbound request restrictions or privacy settings.
- Measure parameter and response coverage against the pinned schemas. Compare generated workflows and configured integrations, run the real Web Client locally and track intentional differences separately from failures.
- Certify each tested release against the pinned server with replayable input and state generators, configuration and classification comparisons, independent response validation and cross-origin Web Client workflows.
- Match configured search, routing, browser access, timezone and notification behavior. Compare equivalent SQLite and PostgreSQL installations, including concurrent writes and database recovery, and distinguish stock defaults from aligned settings.
- Extend certification to multiple seeds, credential combinations, client versions and local deployment profiles.
- Provide a static VitePress site with a first-link tutorial, deployment guides and an API reference derived from the pinned contract.

## Capabilities

### New Capabilities

- `shlink-api`: Authenticated link management, redirection and reporting with Shlink-compatible responses.

### Modified Capabilities

None. This is a new application.

## Impact

Operators choose Workers and D1, a Bun server with a persistent SQLite volume, or Bun with PostgreSQL. The Shlink container is a test dependency only. Local setup never changes DNS, publishes an image or modifies a provider account.
