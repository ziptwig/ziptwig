## Purpose

Let existing Shlink clients manage URLs and inspect traffic on managed serverless infrastructure or a self-hosted installation.

## ADDED Requirements

### Requirement: Wire compatibility
ZipTwig SHALL expose all methods and paths in contract/open-api-spec.json for Shlink 5.2.1, preserving request fields, error types, response shapes and status codes. The release's behavior resolves ambiguities. A passing route inventory alone SHALL NOT count as proof of behavioral equivalence.

#### Scenario: Discovery and negotiation
- **WHEN** a client fetches /rest/health or any v1, v2 or v3 health alias without credentials
- **THEN** a working database yields HTTP 200 with health JSON and the supported version

#### Scenario: No configured hub
- **WHEN** an authenticated client requests Mercure information without an integration
- **THEN** it receives the mercure-not-configured problem with status 501

### Requirement: Access and error handling
The service SHALL require X-Api-Key except on public requests and the single-step API, which takes apiKey in the query. It SHALL distinguish missing and invalid credentials and support browser preflight.

#### Scenario: Invalid authorization
- **WHEN** credentials are missing or wrong on a protected operation
- **THEN** the service returns the corresponding 401 problem without changing data or disclosing keys

### Requirement: Link lifecycle
Clients SHALL be able to create, shorten in one step, retrieve, filter, sort, paginate, edit and delete links. The service SHALL enforce slug uniqueness within each domain and preserve tags, metadata and rule indicators.

#### Scenario: Domain isolation
- **WHEN** two domains use the same slug and one link changes
- **THEN** resolving the other link still returns its original destination

#### Scenario: Duplicate creation
- **WHEN** concurrent requests create the same custom slug on one domain without reuse
- **THEN** exactly one succeeds and the other returns non-unique-slug

### Requirement: Public routing and tracking
The service SHALL apply validity windows, visit limits, ordered conditional destinations, query forwarding, tracking preferences and domain redirects. It SHALL serve tracking pixels and robots directives.

#### Scenario: Last permitted visit
- **WHEN** competing visitors request a link with one tracked visit left
- **THEN** only one receives its destination and the visit count increases once

#### Scenario: Matching rule
- **WHEN** one rule matches and its target has a query string
- **THEN** the response uses that target and applies the configured forwarding policy

### Requirement: Reporting and administration
The service SHALL list, rename and delete tags, report tag statistics, manage domain redirects and provide global, domain, tag, link, orphan and non-orphan visit reports with the documented filters and deletion operations.

#### Scenario: Removing visits
- **WHEN** a client deletes the visits for a short URL
- **THEN** the deletion count and subsequent reports reflect the change without removing unrelated traffic

### Requirement: Serverless operation
The service SHALL run entirely on Workers and D1 or independently on Bun with PostgreSQL. Secrets SHALL remain outside source control, and migration and verification commands SHALL work against isolated local storage.

#### Scenario: Clean installation
- **WHEN** an operator applies the schema to an empty local database and supplies an API key
- **THEN** a newly created short URL redirects and a subsequent authenticated request reports that visit

#### Scenario: Durable deployments
- **WHEN** a process restarts with a previously migrated SQLite volume or PostgreSQL database
- **THEN** links and visits remain accessible, and running migrations again does not reset them

#### Scenario: Serverless durability
- **WHEN** a Vercel or Lambda instance starts without a PostgreSQL connection string
- **THEN** it refuses to serve rather than accepting writes on ephemeral storage

#### Scenario: Safe credentials
- **WHEN** an operator supplies a production API key with surrounding whitespace
- **THEN** startup or deployment fails before publication because clients cannot submit the original value in a header

### Requirement: Portable responses and storage
All database adapters SHALL preserve the HTTP contract, domain identity, visit privacy and transaction boundaries.

