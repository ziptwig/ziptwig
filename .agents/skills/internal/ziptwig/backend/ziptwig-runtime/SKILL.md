---
name: ziptwig-runtime
description: Use when changing ZipTwig storage, ORM queries, migrations, runtime adapters, dependencies, Compose or release workflows.
---

Use Bun and the committed lockfile. Maintain only strict TypeScript (`.ts`) sources, including scripts and fixtures. Prefer inference and parse untrusted responses rather than asserting their types. Generated Worker JavaScript is a required build artifact. No deployment, publishing or tag creation is part of local verification. Do not use an operator's database for tests.

Use `bun run build` with the pinned Bun version for both the stable single-file executable and Worker ESM module. Do not enable experimental compiler modes. Run the SQLite and PostgreSQL comparison outside the source tree. Compose and Lambda must use the resulting executable, including its embedded migrations. Vercel uses managed Bun.

Build the same distroless Dockerfile with Docker and `podman build --format docker`. Check the non-root entry point, shell-free health check and volume permissions. Do not introduce a second recipe or ship build tools.

1. For behavior changes, start with the [contract workflow](../ziptwig-contract/SKILL.md). Keep Drizzle SQL and dialect choices out of use cases. Parameterize all values and allowlist dynamic identifiers. Use D1 atomic batches, SQLite transactions and PostgreSQL transactions or row locks. Maintain matching schema versions and test migration replay without data loss.
2. Run `bun install --frozen-lockfile`, `bun run check` and the affected Bun tests. Use `bun run test:worker` for the production bundle on native workerd D1. Pull the [comparison images](../../../../../../CONTRIBUTING.md#compare-with-shlink) and run `bun run compare` for cross-database behavior. Include competing redirects and reuse when changing writes.
3. For packaging, validate both Compose configurations. Use an isolated project name, loopback port and temporary volumes. Verify health, authenticated creation, redirect, restart and visit persistence. Remove only your own resources. Never rely on ephemeral function disks: Vercel and Lambda require durable PostgreSQL. Keep Workers fully functional with D1 alone.
4. For CI, keep pull requests read-only, run standard public GitHub-hosted runners and scope GHCR writes to a trusted release job after checks. Lint the workflow and build locally. Report live provider and registry validation separately; do not initiate them without explicit approval.
