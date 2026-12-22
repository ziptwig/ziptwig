# Feature: Serve Shlink clients on ZipTwig

**Status**: Implemented | **Created**: 2026-12-22

## User scenarios and testing

### US1 — Manage links and measure traffic (P1)

As a Shlink client developer, I want to use my existing requests to manage links and inspect visits without changing how I handle responses or errors.

1. **Discovery and negotiation** (FR-001): When a client fetches /rest/health or any v1, v2 or v3 health alias without credentials, a working database yields HTTP 200 with health JSON and the supported version.
2. **No configured hub** (FR-001): When an authenticated client requests Mercure information without an integration, it receives the mercure-not-configured problem with status 501.
3. **Invalid authorization** (FR-002): When credentials are missing or wrong on a protected operation, the service returns the corresponding 401 problem without changing data or disclosing keys.
4. **Domain isolation** (FR-003): When two domains use the same slug and one link changes, resolving the other link still returns its original destination.
5. **Duplicate creation** (FR-003): When concurrent requests create the same custom slug on one domain without reuse, exactly one succeeds and the other returns non-unique-slug.
6. **Last permitted visit** (FR-004): When competing visitors request a link with one tracked visit left, only one receives its destination and the visit count increases once.
7. **Matching rule** (FR-004): When one rule matches and its target has a query string, the response uses that target and applies the configured forwarding policy.
8. **Removing visits** (FR-005): When a client deletes the visits for a short URL, the deletion count and subsequent reports reflect the change without removing unrelated traffic.

### US2 — Choose a durable runtime (P2)

As an operator, I want to run the same service on Workers with D1 or on Bun with persistent storage, without losing links or visits on restart.

1. **Clean installation** (FR-006): When an operator applies the schema to an empty local database and supplies an API key, a newly created short URL redirects and a subsequent authenticated request reports that visit.
2. **Durable deployments** (FR-006): When a process restarts with a previously migrated SQLite volume or PostgreSQL database, links and visits remain accessible, and running migrations again does not reset them. For a PostgreSQL 18 to 19 upgrade, restore a logical backup into a fresh volume before running the schema migration. Starting 19 on the original 18 volume must not initialize an empty replacement database.
3. **Serverless durability** (FR-006): When a Vercel or Lambda instance starts without a PostgreSQL connection string, it refuses to serve rather than accepting writes on ephemeral storage.
4. **Safe credentials** (FR-006): When an operator supplies a production API key with surrounding whitespace, startup or deployment fails before publication because clients cannot submit the original value in a header.
5. **Equivalent authorities** (FR-007): When a link or redirect is configured for an HTTPS host with explicit port 443, the same host without a port resolves it, while a non-default port stays distinct.
6. **Literal escapes and long searches** (FR-007): When a client follows a link whose slug contains a literal percent sign or searches for a URL or tag longer than 48 bytes, the issued URL resolves to the intended destination and the search returns matching records.
7. **Private tracking** (FR-007): When referrer, user agent and IP tracking are disabled for a counted visit, the report omits identifying values without losing the visit or its bot classification.
8. **Large report** (FR-007): When a client requests more visits than one result chunk holds, response data is ordered newest first, without gaps or duplicates, with pagination for the whole request.
9. **Release isolation** (FR-008): When a pull request or a push to `main` starts CI, the checks include container builds but cannot publish an image, even when they pass. Tag pushes do not trigger publication. See [release management](../006-release-management/spec.md).
10. **Single build command** (FR-008): When a developer runs `bun run build` after a frozen installation, the build produces both `dist/ziptwig` and the deployable `dist/worker.js` without credentials or network deployment.
11. **Self-contained process** (FR-008): When an operator starts the executable outside the source tree without a Bun installation, dependencies or migration files, it can initialize a SQLite file or migrate PostgreSQL and serve the contract against that database.
12. **Native platform selection** (FR-008): When CI builds each supported Linux architecture, the matching native runner builds the HTTP and Lambda images, and the HTTP image passes a health check before publication.
13. **Portable minimal runtime** (FR-008): When an operator builds the same Dockerfile with Docker or Podman, the HTTP image runs as a non-root user without a shell, package manager or standalone Bun CLI, and can write SQLite data on a named volume.

### US3 — Configure a deployment safely (P2)

As an administrator, I want to control who can read or change data, how requests are routed and which visitor details are recorded.