#### Scenario: Equivalent authorities
- **WHEN** a link or redirect is configured for an HTTPS host with explicit port 443
- **THEN** the same host without a port resolves it, while a non-default port stays distinct

#### Scenario: Literal escapes and long searches
- **WHEN** a client follows a link whose slug contains a literal percent sign or searches for a URL or tag longer than 48 bytes
- **THEN** the issued URL resolves to the intended destination and the search returns matching records

#### Scenario: Private tracking
- **WHEN** referrer, user agent and IP tracking are disabled for a counted visit
- **THEN** the report omits identifying values without losing the visit or its bot classification

#### Scenario: Large report
- **WHEN** a client requests more visits than one result chunk holds
- **THEN** response data is ordered newest first, without gaps or duplicates, with pagination for the whole request

#### Scenario: Release isolation
- **WHEN** a pull request or tag starts CI
- **THEN** tests and a container build run, but only a successful release tag can publish an image

### Requirement: Standalone Bun distribution
Standalone and container deployments SHALL use a stable, self-contained `bun build --compile` executable with the runtime embedded. Experimental compiler modes SHALL NOT be used. Workers SHALL retain the V8 module, and managed Bun functions SHALL use their provider runtime.

#### Scenario: Single build command
- **WHEN** a developer runs `bun run build` after a frozen installation
- **THEN** the build produces both `dist/ziptwig` and the deployable `dist/worker.js` without credentials or network deployment

#### Scenario: Self-contained process
- **WHEN** an operator starts the executable outside the source tree without a Bun installation, dependencies or migration files
- **THEN** it can initialize a SQLite file or migrate PostgreSQL and serve the contract against that database

#### Scenario: Native platform selection
- **WHEN** CI builds each supported Linux architecture
- **THEN** the matching native runner builds the HTTP and Lambda images, and the HTTP image passes a health check before publication

#### Scenario: Portable minimal runtime
- **WHEN** an operator builds the same Dockerfile with Docker or Podman
- **THEN** the HTTP image runs as a non-root user without a shell, package manager or standalone Bun CLI, and can write SQLite data on a named volume

### Requirement: Configured server behavior
The API SHALL honor named credentials and their restrictions, optional title resolution and visit metadata, and preserve Shlink's validation and rule semantics for supported inputs.

#### Scenario: Restricted keys
- **WHEN** an author-only or domain-specific key requests links, tags, domains or traffic
- **THEN** records and totals reflect the permitted scope, and an inaccessible link cannot be reused, changed or deleted

#### Scenario: Restricted operations
- **WHEN** a key cannot access orphan visits or an administrative operation
- **THEN** the service returns the reference response without disclosing or modifying restricted data

#### Scenario: Automatic titles
- **WHEN** a client saves a destination without an explicit title and resolution is enabled
- **THEN** the service uses the HTML title from an allowed origin when available, respects manual titles and tolerates lookup failures

#### Scenario: Input formats
- **WHEN** a client supplies dates, destinations, slugs or optional link fields
- **THEN** supported values normalize like the reference and invalid values produce the corresponding field errors

#### Scenario: Sparse tag keys
- **WHEN** normalization removes an intermediate duplicate or the client supplies keyed tags
- **THEN** the write response preserves the first key for each distinct tag and subsequent reads return a sorted array

#### Scenario: Visit metadata
- **WHEN** location data is available or a known crawler visits a link
- **THEN** rules and reports use consistent metadata and honor the tracking settings

#### Scenario: Ordered conditions
- **WHEN** a client saves or evaluates conditions with alternate operators or invalid values
- **THEN** validation, serialization and the selected destination follow the pinned server

### Requirement: TypeScript sources
All maintained application, script and test sources SHALL be strict TypeScript. Use inferred types where possible, validate external data at the boundary, and keep HTTP, database and provider dependencies outside the domain and application layers.

#### Scenario: Check from a clean checkout
- **WHEN** a developer runs `bun run check` before building
- **THEN** TypeScript checks the Worker, standalone server, scripts and tests without requiring generated JavaScript

