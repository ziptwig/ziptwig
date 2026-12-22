# ZipTwig

ZipTwig is a URL shortener targeting the [Shlink 5.2.1 HTTP API](https://github.com/getshlink/shlink/releases/tag/v5.2.1). It serves redirects, tracking pixels, link and rule management, tags, domains and visit reports. It does not require a separate dashboard or PHP server.

The [comparison](test/e2e/compare.ts) covers all 26 operations in the [pinned OpenAPI document](contract/open-api-spec.json). Operation coverage does not guarantee identical behavior for every input. Read [Compatibility boundaries](#compatibility-boundaries) before switching a client or routing traffic.

## Website and documentation

Start with the [first-link guide](docs/guide/getting-started.md), [deployment options](docs/deploy/index.md), [configuration](docs/deploy/configuration.md), [API overview](docs/api/index.md) or [troubleshooting](docs/guide/troubleshooting.md). After installing dependencies, run `bun run docs:dev` for the VitePress site. `bun run docs:build` produces `docs/.vitepress/dist/` for static hosting at a domain root. Run `bun run docs:preview` to review that build locally. None of these commands deploys the site or starts the shortener.

Serve extensionless paths from their matching HTML files and directory indexes. For example, `/api/error/non-unique-slug` must serve `api/error/non-unique-slug.html`, not the home page. The documentation build checks the problem reference against the HTTP adapter.

## Run locally

The server and CLI ship together. Choose one installation method:

- **Standalone:** Download the Linux or macOS archive for AMD64 or ARM64 and `SHA256SUMS` from [GitHub Releases](https://github.com/rafalopilowski1/ziptwig/releases). [Verify and extract it](docs/guide/getting-started.md#standalone-binary), then run `./ziptwig` from the extracted directory.
- **Docker:** Use `ghcr.io/rafalopilowski1/ziptwig:latest` or pin a release tag. The [Docker quick start](docs/guide/getting-started.md#docker) mounts persistent SQLite storage. Run `docker exec ziptwig /usr/local/bin/ziptwig list` to use the CLI against the running server’s database.

Private releases and packages require GitHub access. Before the first release, use a local build. Neither distribution requires a separate runtime.

### Build from source

Use [Bun 1.5.0](https://bun.com/blog/release-notes/bun-v1.5.0) from the project root. For a downloaded binary, skip installation and compilation and replace `./dist/ziptwig` with `./ziptwig` throughout.

```sh
bun install --frozen-lockfile
export API_KEY="$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')"
export DEFAULT_ORIGIN=http://127.0.0.1:8787
bun run build
./dist/ziptwig &
ziptwig_pid=$!
```

`bun run build` produces both the standalone server (`dist/ziptwig`) and the Cloudflare Worker (`dist/worker.js`). It does not publish either artifact.

The server binds to loopback and initializes `.local/ziptwig.sqlite`. Use `bun run dev` for hot reload. The standalone executable embeds its runtime and migrations and reads **exported environment variables**, not a local `.env` file. Keep the same key across restarts. Store production credentials in your secret manager.

Pass a command to the same executable to manage the installation without starting a listener:

```sh
./dist/ziptwig list
./dist/ziptwig help short-url:create
./dist/ziptwig short-url:create https://example.org/guide --custom-slug guide
./dist/ziptwig short-url:resolve guide
./dist/ziptwig tag:list
```

The console has administrator access through the database, not the public API. Restrict access to the executable’s environment and database files. It uses `SQLITE_PATH` or `DATABASE_URL` and `DEFAULT_ORIGIN` just like the server. Use `db:migrate` for PostgreSQL, or `bun run migrate` for D1. SQLite migrates on open. Drizzle tracks applied migrations. Back up before upgrading.

In the **same shell**, use curl 7.82 or newer to create a link, visit it and read the report:

```sh
curl "$DEFAULT_ORIGIN/rest/health"
curl "$DEFAULT_ORIGIN/rest/v3/short-urls" \
  -H "X-Api-Key: $API_KEY" \
  --json '{
    "longUrl": "https://example.org/article",
    "customSlug": "article",
    "tags": ["docs"]
  }'
curl -i "$DEFAULT_ORIGIN/article"
curl "$DEFAULT_ORIGIN/rest/v3/short-urls/article/visits" \
  -H "X-Api-Key: $API_KEY"
```

On a fresh database, expect `302`, `Location: https://example.org/article` and one visit. A `HEAD` request does not record a visit. Prefer `X-Api-Key` to the single-step endpoint, which puts the key in the URL. Stop the local server with `kill "$ziptwig_pid"`.

## Import from Shlink

Point `SQLITE_PATH` or `DATABASE_URL` at a separate ZipTwig database. Set `DEFAULT_ORIGIN` to the public origin of your short links. If any short code contains `/`, set `MULTI_SEGMENT_SLUGS_ENABLED=true` on the ZipTwig server.

Run `./dist/ziptwig short-url:import shlink`. Choose whether to copy linked and orphan visits, then enter the source instance’s HTTPS base URL **without** `/rest/v3` and a Shlink API key with access to all the data you want to migrate. Use the private source address if the public name already points to ZipTwig. Plain HTTP is accepted only on loopback.

Pause writes and traffic to Shlink during the final import so the pages stay consistent. Rerunning the command adds new links, refreshes redirect rules and resumes visit history. It doesn’t overwrite existing link metadata or propagate deletions. Import visits to preserve progress toward visit limits. Review skipped links and conflicts, then compare visit totals and test redirects before switching traffic.

For an [extended Shlink migration](docs/guide/migration.md), run `./dist/ziptwig short-url:import shlink --extended`. You can import per-domain redirects over HTTP. Copying API keys, permissions and link ownership also requires a trusted, read-only Shlink database snapshot or connection. Use a separate ZipTwig administrator key. Global redirect defaults and other server settings remain deployment configuration.

## Choose a deployment

| Target | Runtime | Durable storage |
| --- | --- | --- |
| Cloudflare Workers | V8 JavaScript module | D1 |
| Standalone, Docker or Podman | Self-contained Bun executable | SQLite volume or PostgreSQL |
| AWS Lambda | Same executable with Lambda Web Adapter | External PostgreSQL |
| Vercel | Managed Bun 1.4.x | External PostgreSQL |

Use a public HTTPS `DEFAULT_ORIGIN` without a path. Preserve the request host at your reverse proxy, allowlist the domains you serve, strip untrusted `CF-Connecting-IP` headers and avoid caching tracked redirects. Route each additional short domain to the same deployment. Adding a domain through the API does not configure DNS or TLS.

### Cloudflare Workers and D1

The Worker uses native Fetch, Web Crypto and D1 bindings. Bun bundles the TypeScript entry point as ESM, not a Linux executable. This avoids a Wasm boundary for the HTTP and database calls; it is not a claim that one language is fastest for every workload.

1. Set `CLOUDFLARE_ACCOUNT_ID`, an account-scoped `CLOUDFLARE_API_TOKEN` with D1 and Workers Scripts edit permissions, `API_KEY` and `DEFAULT_ORIGIN`. Choose an unused `WORKER_NAME` (default `ziptwig`). See [.env.example](.env.example). Keep deployment credentials out of runtime settings.
2. **These commands change your account.** Run `bun run db:create` once. Export the returned `D1_DATABASE_ID`, then run `bun run migrate`. For an existing ZipTwig database, skip creation. Run one migrator at a time.
3. Run `bun run deploy`. This replaces the named Worker and its bindings via the Cloudflare API. The uploader checks the schema first, binds D1 as `DB` and sets the API key as a secret. It does not create routes.
4. Attach the [Worker Custom Domain](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/) in Cloudflare. Check health, creation, redirect and reporting with a disposable slug before migrating traffic. No external database, queue or application server is required.

D1 serializes writes per database. Tracked redirects write a visit before responding. Monitor [D1 limits](https://developers.cloudflare.com/d1/platform/limits/), especially database size, query count and row size. Paginate reports rather than fetching all traffic at once.

### Docker Compose and Podman

Use Compose v2.24.4 or newer. Export `API_KEY` and `DEFAULT_ORIGIN` as above. Pick **one** configuration. Both bind to `127.0.0.1:8787` and store data in named volumes.

```sh
# SQLite, one application instance
docker compose up --build -d --wait

# Alternatively, PostgreSQL 18. Set POSTGRES_PASSWORD once and retain it.
export POSTGRES_PASSWORD="$(openssl rand -hex 32)"
docker compose -f compose.yaml -f compose.postgres.yaml up --build -d --wait
```

The PostgreSQL override removes the SQLite mount and runs a one-shot migration before starting the service. It does not publish the database port. Use the same `-f` options when stopping or upgrading. `down` keeps volumes; `down -v` **deletes data**. Switching databases does not copy existing records. Optional application settings go in `.env.runtime`, not in a file containing deployment credentials.

One [Dockerfile](Dockerfile) builds both container targets. The final [distroless](https://github.com/GoogleContainerTools/distroless) image runs as `65532:65532` and contains the compiled server, not a shell or the Bun CLI. Give this UID write access when using a bind mount. The health check executes `ziptwig health` directly.

```sh
# Podman on Linux or a running Podman machine. Preserve HEALTHCHECK.
podman build --format docker -t localhost/ziptwig:local .
podman run -d --name ziptwig -p 127.0.0.1:8787:8080 \
  -e API_KEY -e DEFAULT_ORIGIN -v ziptwig-data:/var/lib/ziptwig localhost/ziptwig:local
podman healthcheck run ziptwig
```

For an already published image, set `ZIPTWIG_IMAGE` to its full versioned reference, pull it first, then use `up --no-build` with the selected Compose files. Do not assume a `latest` tag exists.

### PostgreSQL, AWS Lambda and Vercel

Set `DATABASE_URL` to a PostgreSQL connection string with TLS for remote hosts. Use a provider pooler where appropriate and size `PG_POOL_SIZE` against the maximum concurrent instance count (default 2 connections per hosted instance, 8 elsewhere). Run `./dist/ziptwig migrate:pg` or `bun run migrate:pg` from a trusted host before starting any instances. The migration is transactional and safe to replay. Serverless instances reject missing PostgreSQL configuration instead of using ephemeral SQLite.

- **AWS Lambda:** Build on a matching Linux architecture with `docker buildx build --target lambda --platform linux/arm64 --provenance=false --load -t ziptwig:lambda .` Use `linux/amd64` for x86-64. Publish that single-architecture image to private ECR in the function's region and select the same function architecture. The image includes the [Lambda Web Adapter](https://github.com/awslabs/aws-lambda-web-adapter) on port 8080. Set `API_KEY`, `DEFAULT_ORIGIN` and `DATABASE_URL`. Give the function network access to PostgreSQL and route the entire public path through a Function URL or API Gateway. Configure the ingress to preserve paths and handle public redirects without exposing management credentials.
- **Vercel:** Import the project root using the [Bun preset](https://vercel.com/docs/functions/runtimes/bun) and [vercel.json](vercel.json). Set the same three variables independently for each environment. Use separate databases for previews. The preset detects `server.ts` and calls the managed Bun runtime, not the native executable. Do not set a static output directory.

The stable [single-file build](https://bun.com/docs/compiler/executables) embeds Bun, dependencies and migrations. It needs no separate runtime installation. The `base-nossl-debian13:nonroot` image supplies glibc and CA certificates; Bun provides TLS. Workers and Vercel use their own execution formats.

### Configuration, privacy and recovery

See [runtime settings](src/runtime/settings.ts) for exact defaults. Set switches to `true` or `false`. `DISABLE_TRACKING` stops counting visits; `DISABLE_REFERRER_TRACKING`, `DISABLE_UA_TRACKING` and `DISABLE_IP_TRACKING` suppress individual fields without suppressing the count. Visited and destination URLs may still contain personal information. Restrict report access, define retention and review proxy logs. Never treat a redirect rule as access control.

- Set `BASE_PATH=/go` to mount the entire service at `/go`, including `/go/rest/health` and `/go/robots.txt`. Keep `DEFAULT_ORIGIN` free of paths. Forward the prefix unchanged. For Lambda, also set `AWS_LWA_READINESS_CHECK_PATH=/go/rest/health`.
- `REDIRECT_EXTRA_PATH_MODE` defaults to `default` (exact links). Set `append` to add an unmatched suffix to the destination path or `ignore` to discard it. Exact links take priority. For `301` and `308`, `REDIRECT_CACHE_VISIBILITY` is `private` by default and `REDIRECT_CACHE_LIFETIME` is 30 seconds. Use `public` only for redirects that are safe to share between visitors. Caches can bypass visit counting, rules and limits.
- `ROBOTS_USER_AGENTS` accepts a comma-separated list (default `*`). `ROBOTS_ALLOW_ALL_SHORT_URLS=true` allows crawling regardless of a link's crawlable flag. Robots directives do not enforce access control.
- Set `CORS_ALLOW_ORIGIN` to a comma-separated list of exact browser origins before enabling `CORS_ALLOW_CREDENTIALS=true`. Neither `*` (the default) nor `<origin>` (reflect a web origin) permits credentials. `CORS_MAX_AGE` controls preflight caching in seconds (default 3600).
- `TIMEZONE` defaults to `UTC`. An IANA name such as `Europe/Warsaw` changes the calendar for local dates, filters and responses, not the instants stored. Use explicit offsets during daylight-saving overlaps. ZipTwig preserves the second occurrence on reload even when the reference loses it.

`API_KEY` remains the administrator credential. To add credentials, store `API_KEYS` as a JSON array in a secret. For example, generate a restricted key for a writer:

```sh
export API_KEYS="[{\"name\":\"writer\",\"key\":\"$(openssl rand -hex 32)\",\"authorOnly\":true,\"noOrphanVisits\":true}]"
```

Each entry needs a unique `name` and a unique `key` of at least 32 printable ASCII characters without spaces. Keep the name stable when rotating a key: it identifies the author of stored links. Never reassign it to another user. `authorOnly` limits access to that author's links. `domain` forces creation on one custom domain and limits access to that domain; pass `?domain=…` when reading or editing its links. **Neither restriction hides orphan visits** unless you also set `noOrphanVisits`. Omit all restrictions only for administrators. Use `enabled: false` to revoke access or `expiresAt` with an ISO timestamp and timezone to expire it. Restart or redeploy after changing secrets.

Automatic titles are off by default. To enable them, set `AUTO_RESOLVE_TITLES=true` and list trusted public origins in `TITLE_ALLOWED_ORIGINS`, for example `https://docs.example.org,https://www.example.org`. Every redirect must pass the same checks. Native servers connect to a vetted public address without a second DNS lookup. Workers rely on [Cloudflare’s outbound IP protections](https://developers.cloudflare.com/workers/runtime-apis/fetch/#outbound-fetch-ip-protections). For local tests only, native servers accept an explicitly listed loopback literal with `TITLE_ALLOW_LOOPBACK=true`. Leave this unset in production.

The resolver reads at most 64 KiB within three seconds and allows eight concurrent lookups per process or isolate. If a lookup fails or the limit is reached, the link is still saved. Unlike Shlink, ZipTwig ignores apparent titles inside comments and scripts and recognizes a Unicode byte-order mark without a declared charset.

Workers use Cloudflare’s connecting address and location metadata. Standalone servers use the socket peer for IP rules and GeoIP. **If you previously relied on `CF-Connecting-IP`, set `TRUST_CF_CONNECTING_IP=true` only behind a proxy that overwrites that header and blocks direct access to the server.** Otherwise visitors can supply their own address. For local GeoIP, mount a city MMDB read-only, set `GEOLITE_DB_PATH` and restart after updates.

Set `DISABLE_TRACKING_FROM` to a comma-separated list of addresses, CIDRs or IPv4 wildcards, for example `192.0.2.7,198.51.*.4,2001:db8::/64`. Matching visitors can still follow links, but their requests do not create visits, trigger notifications or count toward a visit limit. With `DISABLE_IP_TRACKING=true`, visits still count and `visitLocation` is `null`.

`visit:locate` uses stored addresses. By default ZipTwig masks the last IPv4 octet, preserves `127.0.0.1` and discards native IPv6 addresses. `ANONYMIZE_REMOTE_ADDR=false` stores full addresses. `DISABLE_IP_TRACKING=true` prevents address storage. Neither setting changes existing records. Treat console output as sensitive: the command prints each address it processes. Use `--retry` to revisit empty locations and `--retry --all` to replace existing locations after confirmation. The migration cannot recover addresses from earlier releases.

Mercure is optional. Set `MERCURE_PUBLIC_HUB_URL` to the HTTPS hub base without `/.well-known/mercure`, `MERCURE_JWT_SECRET` to a distinct strong shared secret and `MERCURE_VERSION` to `legacy` or `stable`. Use a dedicated hub. ZipTwig marks publications private, but an unrestricted subscriber can read every topic. A visit topic identifies only the slug, so it cannot distinguish owners or domains. Restricted keys receive `403` rather than a token. Publication is best effort. Without a hub, the information endpoint returns the upstream `501` problem.

If publication uses a private address, set `MERCURE_INTERNAL_HUB_URL` to its HTTPS base. Subscribers still see the public URL. `REAL_TIME_UPDATES_TOPICS` selects a comma-separated subset of `NEW_SHORT_URL`, `NEW_VISIT`, `NEW_SHORT_URL_VISIT` and `NEW_ORPHAN_VISIT`. By default all four are published. Topic selection does not narrow subscription grants.

Back up before migrations. Use D1 Time Travel or an export, a consistent SQLite backup including pending WAL writes, or PostgreSQL backups. Verify restores separately. To roll back, restore the previous Worker version or application image and traffic routing. If schemas are incompatible, restore a snapshot into a separate database before repointing the service. Keep the original data until after verification.

## Compatibility boundaries

The reference is [Shlink's published specification](https://github.com/getshlink/shlink-open-api-specs) and its 5.2.1 server. The comparison exercises v1, v2 and v3, public endpoints, restricted and expired keys, and unauthenticated requests. The main matrix disables Shlink's automatic titles and sets its deletion threshold to 15 visits. Separate checks exercise the stock defaults. Shlink normally resolves titles and permits deletion at 15 visits. ZipTwig disables title lookup and protects active links. An explicitly empty `DELETE_SHORT_URL_THRESHOLD` disables that protection. The [exception register](contract/exceptions.json) lists deliberate differences, affected operations and regression checks. Entries never suppress comparison failures.

- `/rest/health` reports ZipTwig’s version separately from the supported Shlink version. Clients that check `version` alone may disable features. Health links and problem types use the planned `https://ziptwig.dev` site. REST route versions remain unchanged.
- The native CLI uses ZipTwig’s schema. Never attach a Shlink database. Console-managed keys keep ownership across renames. Reusing a deleted key’s name does not grant access to its links. Environment keys still identify authors by name. `api-key:initial` validates the secret and never uses it as a display name.
- Console errors use native diagnostics rather than PHP file names and stack traces. Shell completion targets `ziptwig`. Its debug log records suggestions, not command arguments.
- Hostnames and default ports share one canonical identity. ZipTwig preserves non-default ports and rejects ambiguous authorities, executable script URLs and data URLs. Request bodies are limited to 2,000,000 bytes and 511 levels of JSON nesting.
- Link and tag searches support SQL `LIKE` wildcards (`%` and `_`). SQLite and D1 fold ASCII case; PostgreSQL uses its own case-sensitive matching. A link search for `0` disables the search filter; a tag search for `0` does not. PostgreSQL sorts link text using the database locale without changing slug identity. Page order can differ between locales.
- Dates support named time zones, ISO weeks and relative calendar expressions. The parser accepts up to 512 characters, not the full PHP date grammar. Prefer ISO 8601 timestamps with an explicit offset.
- Single-step shortening requires exactly one scalar `apiKey`. Duplicates, bracketed keys, leading spaces and NUL suffixes return `401` so proxies and the API cannot choose different credentials. Form bodies accept up to 1,000 fields and 64 bracket levels. File uploads are not supported.
- GeoIP results depend on the provider and database. Browser rules inspect the first 2,048 characters of the user agent. Bot detection uses the [Crawler Detect patterns](src/domain/visits/crawler-patterns.ts) pinned to the reference release and inspects up to 8,192 bytes. Classifications can differ for unusual or longer headers.
- Indexed redirect rules retain input order in the write response. Reads and redirects use priority order. ZipTwig evaluates IPv6 rules instead of returning the `500` observed on Shlink 5.2.1.
- Titles stop at the last complete UTF-8 character within 512 bytes. When that limit splits a character, the reference can return `500` on write. SQLite then fails to read the link; PostgreSQL keeps the previous title. ZipTwig keeps the readable prefix.
- Only `GET` and `HEAD` resolve a short link. Suffixes stay inside the mount, and fallback redirects cannot forward request bodies from other methods. Requests outside the mount return `404` without tracking.
- Health requires both connectivity and a usable default domain. A reachable but uninitialized database is not ready to serve traffic.
- Concurrent creates cannot claim the same custom slug twice. Equivalent `findIfExists` requests reuse a link, and only one request can consume its final visit. Parallel Shlink workers on PostgreSQL can admit both requests in these races. Concurrent edits can also return stale snapshots on Shlink even when both changes persist.

## Verification and contribution

Run `bun run test:unit` for isolated rules, `bun run test:component` for use cases with controlled dependencies, `bun run test:integration` for adapters and HTTP with SQLite, and `bun run test:e2e` for process-level checks. Database and HTTP comparisons live under `test/integration`; deployment, SDK and browser journeys live under `test/e2e`. They require external fixtures and run only through the commands below. Shared fixtures and contract validators live in `test/support`.

```sh
bun run check
bun test --coverage
bun run test:worker
docker pull shlinkio/shlink:5.2.1@sha256:541d6ac3d3465e82588b716a48b3aa0d43ae5fec7c8b01ec78e8b185bef651f1
docker pull postgres:18-alpine
bun run compare
```

`check` runs TypeScript, Biome, strict OpenSpec validation and contract checks. `test:worker` exercises the production bundle on local workerd with experimental native D1. `compare` requires a local Docker socket. It compares all three ZipTwig backends against Shlink on SQLite, then compares PostgreSQL against Shlink on PostgreSQL. It checks status, media type, redirect location, selected headers, response bodies and pixel bytes. It validates timestamps and generated codes before normalization. Database-specific checks cover searches, sorted pages, concurrent mutations and final visits.

The CLI comparison checks exit status, stdout and stderr against Shlink 5.2.1. It covers help and invalid options for every command, list formats, completion, prompts and a sequence of link and tag changes. To run it separately after `bun run build`, use `ZIPTWIG_MATRIX=1 bun --no-env-file test ./test/e2e/reference.test.ts -t 'Shlink CLI'`.

The full PostgreSQL comparison uses 130 links per profile to check pagination with libc and Swedish ICU sorting. It checks read-committed visibility during writes and rollbacks, keeps a repeatable-read snapshot open across an API update, and compares mixed reads, creates, edits and deletes. This tests transaction visibility, not throughput.

In the reference, a worker sometimes retained a file lock after creating a custom domain and blocked later creates. The shared workload repeats creates on the default domain. A separate ZipTwig check creates six links concurrently in one new custom domain.

Each database comparison runs two seeds. Each seed generates 2,048 valid, malformed and boundary requests, then runs 160 commands against five link slots. Checks cover persisted links, redirect rules, visit counts and restricted list visibility. The runner tries to reduce a differing generated response to a smaller input on fresh databases, with at most 16 attempts. A state-dependent failure may require the whole sequence. To replay it, set `ZIPTWIG_SEED` to the initial unsigned 32-bit integer, for example `ZIPTWIG_SEED=521 bun run compare`. The default is `521`. The runner derives the second seed from the first. Neither controls credentials.

For the full comparison, use OpenSSL, `unzip` and sandboxed Chrome (or set `CHROME_EXECUTABLE_PATH`). After pulling Shlink and PostgreSQL as above, run:

```sh
docker pull dunglas/mercure:v1.1.9@sha256:c897b2a65b8069a0fdd1c2c6b28da3fc027bf161fa32caafb07ce77514d9d30b
docker pull docker.io/oven/bun@sha256:87bb0c95059d336a4f0eeb75385e4035a6027e7323ac0d91587c2fa83e44123d
mkdir -p .local
client=shlink-web-client_4.9.1_dist.zip
curl -fsSL -o ".local/$client" "https://github.com/getshlink/shlink-web-client/releases/download/v4.9.1/$client"
ZIPTWIG_WEB_CLIENT=".local/$client" bun run test:e2e:external
```

`test:e2e:external` builds both targets and runs the database matrix alongside named tests for outages and recovery, title and deletion policies, mounted paths, CORS, redirects, robots and calendar settings. Sixteen profiles cover 216 pairs of settings. Three more combine tracking, privacy and fallback policies. Browser, bot, date and geographic samples use disposable servers and a shared MaxMind test database. The tests verify Web Client and MaxMind downloads by SHA-256. No production credentials are needed.

The official Web Client runs against a separate API origin in sandboxed Chrome. Supply the 4.9.1 archive as shown above. The runner also downloads and verifies 4.9.0 and 4.8.1. Each version exercises link management, redirect rules, tags, domains, analytics, restricted access and live updates. The 4.9 clients use stable Mercure. Version 4.8.1 uses the legacy protocol and sends its token in the query string. Keep query strings out of proxy logs. A local relay streams events from the test hub on the client's origin. Separate checks use two API processes sharing a database and one hub. This does not test replication between hubs.

The SDK checks download integrity-pinned npm packages without running install hooks. A non-root Bun container runs `shlink-client@1.0.1` and `shlink.ts@1.0.2` without external networking. A relay allows only fixture requests. The `shlink.ts` update helper forces URL validation and its delete helper sends `domain=null`, which both servers reject for default-domain links. The checks use the SDK's lower-level request method for offline updates and successful deletion.

The local proxy check exercises a mounted API, overwrites spoofed forwarding headers and verifies IP-based redirects with and without proxy trust. It starts the executable with Lambda settings, then starts the Bun source with Vercel settings and verifies that PostgreSQL retained the visit. These are local startup checks, not tests of either provider's infrastructure.

`bun run compare:upstream` checks the latest Shlink release and the published OpenAPI digest against the reviewed pins. Weekly and manually dispatched CI runs repeat the full comparison and check upstream drift. They do not update pins or publish images.

Both comparisons write `.local/contract-coverage.json`. The database matrix validates each server's raw responses independently before normalization. [Reviewed discrepancies](contract/drift.json) include undeclared invalid fields, indexed tags returned as objects, Mercure's `token` instead of `jwt`, health reports served as `application/health+json` and XML errors. New, missing or asymmetric discrepancies fail the comparison. Health coverage counts the two explicit responses: `200` for a ready service and `503` for a failed database probe.

Follow [CONTRIBUTING.md](CONTRIBUTING.md), [AGENTS.md](AGENTS.md) and the [Shlink API specification](openspec/specs/shlink-api/spec.md). Start behavioral changes with a scenario and a failing test. Write application code, scripts and tests in strict TypeScript. Keep domain logic and use cases independent of HTTP and Drizzle adapters. Use Bun and the committed lockfile.

## Release a version

[GitHub Actions](.github/workflows/ci.yml) tests the server and CLI on native Linux and macOS runners for AMD64 and ARM64. Protect `v*` tags and restrict who can push them. After merging a version update, push the matching `vX.Y.Z` tag, or `vX.Y.Z-rc.1` for a prerelease. Only tag pushes can publish. The release job uses `GITHUB_TOKEN` with repository contents and package write access.

After verification, the workflow creates a draft GitHub Release with four archives and `SHA256SUMS`, publishes the tested Linux images as one multi-architecture GHCR tag, then publishes the release. Only a published stable release updates the Docker `latest` tag. If publication fails, inspect the draft and registry before retrying. Do not reuse a published version.

Check repository and package visibility separately. Private repositories use the account’s [Actions allowance](https://docs.github.com/en/billing/concepts/product-billing/github-actions). Verify downloads and image pulls with the intended access level before announcing a release.

ZipTwig uses the [MIT license](LICENSE). The upstream contract retains its [own license](contract/LICENSE). See the [security policy](SECURITY.md) and [Code of Conduct](CODE_OF_CONDUCT.md).
