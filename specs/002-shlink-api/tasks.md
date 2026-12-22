# Tasks: Serve Shlink clients on ZipTwig

## 1. Contract and runtime

- [x] T001 Pin the Shlink 5.2.1 OpenAPI document and license; identify version aliases and all 26 operations.
- [x] T002 Configure Workers, D1 migrations, test isolation and secret handling.
- [x] T003 Implement and test discovery, credentials, CORS and problem responses.

## 2. HTTP behavior

- [x] T004 Implement and test link lifecycle, single-step creation, uniqueness and list filters.
- [x] T005 Implement and test public routing, ordered rules, pixel responses and concurrent visit limits.
- [x] T006 Implement and test tag and domain operations, visit reports and deletion.

## 3. Acceptance

- [x] T007 Compare the published operations with an isolated upstream server and assess uncovered behavior.
- [x] T008 Document local setup, deployment, compatibility boundaries and rollback.
- [x] T009 Review implementation and run static checks, Worker tests, the production build and specification validation.

## 4. Portable runtime

- [x] T010 Drive behavior from acceptance scenarios; isolate domain rules, application ports, controllers and persistence.
- [x] T011 Implement Drizzle adapters for D1, SQLite and PostgreSQL; compare HTTP cases with upstream.
- [x] T012 Exercise SQLite and PostgreSQL persistence in Compose. Prepare Vercel and Lambda for external PostgreSQL.
- [x] T013 Configure hosted CI and gated image publication; document operating limits and release steps.
- [x] T014 Build the stable Bun standalone executable and exercise both storage modes outside the project. Build HTTP and Lambda images for the host architecture.
- [x] T015 Verify the non-root distroless Dockerfile, Podman compatibility and persistent Compose volumes.

## 5. Configured behavior

- [x] T016 Enforce credential restrictions on links, reports and administrative operations.
- [x] T017 Resolve automatic titles safely during link writes.
- [x] T018 Match reference validation and normalization for dates and link fields.
- [x] T019 Align location and crawler metadata across routing and reporting.
- [x] T020 Compare and correct ordered rule behavior.
- [x] T021 Expand differential coverage across all databases and document remaining limits.
- [x] T022 Use TypeScript for all maintained application, tooling and test entry points; check both runtime environments.

## 6. Safe compatibility at input boundaries

- [x] T023 Extend the shared date parser and verify calendar, timezone and invalid inputs.
- [x] T024 Match safe hostname inputs across operations while preserving scope isolation.
- [x] T025 Preserve indexed rule order on writes and priority order on reads.
- [x] T026 Align deterministic visitor metadata and exercise IPv6, trusted proxy boundaries and address-based tracking exclusions.
- [x] T027 Verify protected boundaries and compare all supported backends against the pinned server.

## 7. Compatibility evidence

- [x] T028 Generate observed parameter, response and error coverage from the pinned OpenAPI contract.
- [x] T029 Exercise generated and stateful HTTP cases against all three backends.
- [x] T030 Fix confirmed semantic mismatches and retain regression cases and safety boundaries.
- [x] T031 Compare enabled title resolution, Mercure and GeoIP using equivalent local fixtures.
- [x] T032 Drive the official Web Client through local management and reporting workflows.
- [x] T033 Validate a machine-readable exception register and document verification and its limits.

## 8. Compatibility certification

- [x] T034 Generate and replay thousands of valid, malformed and boundary requests.
- [x] T035 Compare randomized state transitions and persisted results on all backends.
- [x] T036 Compare authentication, tracking, redirect and integration configurations.
- [x] T037 Exercise browser, bot, date and geographic corpora against Shlink.
- [x] T038 Validate raw responses independently and enforce reviewed schema and media drift.
- [x] T039 Exercise Web Client rules, tags, domains, analytics, permissions and Mercure.
- [x] T040 Gate certification on complete evidence and document reproducibility and exclusions.

## 9. Deployment profiles and database parity

- [x] T041 Reproduce and classify search, routing, integration, title and readiness differences.
- [x] T042 Match wildcard, zero and Unicode searches and check sorting and pagination.
- [x] T043 Support mounted routes, extra path modes and redirect cache policies.
- [x] T044 Support configured CORS, robots, timezone, publishing endpoints and topic filters.
- [x] T045 Exercise both SQLite and PostgreSQL Shlink references.
- [x] T046 Compare concurrent mutations, visit limits, database failure and recovery.
- [x] T047 Gate evidence by profile, database and policy, and document verification limits.

## 10. Extended compatibility and release checks

- [x] T048 Check explicit health responses, request parsing, HTTP negotiation and response headers.
- [x] T049 Compare scoped permissions, conflicting requests and persisted state across seeds.
- [x] T050 Extend bounded calendar parsing, browser and bot classification and geographic comparisons.
- [x] T051 Improve trusted title handling and verify Mercure authorization and delivery boundaries.
- [x] T052 Exercise database scale, collations, isolation and concurrent operations.
- [x] T053 Compare interacting configurations and explicit high-risk profiles.
- [x] T054 Check proxy behavior and local hosted startup profiles.
- [x] T055 Verify additional official clients and third-party SDKs.
- [x] T056 Reduce generated failures and automate pinned comparisons and upstream drift checks.
- [x] T057 Validate the integrated evidence and document reproducibility and remaining limits.

## 11. Public website and documentation

- [x] T058 Limit certification to local fixtures and shared response targets.
- [x] T059 Build a responsive VitePress home page and searchable documentation with Bun.
- [x] T060 Document first use, hosting, security and compatibility, and generate the API reference from the pinned schema.
- [x] T061 Verify static output, links, search, mobile navigation and release checks without deploying.
