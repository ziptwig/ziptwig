---
name: ziptwig-server
description: Install, configure, deploy, and troubleshoot ZipTwig servers. Use for native runtime flags, installer and env-var:read, database schema and readiness, tracking or ingress policy, and Docker, Podman, Cloudflare Workers, Lambda, or Vercel deployments.
---

# Operate a ZipTwig server

Identify the release, environment, database or volume, public hostname and mount path first. Check non-secret settings and health before changing anything. Get explicit owner approval for production schema changes, restarts or cutover, cloud resource changes, secret changes, telemetry exports, or destructive recovery. Name the exact target and backup or rollback plan. Keep credentials and signed URLs out of arguments, output, logs, and version control; inject them via a secret manager, private files, or a protected process environment.

## Start and configure the native server

Start with the [Docker image](https://ziptwig.org/deploy/containers) or use the [verified standalone binary](https://ziptwig.org/guide/getting-started#standalone-binary). Both include the server and CLI and need no Bun installation. Inject a stable random `API_KEY` (at least 32 printable ASCII characters without spaces), unless the native database already has a managed key. The Worker uploader and supplied Compose stack require `API_KEY`.

For Docker, run `docker build -t ziptwig:local .` from the checkout and set `image=ziptwig:local`, or set `image` to a pinned release. This SQLite example mounts a private configuration file readable by UID 65532 and keeps the database in a named volume. Pass runtime flags after the image name.

```sh
docker run --rm "$image" --runtime-help
docker run -d --name ziptwig -p 127.0.0.1:8788:8080 -e API_KEY \
  -v ziptwig-data:/var/lib/ziptwig -v /private/ziptwig.json:/private/ziptwig.json:ro \
  -e BASE_PATH=/go -e DEFAULT_ORIGIN=https://go.example.org -e ZIPTWIG_CONFIG=/private/ziptwig.json "$image"
```

Alternatively, run the standalone executable unprivileged with a fixed working directory and persistent storage. Its default listener is `127.0.0.1:8787`.

```sh
./ziptwig --runtime-help
./ziptwig --config /private/ziptwig.json --port 8788 --default-origin https://go.example.org --base-path /go
```

- Native flags go **before** the command (`--name value` or `--name=value`, with explicit `true` or `false`); command options go after it. Use `list --short --format=json` and `help <command>` for catalog commands; native operations do not appear in that catalog.
- Precedence is **flags → exported variables → private JSON file (`--config` or `ZIPTWIG_CONFIG`) → defaults**. The compiled executable does not load `.env` or search for a JSON file. Restart native processes or recreate containers to apply changes. Use [Configuration](https://ziptwig.org/deploy/configuration) for the full settings list and runtime differences.
- Without `DATABASE_URL`, the native binary opens or initializes `.local/ziptwig.sqlite`. Use an absolute `--sqlite-path` on a writable persistent directory for SQLite; this flag overrides a configured network database. If you meant to use an existing database, verify its location and access; do not start on a fresh SQLite fallback when a database secret or volume is missing.
- Set a path-free public `--default-origin` and a separate `--base-path` if needed. Bind with `--host` and `--port`; the public origin does not set the bind address. `--timezone` takes an IANA zone for local parsing and report display; it does not change stored instants.

### Installer and environment inspection

Run `docker run --rm "$image" installer` or `./ziptwig installer` for installer help. `install`, `update`, and `set-option` need `--config <private file>` before `installer` and an interactive terminal. Use a protected directory outside the web root and source tree. Scope the wizard to SQLite or PostgreSQL; for other engines use private `DATABASE_URL` and the matching schema command.

For Docker, mount a writable directory instead of a read-only file for setup. For example, run `docker run --rm -it -v ziptwig-data:/var/lib/ziptwig "$image" --config /var/lib/ziptwig/ziptwig.json installer install` for SQLite. Select a database path under `/var/lib/ziptwig` and reuse that volume and configuration path at startup. For standalone setup, run `./ziptwig --config /private/ziptwig.json installer install`.

| Action | Use it to |
| --- | --- |
| `installer install` | Set up a new configuration. Choose a SQLite path or provision PostgreSQL and securely inject `DATABASE_URL` first. The wizard asks for the origin, storage, tracking preference and time zone. It refuses to overwrite an existing file. |
| `installer update` | Import a previous **ZipTwig JSON** file, preserving its key and database settings. It is not a Shlink import and does not copy data. |
| `installer set-option` | List editable names and change one saved setting. For secret options, inject the named environment variable before opening the wizard; do not paste into a visible prompt. Changing storage selects a different database, not a transfer. |
| `installer init --skip-download-geolite` | Initialize or migrate the selected database without a TTY, using the file or environment. Omit the option to allow a configured GeoLite download. Add `--initial-api-key` only for an explicitly requested **new** managed administrator key; it prints the secret once, so leave this to a private operator terminal, not captured automation. |

The interactive wizard defaults to no at its confirmation prompt. Verify the target before answering: it initializes the database and can download GeoLite **before** saving the `0600` JSON file. If it fails, do not assume the schema is unchanged. Check the target, database privileges, download settings and file permissions privately. The config must be a regular, non-symlink file with no group or other permissions. Pass it explicitly to subsequent commands without dumping its contents.

For Docker, run `docker exec ziptwig /usr/local/bin/ziptwig env-var:read TIMEZONE --no-interaction`. Add `-it` after `exec` for interactive selection.

Use `./ziptwig env-var:read TIMEZONE --no-interaction` for a known **non-secret** Shlink setting, or omit the name for interactive selection. It reads the pinned Shlink 5.2.1 namespace in the current process, not the live server or arbitrary host variables. It can print secrets verbatim, consult `<NAME>_FILE` and report Shlink defaults (for example `AUTO_RESOLVE_TITLES=true`, while ZipTwig defaults to `false`). An unsupported name fails (exit `255` without interaction). Native settings do not have a general `_FILE` mechanism; `POSTGRES_PASSWORD_FILE` is a specific native exception that replaces the password in a configured PostgreSQL URL. Inspect effective runtime configuration at the service or deployment, not through this compatibility command.

## Apply runtime policy

- **Ingress and visitor address:** Terminate TLS at a trusted ingress, restrict allowed hostnames and block direct public access to the listener. Preserve the requested host, path (including `BASE_PATH`) and query. Native requests use the socket peer by default. Use `--trust-cf-connecting-ip=true` only when ingress always overwrites `CF-Connecting-IP` with a verified address and cannot be bypassed. For Cloudflare location headers on Bun, also require the proxy to replace or strip all visitor-location headers; see [proxy trust](https://ziptwig.org/guide/security#put-the-server-behind-a-reverse-proxy). Workers use Cloudflare metadata.
- **Collection:** Use `--disable-tracking=true` to stop new visit recording, `--track-orphan-visits=false` to stop only unattributed requests, `--disable-track-param=no_track` to opt out when the query key is present, or `--disable-tracking-from='192.0.2.0/24,198.51.*.4'` for address exclusions. Skipped visits do not consume `maxVisits`.
- **Privacy:** Set `--disable-referrer-tracking`, `--disable-ua-tracking` or `--disable-ip-tracking` to `true` to suppress individual fields without stopping counts. By default `--anonymize-remote-addr=true` masks the last IPv4 octet (except `127.0.0.1`) and discards native IPv6 addresses. Changes do not erase history; URLs and query strings can still contain personal data.
- **Codes:** `--default-short-codes-length` defaults to 5 (minimum 4). `--short-url-mode=loose` lowercases ASCII capitals in new custom codes; the default is `strict`. Enable `--multi-segment-slugs-enabled=true` for slashes within codes and `--short-url-trailing-slash=true` to accept a trailing slash. Check for collisions before changing live routing.
- **Redirects:** Leave `--redirect-status-code=302` for links that can change; `307` is also supported. For `301` and `308`, the defaults are `--redirect-cache-visibility=private` and `--redirect-cache-lifetime=30` seconds. Cached redirects can bypass rules, counts and limits. Bypass shared proxy caching for tracked redirects, pixels and authenticated responses. `--redirect-extra-path-mode=default` requires an exact match; `append` adds unmatched path segments to the destination and `ignore` discards them.
- **Fallbacks and safeguards:** Domain fallbacks override `--default-base-url-redirect`, `--default-invalid-short-url-redirect` and `--default-regular-404-redirect`; they do not provision DNS or TLS. The default `--delete-short-url-threshold=15` protects individual links at 15 visits and above. An empty `DELETE_SHORT_URL_THRESHOLD` disables the safeguard; do not use it to bypass a protected deletion.
- **Crawlers:** `--robots-user-agents` takes a comma-separated list (default `*`). `--robots-allow-all-short-urls=true` allows crawling regardless of each link's `crawlable` flag. Neither setting restricts access.
- **Browser and outbound policy:** Restrict `--cors-allow-origin` to exact UI origins; neither `*` nor `<origin>` works with `--cors-allow-credentials=true`. `--cors-max-age` sets preflight cache seconds. CORS is not authentication. Keep title fetching off unless needed; enable `--auto-resolve-titles=true` with specific trusted `--title-allowed-origins`. Never use `TITLE_ALLOW_LOOPBACK` outside isolated native testing.
- **Integrations:** Choose what data may leave the server before configuring a destination. Mercure needs `MERCURE_PUBLIC_HUB_URL` and a separate `MERCURE_JWT_SECRET`; Redis Pub/Sub and RabbitMQ are native broker options, not Worker bindings. For Bun live Matomo exports, both `MATOMO_ENABLED` and `MATOMO_LIVE_ENABLED` must be `true`; set an HTTPS `MATOMO_BASE_URL`, `MATOMO_SITE_ID` and private `MATOMO_API_TOKEN`. `MATOMO_ENABLED` alone allows the historical CLI export, which is not deduplicated against live delivery. Use `ziptwig-visits` for GeoLite, reports, Matomo history and event delivery; use `ziptwig-cli` for the distinct Redis query cache and per-link or domain changes.

## Apply schema changes to the intended database

Before changing an existing schema, take a consistent private backup and verify a recovery target. Provision network databases first, then migrate before allowing application traffic. Inject `DATABASE_URL` securely, verify the engine, use TLS with a trusted certificate for remote databases and separate schema permissions from runtime access where possible.

Budget connections across all replicas. Native `--pg-pool-size`, `--mssql-pool-size` and `--mysql-pool-size` default to 8 per standalone process. Lower the relevant limit if the total would crowd out other clients.

For Docker, run `docker run --rm -e DATABASE_URL "$image" migrate:pg` with the private connection variable already exported. Substitute `migrate:mssql` or `migrate:mysql` for the other engines. Use a network that can reach the database. The table shows the standalone commands.

| Storage | Schema operation |
| --- | --- |
| Native SQLite | Opening the database applies pending migrations automatically, including on startup or ordinary CLI access. Use one instance on persistent local storage, with a writable database directory for WAL files. |
| Native PostgreSQL | `./ziptwig migrate:pg` with a PostgreSQL `DATABASE_URL`. |
| Native SQL Server | `./ziptwig migrate:mssql` with an `mssql://` `DATABASE_URL`. |
| Native MySQL or MariaDB | `./ziptwig migrate:mysql` with a `mysql://` or `mariadb://` `DATABASE_URL`. Pause writers, preserve triggers and their definers in backups, and correct the error before rerunning a partial migration (DDL is not transactional). |
| Worker D1 | Use the project’s cloud scripts below, not the native executable. |

Native `db:create` initializes ZipTwig tables in the selected store, not a database server; it can report that the schema already exists. `db:migrate` applies pending schema. Neither is a dry run: even `db:create` opens and migrates an existing SQLite file. If using Redis maintenance locks, use a common connection and namespace across processes sharing the database. On contention or a lost lease, check that the original operation has stopped and inspect the schema before retrying. Do not equate any schema command with data import or an engine major-version upgrade. For a Shlink move, use `ziptwig-import` and a separate ZipTwig database.

## Choose the deployment path

**Docker or Podman:** Pin the [released image](https://github.com/ziptwig/ziptwig/releases) by version or digest. Set `image` to that reference and inject `API_KEY` and `DEFAULT_ORIGIN` privately. For one SQLite instance:

```sh
docker run -d --name ziptwig -p 127.0.0.1:8787:8080 \
  -e API_KEY -e DEFAULT_ORIGIN -v ziptwig-data:/var/lib/ziptwig "$image"
docker exec ziptwig /usr/local/bin/ziptwig health
```

With Podman, use `podman run` and `podman healthcheck run ziptwig`. The image has no shell or Bun CLI, and runs as `65532:65532`; ensure bind mounts are writable by that user. Retain the volume across replacements.

**Compose:** From a release checkout, set `ZIPTWIG_IMAGE` to the pinned image and use `docker compose pull app` then `docker compose up --no-build -d --wait`. Keep the same project name and files across operations. The base file uses a named SQLite volume and explicitly clears `DATABASE_URL`, even if `.env.runtime` sets it. Add `-f compose.yaml -f compose.postgres.yaml` to both Compose invocations for bundled PostgreSQL. Inject a stable `POSTGRES_PASSWORD` for the supplied Compose secret; the one-shot `migrate` service must succeed before the app starts. Use custom container configuration for external databases. If startup stalls, inspect `docker compose ps -a` and the `app`, `postgres` and `migrate` logs as applicable; redact before sharing. `down -v` deletes volumes. See the [container guide](https://ziptwig.org/deploy/containers) for backup and PostgreSQL major upgrades.

**Cloudflare Workers + D1:** From the matching release checkout with Bun dependencies installed, verify `CLOUDFLARE_ACCOUNT_ID`, `WORKER_NAME`, and `D1_DATABASE_ID`. Inject `CLOUDFLARE_API_TOKEN` (D1: Edit and Workers Scripts: Edit) and `API_KEY` separately. Only for approved new storage run `bun run db:create`; use the returned UUID as `D1_DATABASE_ID`. Back up existing D1 first and run one `bun run migrate` at a time. `bun run deploy` checks the schema and replaces the Worker and its bindings; provide all intended runtime settings and a path-free HTTPS `DEFAULT_ORIGIN`. It does not configure routes: separately authorize attaching the Custom Domain. The native CLI cannot open D1; use `ziptwig-api` for supported remote operations.

**AWS Lambda and Vercel:** Inject `DATABASE_URL` for external PostgreSQL plus `API_KEY` and public `DEFAULT_ORIGIN`. Migrate first; SQLite is not a fallback. Budget `PG_POOL_SIZE` per instance (default 2 hosted, 8 standalone). Use the [cloud deployment guide](https://ziptwig.org/deploy/cloud) for provider setup:

- **Lambda:** Build the Dockerfile’s `lambda` target for the function’s Linux architecture and publish it to private ECR in the function region. Keep the digest for rollback. Port is `8080`; set `AWS_LWA_READINESS_CHECK_PATH=/go/rest/health` if mounted at `/go`. Route all paths, not only `/rest/*`.
- **Vercel:** Use the repository’s Bun preset and `server.ts`, not the compiled binary or a static output. Keep Preview and Production secrets and databases separate.

## Verify before routing traffic

1. For Docker, run `docker exec ziptwig /usr/local/bin/ziptwig health`. It uses the container’s port 8080 and `BASE_PATH`, just like the image health check. For the standalone example, run `./ziptwig --port 8788 --base-path /go health`. The check probes `127.0.0.1`, bypasses HTTP proxies, and fails on a redirect or non-success response. Use the actual settings, or probe the configured address directly if it does not listen on loopback.
2. Check the public staging route with `curl -sS -i --max-time 10 https://go.example.org/go/rest/health` without credentials. Expect HTTP `200` and `"status":"pass"`; `503` means the database/default domain is not ready. For connection refusal, check the bind address, port and startup logs. For `404` or unexpected HTML, check the mount and ingress route. Check the intended database even if health passes: a fresh, empty SQLite database can also pass.
3. With authorization, create a disposable staging link using `ziptwig-api` or `ziptwig-cli`. Use `HEAD` without following it to verify status and `Location` without consuming a visit. If tracking is enabled, use a controlled `GET` on that link and confirm the expected report change and persistence across a restart. Check DNS, TLS and routing for each public hostname before cutover. Do not probe a live limited link with `GET`.
4. If recovery is needed, keep the old artifact and storage intact. Restore a backup into separate storage and verify with the compatible release first; rolling back an image, Worker or function does not roll back its database. Before any database cutover, pause writes, including tracked redirects, and reconcile writes made after the backup.

Use `ziptwig-keys` for database-managed credentials and [Troubleshooting](https://ziptwig.org/guide/troubleshooting) for startup and ingress diagnosis.
