# Implementation plan: Serve Shlink clients on ZipTwig

## Context

The reference is the published 5.2.1 OpenAPI document and matching server with HTTPS, a default domain, title resolution disabled and no Mercure hub. Public traffic and REST clients must see consistent edits and counters.

## Goals and scope

**Goals:** preserve the HTTP contract, keep writes atomic and avoid an origin server. Measure compatibility with independent requests against both implementations.

**Non-goals:** port PHP internals, reproduce the Shlink CLI or host a separate web client. Do not deploy or change DNS during local verification.

## Decisions

- Compile strict TypeScript to native V8 JavaScript. This workload binds HTTP, JSON, Web Crypto and SQL. Using Rust via Wasm would add host crossings without an identified CPU-heavy kernel. This is a workload choice, not a universal language benchmark.
- Use D1 rather than eventually consistent KV or sampled analytics. Unique keys arbitrate slug races; conditional inserts and triggers update counters with the visit. Keep orphan records separate from links using a nullable foreign key. Use indexed lookups rather than caching mutable redirects.
- Use one router for version aliases, authentication, browser preflight and problem responses. Keep link management, public routing, rules and reports separate. Never fetch user destinations to process a redirect.
- Keep an independently licensed upstream contract. Compare real HTTP responses with a disposable reference instance and exercise edge cases in the Workers runtime. Track differences explicitly.
- Keep dependency direction inward. Domain values and application ports have no HTTP, ORM or provider imports. HTTP controllers map requests and errors. Infrastructure implements atomic mutations; reporting queries read directly from Drizzle projections. Runtime entry points select the driver.
- Use Drizzle's D1, Bun SQLite and Bun SQL drivers. D1 batches and SQLite transactions enforce ordered writes. PostgreSQL uses transactional row locks for limited visits and serializes multi-statement catalog writes. Use durable PostgreSQL, never an ephemeral SQLite file, in autoscaled Bun functions.
- Use the PostgreSQL image pinned in the Compose override for both CI and the comparison harness. Test fresh installations and restore a PostgreSQL 18 dump into a separate PostgreSQL 19 project. Verify redirects and visit counts after restart and retain the original volume for rollback.
- Use the same non-root Bun image for Compose and serverless HTTP containers. AWS Lambda adds its HTTP adapter. Do not grant publication credentials to pull requests.
- Use Bun's stable single-file build and embed both schema migrations. Build each Linux architecture on a matching runner. Use the non-root distroless glibc base without system OpenSSL: Bun supplies TLS. Exercise the executable against the same reference as the Worker. Keep source entry points for development and managed hosting.
- Keep the primary administrator credential. Accept additional named credentials from a secret, apply their restrictions to database queries before pagination and mutation, and never trust a request to choose its own scope.
- Resolve titles only on writes when enabled, with bounded downloads from trusted origins. Use provider location data or a local lookup without disclosing visitor IP addresses to another service. Keep public routing independent of the management credential.
- Compare representative valid and invalid inputs with the reference, including ambiguous dates, URL handling and ordered rules. Keep safety limits explicit rather than weakening them to match unsafe input.
- Preserve JSON member order at the HTTP boundary for indexed rule objects. Keep response order distinct from persisted priority. Retain the size limit and reject malformed inputs before any update.
- Compare parsed dates in UTC and retain canonical host identities wherever aliases could bypass scopes or make public routes ambiguous. Never reproduce a server error merely because a visitor has an IPv6 address.
- Normalize provider metadata before matching and reporting. Do not fetch external location data, expand subscription access or collect suppressed fields to improve parity.
- Build coverage from actual HTTP observations, not the list of registered routes. Separate schema violations in the reference from ZipTwig regressions. Never let a registered exception suppress a comparison.
- Run deterministic sequences on each database with synthetic credentials and disposable data. Keep browser automation and configured title, GeoIP and Mercure fixtures outside production bundles. Bind published test ports to loopback and prevent browser traffic from reaching third-party services.
- Use a deterministic seed for synthetic data, never for secrets. Generate valid, invalid and boundary cases separately from randomized commands. Check stored state against a model and the reference after changes, including rejected operations.
- Exercise real configuration combinations and classification corpora with disposable servers. Use the official client for rules, tags, domains, analytics, scoped access and live updates. Isolate browser trust and use no external destinations.
- Validate raw responses on each side before normalization. Track exact upstream schema and media discrepancies separately from safety policies. Fail on new, missing or asymmetric drift. Issue local evidence only after every required comparison and browser check succeeds.
- Treat the URL prefix as a routing boundary, not part of domain identity. Keep extra-path fallback behind exact lookup and preserve visit guards. Validate administrator settings before use; never forward credentials to a wildcard origin or publish to a redirected hub.
- Keep date comparisons in UTC and apply configured calendar rules at input and output boundaries. Bind search patterns as data, enforce visibility before pagination and use stable ordering when the reference does not define ties.
- Test isolated reference databases with synthetic clients. Compare committed effects, not race winners or wall-clock identities. Report stricter readiness checks and bounded title downloads as deliberate differences, not evidence of equivalence.
- Compare bounded inputs, authorization and persisted state on disposable databases. Reduce failing inputs without replaying writes against shared state or recording credentials. Exercise interacting settings with pairwise coverage and keep explicit high-risk cases.
- Keep outbound title requests restricted to operator-controlled origins. A subscription selector must isolate both the domain and the owner for the token lifetime. If the hub cannot enforce that, deny the subscription.
- Pin external clients and the reference. Check for release drift separately from testing the pinned version. Never infer production coverage from a local adapter or send credentials to an inferred endpoint.
- Count only shared response targets. Keep the upstream OpenAPI file unchanged, with the service's explicit 200 and 503 health responses in scope.
- Build the public site separately from the service. Generate reference pages from the pinned contract and use local search, fonts and illustrations. No example needs to send a request from a visitor's browser.

## Risks and trade-offs

- D1 serializes writes per database. Measure redirect latency and write load before splitting storage; shards would complicate reports and limits.
- Cloudflare geolocation and bot heuristics can differ from upstream data. Test deterministic inputs separately from provider-dependent fields.
- A query key can appear in request logs. Prefer header authentication, disable invocation logging and avoid logging URLs or request bodies.

## Migration and rollback

Apply the numbered migration to a new D1 database, configure the binding and secret, deploy, then check health and a disposable link before routing traffic. Roll back by restoring the previous route or Worker version. Retain the database for recovery.

## Verification and constitution check

Compare HTTP results and stored state using the pinned reference and disposable SQLite, PostgreSQL and D1 databases. Keep domain logic independent of the runtime and use only synthetic data. The [management console](../003-management-console/spec.md) covers CLI behavior; [release management](../006-release-management/spec.md) governs publication.