1. **Restricted keys** (FR-009): When an author-only or domain-specific key requests links, tags, domains or traffic, records and totals reflect the permitted scope, and an inaccessible link cannot be reused, changed or deleted.
2. **Restricted operations** (FR-009): When a key cannot access orphan visits or an administrative operation, the service returns the reference response without disclosing or modifying restricted data.
3. **Automatic titles** (FR-009): When a client saves a destination without an explicit title and resolution is enabled, the service uses the HTML title from an allowed origin when available, respects manual titles and tolerates lookup failures.
4. **Input formats** (FR-009): When a client supplies dates, destinations, slugs or optional link fields, supported values normalize like the reference and invalid values produce the corresponding field errors.
5. **Sparse tag keys** (FR-009): When normalization removes an intermediate duplicate or the client supplies keyed tags, the write response preserves the first key for each distinct tag and subsequent reads return a sorted array.
6. **Visit metadata** (FR-009): When location data is available or a known crawler visits a link, rules and reports use consistent metadata and honor the tracking settings.
7. **Ordered conditions** (FR-009): When a client saves or evaluates conditions with alternate operators or invalid values, validation, serialization and the selected destination follow the pinned server.
8. **Calendar and relative expressions** (FR-010): When a caller supplies a supported named timezone, calendar modifier or weekday expression in link fields, filters or date conditions, the service interprets it relative to the correct calendar and returns the reference result without relying on the machine's local timezone.
9. **Domain aliases and invalid authorities** (FR-010): When a client supplies a hostname, equivalent port spelling or invalid authority, accepted inputs resolve consistently across writes, lookups, filters and scopes without allowing access to another domain.
10. **Indexed rules on the wire** (FR-010): When a PATCH sends rule keys `3` then `1` as an object, the immediate response has priorities `4` then `2`, subsequent reads and redirects use `2` then `4`, and invalid input leaves the previous rules intact.
11. **Visitor metadata and IPv6** (FR-010): When a request carries a recognized user agent or trusted location and address metadata, routing and reporting use consistent values, honor tracking controls and handle IPv6 without failing the request.
12. **Connecting address trust** (FR-010): When a caller supplies forwarding headers to the standalone server, rules and local GeoIP use the socket peer unless the operator explicitly trusts a proxy that overwrites `CF-Connecting-IP`; generic forwarded headers never establish identity.
13. **Address exclusions** (FR-010): When a trusted address matches `DISABLE_TRACKING_FROM` by exact address, IPv4 wildcard or CIDR, redirects, pixels and orphan responses still work without recording or publishing a visit or spending a visit allowance.
14. **Unsafe compatibility requests** (FR-010): When a client attempts to exceed the body limit, redirect to an executable URI, fetch a title outside trusted origins or subscribe beyond its scope, the service retains the existing protections and does not expose restricted data.
15. **Searches across pages** (FR-011): When a caller uses wildcards, zero, Unicode or long terms and paginates equal sort keys, results and counts follow reference search semantics within scope, and tied rows do not disappear or repeat across stable pages.
16. **Mounted routes and suffixes** (FR-011): When an operator selects a base path, extra-path mode, redirect cache settings and robots policy, links, redirects, pixels, tracking, robots and REST paths honor the mount and configured policy without exposing another route outside it.
17. **Browser requests and local time** (FR-011): When deployments specify CORS origins, credentials, preflight lifetime and a timezone, only permitted origins receive credentialed access, and dates and reports use the configured calendar without changing stored instants.
18. **Separate Mercure endpoints** (FR-011): When the administrator configures a private publishing hub and a topic subset, only enabled topics are published, subscribers see only the public hub, and restricted keys cannot subscribe to wildcard events.

### US4 — Verify compatibility (P2)

As a maintainer, I want to reproduce differences against Shlink 5.2.1 and distinguish them from deliberate safety policies and gaps in test coverage.

1. **Check from a clean checkout** (FR-012): When a developer runs `bun run check` before building, TypeScript checks the Worker, standalone server, scripts and tests without requiring generated JavaScript.
2. **Contract coverage** (FR-013): When the comparison finishes, the report identifies parameters, response media, status codes and error schemas from the pinned contract and distinguishes observations from omissions and reference schema discrepancies.
3. **Stateful inputs** (FR-013): When generated requests create, filter, edit, redirect and remove links through the supported version aliases, the resulting HTTP responses and stored state agree with the reference across SQLite, PostgreSQL and D1.
4. **Configured integrations** (FR-013): When the reference and standalone server use equivalent local title, Mercure and GeoIP fixtures, the comparison checks observable results without contacting operator services or relaxing production protections.
5. **Browser client** (FR-013): When the official Web Client manages a disposable server from a separate origin, it can authenticate, manage a link and inspect traffic through the real HTTP API.
6. **Intentional differences** (FR-013): When a maintained safety policy differs from the reference, a versioned machine-readable entry identifies the affected behavior and reason without bypassing regression checks.
7. **Replayable examples and sequences** (FR-014): When a seed selects thousands of valid, malformed and boundary inputs and a series of interleaved operations, a failure identifies the seed and case, and independent reads verify the effects of accepted and rejected writes across all three backends.
8. **Configuration and classification** (FR-014): When authentication, tracking and redirect options vary and integrations are enabled, the comparison checks observable behavior against Shlink, including browser, bot, date and geographic samples.
9. **Independent schema validation** (FR-014): When either server changes a response shape, media type or known discrepancy, verification fails unless the observed discrepancy matches the reviewed baseline on both sides.
10. **Management and live updates** (FR-014): When the official Web Client manages rules, tags and domains, inspects analytics, uses restricted credentials and receives Mercure events, the browser sees authorized results only and independent checks confirm persisted changes.
11. **Incomplete or stale evidence** (FR-014): When a required check fails, coverage decreases or an exception loses its evidence, the test run fails independently of any previous result.
12. **Concurrency and recovery** (FR-015): When clients race creation, updates and final visits against SQLite and PostgreSQL reference deployments or a PostgreSQL connection fails and recovers, verification checks responses and persisted effects, identifies any reference race separately and fails on lost data or excess ZipTwig visits.
13. **Incomplete profile evidence** (FR-015): When a required database, safety control or configuration comparison is missing or fails, the external test suite fails.
14. **Conflicting permissions and malformed input** (FR-016): When a scoped client supplies duplicate or malformed parameters or requests a resource outside its permissions, the response and subsequent reads preserve ownership, visibility and data integrity.
15. **Cross-domain subscriptions and outbound requests** (FR-016): When two domains share a slug or a title request redirects to an untrusted origin, no event crosses the credential boundary and no request reaches the untrusted origin.
16. **Extended comparisons** (FR-016): When tests exercise dates, headers, database profiles, configuration pairs, geographic metadata and supported clients, tests distinguish observed results from policy exceptions and count only shared response targets, including the explicit health statuses 200 and 503.
17. **Reproducible failure** (FR-016): When a generated request differs from the reference, verification fails and reports a reproducible case without exposing secrets or applying trial writes to shared data.