### Requirement: Safe compatibility at input boundaries
ZipTwig SHALL match the pinned server for unambiguous date, authority, rule and metadata inputs while preserving its privacy and security controls.

#### Scenario: Calendar and relative expressions
- **WHEN** a caller supplies a supported named timezone, calendar modifier or weekday expression in link fields, filters or date conditions
- **THEN** the service interprets it relative to the correct calendar and returns the reference result without relying on the machine's local timezone

#### Scenario: Domain aliases and invalid authorities
- **WHEN** a client supplies a hostname, equivalent port spelling or invalid authority
- **THEN** accepted inputs resolve consistently across writes, lookups, filters and scopes without allowing access to another domain

#### Scenario: Indexed rules on the wire
- **WHEN** a PATCH sends rule keys `3` then `1` as an object
- **THEN** the immediate response has priorities `4` then `2`, subsequent reads and redirects use `2` then `4`, and invalid input leaves the previous rules intact

#### Scenario: Visitor metadata and IPv6
- **WHEN** a request carries a recognized user agent or trusted location and address metadata
- **THEN** routing and reporting use consistent values, honor tracking controls and handle IPv6 without failing the request

#### Scenario: Connecting address trust
- **WHEN** a caller supplies forwarding headers to the standalone server
- **THEN** rules and local GeoIP use the socket peer unless the operator explicitly trusts a proxy that overwrites `CF-Connecting-IP`; generic forwarded headers never establish identity

#### Scenario: Address exclusions
- **WHEN** a trusted address matches `DISABLE_TRACKING_FROM` by exact address, IPv4 wildcard or CIDR
- **THEN** redirects, pixels and orphan responses still work without recording or publishing a visit or spending a visit allowance

#### Scenario: Unsafe compatibility requests
- **WHEN** a client attempts to exceed the body limit, redirect to an executable URI, fetch a title outside trusted origins or subscribe beyond its scope
- **THEN** the service retains the existing protections and does not expose restricted data

### Requirement: Reproducible compatibility evidence
Verification SHALL distinguish matched behavior, unobserved contract cases and deliberate policy differences. It SHALL fail on unexplained differences without changing production trust boundaries.

#### Scenario: Contract coverage
- **WHEN** the comparison finishes
- **THEN** the report identifies parameters, response media, status codes and error schemas from the pinned contract and distinguishes observations from omissions and reference schema discrepancies

#### Scenario: Stateful inputs
- **WHEN** generated requests create, filter, edit, redirect and remove links through the supported version aliases
- **THEN** the resulting HTTP responses and stored state agree with the reference across SQLite, PostgreSQL and D1

#### Scenario: Configured integrations
- **WHEN** the reference and standalone server use equivalent local title, Mercure and GeoIP fixtures
- **THEN** the comparison checks observable results without contacting operator services or relaxing production protections

#### Scenario: Browser client
- **WHEN** the official Web Client manages a disposable server from a separate origin
- **THEN** it can authenticate, manage a link and inspect traffic through the real HTTP API

#### Scenario: Intentional differences
- **WHEN** a maintained safety policy differs from the reference
- **THEN** a versioned machine-readable entry identifies the affected behavior and reason without bypassing regression checks

### Requirement: Reproducible compatibility certification
The full comparison SHALL produce a scoped, machine-readable result only after all seven checks pass. No production authorization, resource limit or network policy may be relaxed for verification.

#### Scenario: Replayable examples and sequences
- **WHEN** a seed selects thousands of valid, malformed and boundary inputs and a series of interleaved operations
- **THEN** a failure identifies the seed and case, and independent reads verify the effects of accepted and rejected writes across all three backends

#### Scenario: Configuration and classification
- **WHEN** authentication, tracking and redirect options vary and integrations are enabled
- **THEN** the comparison checks observable behavior against Shlink, including browser, bot, date and geographic samples

