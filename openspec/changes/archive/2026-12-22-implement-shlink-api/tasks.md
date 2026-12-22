## 1. Contract and runtime

- [x] 1.1 Pin the Shlink 5.2.1 OpenAPI document and license; identify version aliases and all 26 operations.
- [x] 1.2 Configure Workers, D1 migrations, test isolation and secret handling.
- [x] 1.3 Implement and test discovery, credentials, CORS and problem responses.

## 2. HTTP behavior

- [x] 2.1 Implement and test link lifecycle, single-step creation, uniqueness and list filters.
- [x] 2.2 Implement and test public routing, ordered rules, pixel responses and concurrent visit limits.
- [x] 2.3 Implement and test tag and domain operations, visit reports and deletion.

## 3. Acceptance

- [x] 3.1 Compare the published operations with an isolated upstream server and assess uncovered behavior.
- [x] 3.2 Document local setup, deployment, compatibility boundaries and rollback.
- [x] 3.3 Review implementation and run static checks, Worker tests, production build and strict OpenSpec validation.

## 4. Portable runtime

- [x] 4.1 Drive behavior from OpenSpec tests; isolate domain rules, application ports, controllers and persistence.
- [x] 4.2 Implement Drizzle adapters for D1, SQLite and PostgreSQL; compare HTTP cases with upstream.
- [x] 4.3 Exercise SQLite and PostgreSQL persistence in Compose. Prepare Vercel and Lambda for external PostgreSQL.
- [x] 4.4 Configure free public CI and gated image publication; document operating limits and release steps.
- [x] 4.5 Build the stable Bun standalone executable and exercise both storage modes outside the project. Build HTTP and Lambda images for the host architecture.
- [x] 4.6 Verify the non-root distroless Dockerfile, Podman compatibility and persistent Compose volumes.

## 5. Configured behavior

- [x] 5.1 Enforce credential restrictions on links, reports and administrative operations.
- [x] 5.2 Resolve automatic titles safely during link writes.
- [x] 5.3 Match reference validation and normalization for dates and link fields.
- [x] 5.4 Align location and crawler metadata across routing and reporting.
- [x] 5.5 Compare and correct ordered rule behavior.
- [x] 5.6 Expand differential coverage across all databases and document remaining limits.
- [x] 5.7 Use TypeScript for all maintained application, tooling and test entry points; check both runtime environments.

## 6. Safe compatibility at input boundaries

- [x] 6.1 Extend the shared date parser and verify calendar, timezone and invalid inputs.
- [x] 6.2 Match safe hostname inputs across operations while preserving scope isolation.
- [x] 6.3 Preserve indexed rule order on writes and priority order on reads.
- [x] 6.4 Align deterministic visitor metadata and exercise IPv6, trusted proxy boundaries and address-based tracking exclusions.
- [x] 6.5 Verify protected boundaries and compare all supported backends against the pinned server.

## 7. Compatibility evidence

- [x] 7.1 Generate observed parameter, response and error coverage from the pinned OpenAPI contract.
- [x] 7.2 Exercise generated and stateful HTTP cases against all three backends.
- [x] 7.3 Fix confirmed semantic mismatches and retain regression cases and safety boundaries.
- [x] 7.4 Compare enabled title resolution, Mercure and GeoIP using equivalent local fixtures.
- [x] 7.5 Drive the official Web Client through local management and reporting workflows.
- [x] 7.6 Validate a machine-readable exception register and document verification and its limits.

## 8. Compatibility certification

- [x] 8.1 Generate and replay thousands of valid, malformed and boundary requests.
- [x] 8.2 Compare randomized state transitions and persisted results on all backends.
- [x] 8.3 Compare authentication, tracking, redirect and integration configurations.
- [x] 8.4 Exercise browser, bot, date and geographic corpora against Shlink.
- [x] 8.5 Validate raw responses independently and enforce reviewed schema and media drift.
- [x] 8.6 Exercise Web Client rules, tags, domains, analytics, permissions and Mercure.
- [x] 8.7 Gate certification on complete evidence and document reproducibility and exclusions.

## 9. Deployment profiles and database parity

- [x] 9.1 Reproduce and classify search, routing, integration, title and readiness differences.
- [x] 9.2 Match wildcard, zero and Unicode searches and check sorting and pagination.
- [x] 9.3 Support mounted routes, extra path modes and redirect cache policies.
- [x] 9.4 Support configured CORS, robots, timezone, publishing endpoints and topic filters.
- [x] 9.5 Exercise both SQLite and PostgreSQL Shlink references.
- [x] 9.6 Compare concurrent mutations, visit limits, database failure and recovery.
- [x] 9.7 Gate evidence by profile, database and policy, and document verification limits.

## 10. Extended compatibility and release checks

- [x] 10.1 Check explicit health responses, request parsing, HTTP negotiation and response headers.
- [x] 10.2 Compare scoped permissions, conflicting requests and persisted state across seeds.
- [x] 10.3 Extend bounded calendar parsing, browser and bot classification and geographic comparisons.
- [x] 10.4 Improve trusted title handling and verify Mercure authorization and delivery boundaries.
- [x] 10.5 Exercise database scale, collations, isolation and concurrent operations.
- [x] 10.6 Compare interacting configurations and explicit high-risk profiles.
- [x] 10.7 Check proxy behavior and local hosted startup profiles.
- [x] 10.8 Verify additional official clients and third-party SDKs.
- [x] 10.9 Reduce generated failures and automate pinned comparisons and upstream drift checks.
- [x] 10.10 Validate the integrated evidence and document reproducibility and remaining limits.

## 11. Public website and documentation

- [x] 11.1 Limit certification to local fixtures and shared response targets.
- [x] 11.2 Build a responsive VitePress home page and searchable documentation with Bun.
- [x] 11.3 Document first use, hosting, security and compatibility, and generate the API reference from the pinned schema.
- [x] 11.4 Verify static output, links, search, mobile navigation and release checks without deploying.