### US5 — Find installation and API guidance (P2)

As an operator, I want to look up an operation or choose a deployment without sending any data to a live shortening service.

1. **First visit** (FR-017): When a reader opens the site on a phone or desktop, the reader can find a local setup walkthrough, client compatibility limits, secure configuration and deployment choices.
2. **API lookup** (FR-017): When a reader searches for an operation in the pinned API, the site shows its method, route, authentication and inputs without contacting an API or external search service.

## Functional requirements

- **FR-001 — Wire compatibility.** ZipTwig must expose all methods and paths in `contract/open-api-spec.json` for Shlink 5.2.1, preserving request fields, error types, response shapes and status codes. The release's behavior resolves ambiguities. A passing route inventory alone must not count as proof of behavioral equivalence.
- **FR-002 — Access and error handling.** The service must require X-Api-Key except on public requests and the single-step API, which takes apiKey in the query. It must distinguish missing and invalid credentials and support browser preflight.
- **FR-003 — Link lifecycle.** Clients must be able to create, shorten in one step, retrieve, filter, sort, paginate, edit and delete links. The service must enforce slug uniqueness within each domain and preserve tags, metadata and rule indicators.
- **FR-004 — Public routing and tracking.** The service must apply validity windows, visit limits, ordered conditional destinations, query forwarding, tracking preferences and domain redirects. It must serve tracking pixels and robots directives.
- **FR-005 — Reporting and administration.** The service must list, rename and delete tags, report tag statistics, manage domain redirects and provide global, domain, tag, link, orphan and non-orphan visit reports with the documented filters and deletion operations.
- **FR-006 — Serverless operation.** The service must run entirely on Workers and D1 or independently on Bun with PostgreSQL. Secrets must remain outside source control, and migration and verification commands must work against isolated local storage.
- **FR-007 — Portable responses and storage.** All database adapters must preserve the HTTP contract, domain identity, visit privacy and transaction boundaries.
- **FR-008 — Standalone Bun distribution.** Standalone and container deployments must use a stable, self-contained `bun build --compile` executable with the runtime embedded. Experimental compiler modes must not be used. Workers must retain the V8 module, and managed Bun functions must use their provider runtime.
- **FR-009 — Configured server behavior.** The API must honor named credentials and their restrictions, optional title resolution and visit metadata, and preserve Shlink's validation and rule semantics for supported inputs.
- **FR-010 — Safe compatibility at input boundaries.** ZipTwig must match the pinned server for unambiguous date, authority, rule and metadata inputs while preserving its privacy and security controls.
- **FR-011 — Configurable compatibility profiles.** The service must support configured deployments without weakening scoped authorization, outbound trust, request bounds or atomic visit limits.
- **FR-012 — TypeScript sources.** All maintained application, script and test sources must be strict TypeScript. Use inferred types where possible, validate external data at the boundary, and keep HTTP, database and provider dependencies outside the domain and application layers.
- **FR-013 — Reproducible compatibility evidence.** Verification must distinguish matched behavior, unobserved contract cases and deliberate policy differences. It must fail on unexplained differences without changing production trust boundaries.
- **FR-014 — Reproducible reference tests.** The test runner must report each external comparison separately. No production authorization, resource limit or network policy may be relaxed for verification.
- **FR-015 — Evidence by database and profile.** Tests must distinguish stock behavior, aligned configurations, documented exceptions and untested environments.
- **FR-016 — Extended client and deployment evidence.** Tests must exercise independent clients, multiple seeds and interacting settings without disclosing credentials or weakening authorization.
- **FR-017 — Public website and documentation.** The project must build a static VitePress site independently of the service and without deployment credentials.

## Success criteria

All 26 operations have comparison cases. The report distinguishes observed responses from omissions and reviewed exceptions. An unexplained difference, excess counted visit or unauthorized read fails verification. The static documentation builds without service credentials.