#### Scenario: Independent schema validation
- **WHEN** either server changes a response shape, media type or known discrepancy
- **THEN** verification fails unless the observed discrepancy matches the reviewed baseline on both sides

#### Scenario: Management and live updates
- **WHEN** the official Web Client manages rules, tags and domains, inspects analytics, uses restricted credentials and receives Mercure events
- **THEN** the browser sees authorized results only and independent checks confirm persisted changes

#### Scenario: Incomplete or stale evidence
- **WHEN** a required check fails, coverage decreases or an exception loses its evidence
- **THEN** the run cannot report successful certification or reuse a previous result

### Requirement: Configurable compatibility profiles
The service SHALL support configured deployments without weakening scoped authorization, outbound trust, request bounds or atomic visit limits.

#### Scenario: Searches across pages
- **WHEN** a caller uses wildcards, zero, Unicode or long terms and paginates equal sort keys
- **THEN** results and counts follow reference search semantics within scope, and tied rows do not disappear or repeat across stable pages

#### Scenario: Mounted routes and suffixes
- **WHEN** an operator selects a base path, extra-path mode, redirect cache settings and robots policy
- **THEN** links, redirects, pixels, tracking, robots and REST paths honor the mount and configured policy without exposing another route outside it

#### Scenario: Browser requests and local time
- **WHEN** deployments specify CORS origins, credentials, preflight lifetime and a timezone
- **THEN** only permitted origins receive credentialed access, and dates and reports use the configured calendar without changing stored instants

#### Scenario: Separate Mercure endpoints
- **WHEN** the administrator configures a private publishing hub and a topic subset
- **THEN** only enabled topics are published, subscribers see only the public hub, and restricted keys cannot subscribe to wildcard events

### Requirement: Evidence by database and profile
Certification SHALL distinguish stock behavior, aligned configurations, documented exceptions and untested environments.

#### Scenario: Concurrency and recovery
- **WHEN** clients race creation, updates and final visits against SQLite and PostgreSQL reference deployments or a PostgreSQL connection fails and recovers
- **THEN** verification checks responses and persisted effects, identifies any reference race separately and fails on lost data or excess ZipTwig visits

#### Scenario: Incomplete profile evidence
- **WHEN** a required database, safety control or configuration comparison is missing or fails
- **THEN** no passing certificate is issued

### Requirement: Extended client and deployment evidence
Certification SHALL exercise independent clients, multiple seeds and interacting settings without disclosing credentials or weakening authorization.

#### Scenario: Conflicting permissions and malformed input
- **WHEN** a scoped client supplies duplicate or malformed parameters or requests a resource outside its permissions
- **THEN** the response and subsequent reads preserve ownership, visibility and data integrity

#### Scenario: Cross-domain subscriptions and outbound requests
- **WHEN** two domains share a slug or a title request redirects to an untrusted origin
- **THEN** no event crosses the credential boundary and no request reaches the untrusted origin

#### Scenario: Extended comparisons
- **WHEN** certification exercises dates, headers, database profiles, configuration pairs, geographic metadata and supported clients
- **THEN** the report distinguishes observed results from policy exceptions and counts only shared response targets, including the explicit health statuses 200 and 503

#### Scenario: Reproducible failure
- **WHEN** a generated request differs from the reference
- **THEN** verification fails and reports a reproducible case without exposing secrets or applying trial writes to shared data

### Requirement: Public website and documentation
The project SHALL build a static VitePress site independently of the service and without deployment credentials.

#### Scenario: First visit
- **WHEN** a reader opens the site on a phone or desktop
- **THEN** the reader can find a local setup walkthrough, client compatibility limits, secure configuration and deployment choices

#### Scenario: API lookup
- **WHEN** a reader searches for an operation in the pinned API
- **THEN** the site shows its method, route, authentication and inputs without contacting an API or external search service
