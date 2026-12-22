---
description: Choose a ZipTwig backend, run the standalone server, and plan migrations and recovery.
---

# Deploy ZipTwig

Choose storage first. Links, domains, redirect rules, tags and visit history live in the database, not in the application artifact. See [Configuration](/deploy/configuration) for environment variables and defaults.

| Target | Storage | When to choose it |
| --- | --- | --- |
| Standalone or [containers](/deploy/containers) | SQLite on a persistent local disk or named volume | One application instance on one host. No separate database server. |
| Standalone or containers | PostgreSQL | Multiple application instances need a shared database, or you already operate PostgreSQL. |
| Standalone or containers | [Microsoft SQL Server 2022](#sql-server-migrations) | You already operate SQL Server and want the native server and CLI to share a database. |
| Standalone or containers | [MySQL 8.4 or MariaDB 11.8](#mysql-and-mariadb-migrations) | You already operate one of these engines and want to share a database across instances. |
| [Cloudflare Workers](/deploy/cloud#cloudflare-workers-and-d1) | D1 | You want a managed Worker and database without a separate application server. |
| [AWS Lambda](/deploy/cloud#aws-lambda) or [Vercel](/deploy/cloud#vercel) | External PostgreSQL | You want hosted compute and a database that persists across function instances. SQLite is not a fallback. |

## Run the standalone server

[Download and verify the standalone binary](/guide/getting-started#standalone-binary) for your operating system and CPU. The executable includes Bun, migrations and the [CLI](/cli/). It reads exported variables, not `.env`. Inject a stable, random `API_KEY` from your secret manager. Replace the example origin with your public HTTPS short-link origin.

```sh
./ziptwig --default-origin https://go.example.com
```

Use the [Docker image](/deploy/containers) if you prefer to run the same server and CLI in a container.

Run the executable as an unprivileged user under a service manager with a fixed working directory. By default it listens on `127.0.0.1:8787` and, with no `DATABASE_URL`, initializes `.local/ziptwig.sqlite`. Pass `--sqlite-path` with an absolute path on persistent local storage if the working directory can change between releases. Make the database directory writable so SQLite can create its journal files. Use `--host` and `--port` only when you need different listener settings.

SQLite applies pending schema migrations when the database opens. [Back up the database](#back-up-and-roll-back) before starting a newer binary or container against it.

### Build from source

Only a source build requires [Bun 1.5.0](https://bun.com/blog/release-notes/bun-v1.5.0). Run these commands from the project root on the target OS and architecture:

```sh
bun install --frozen-lockfile
bun run build
```

Use `./dist/ziptwig` in place of `./ziptwig` in this guide. For a local Docker build, run `docker build -t ziptwig:local .` and use `ziptwig:local` instead of pulling an image. `bun run build` also produces `dist/worker.js` for Cloudflare Workers. The build does not publish either artifact.

### PostgreSQL migrations

To use PostgreSQL, inject `DATABASE_URL` for a dedicated ZipTwig database. For remote databases, use a trusted CA and a hostname-verifying connection string (`sslmode=verify-full`); do not disable certificate checks. Run the migration from a trusted host with schema privileges **before** starting or upgrading application instances:

```sh
./ziptwig migrate:pg
```

From a source checkout with dependencies installed, `bun run migrate:pg` runs the same migration. It is transactional and safe to replay. It initializes or upgrades the ZipTwig schema; it does not transfer records from another database. Keep schema privileges with the migration role where possible and give the runtime role only the access it needs. `PG_POOL_SIZE` defaults to 8 per standalone process and 2 per hosted instance. Budget against the maximum number of instances, leaving room for migrations and other clients.

A PostgreSQL major-version upgrade is a separate operation. For the bundled Compose setup, see [Upgrade from PostgreSQL 18](/deploy/containers#upgrade-from-postgresql-18).

### SQL Server migrations

For a standalone executable or container, provision a dedicated Microsoft SQL Server 2022 database with compatibility level 160. Use SQL authentication and `dbo` as the users’ default schema. Inject `DATABASE_URL` from your secret manager or a protected environment file loaded by your process manager. Do not pass it on the command line. The URL has this format:

```text
mssql://user:password@db.example.org:1433/ziptwig
```

Percent-encode special characters in each credential. Port 1433 is the default. Connections use TLS and check the server certificate. Use a trusted certificate for the database hostname. Only a disposable server at `127.0.0.1` or `[::1]` can use `?trustServerCertificate=true` for a self-signed certificate. No other URL options are accepted.

Back up the database and run the migration with schema privileges before starting or upgrading the application:

```sh
./ziptwig migrate:mssql
```

The command applies pending migrations in a transaction. From a source checkout, use `bun run migrate:mssql`. You can run it again without resetting data. It does not create the database or copy an existing Shlink schema. For normal use, switch to a login with read and write access to the ZipTwig tables and `EXECUTE` permission on `dbo.ziptwig_long_match`. Leave permission to acquire transaction-owned application locks in place.

The native server defaults to eight connections per process. To set a different maximum, start it with a flag such as `./ziptwig --mssql-pool-size=4`. Budget for each replica, concurrent CLI commands and migrations.

### MySQL and MariaDB migrations

For a standalone executable or container, provision a dedicated database on MySQL 8.4 or MariaDB 11.8 with InnoDB. Inject `DATABASE_URL` from your secret manager or a protected environment file loaded by your process manager. Do not pass it on the command line. Use `mysql://USER:PASSWORD@db.example.org:3306/ziptwig?sslmode=verify-full` or the same URL with `mariadb://`. Percent-encode credentials, use a trusted CA and keep certificate verification enabled. For a trusted local MySQL test without TLS, `allowPublicKeyRetrieval=true` permits authentication on `127.0.0.1` or `[::1]` only. Do not use it over a network.

Before starting the server or upgrading, pause writers and take a consistent snapshot that includes triggers. Run the following command with a migration account that can create tables, indexes, foreign keys and triggers and read and write the schema:

```sh
./ziptwig migrate:mysql
```

From source, use `bun run migrate:mysql`. MySQL with binary logging may require a database administrator to install triggers. Keep the trigger definer account and its privileges in place. Do not give the running server administrative privileges. Use a separate account with `SELECT`, `INSERT`, `UPDATE` and `DELETE` on the ZipTwig database for the server and ordinary CLI commands.

The native server defaults to eight connections per process. To set a different maximum, start it with a flag such as `./ziptwig --mysql-pool-size=4`. Budget for each replica, concurrent CLI commands and migrations.

Unlike PostgreSQL, these engines commit schema changes as they run. If installation stops, correct the error and rerun the same migration before serving traffic. To roll back, restore the snapshot and trigger definers to a separate database and use the matching application version. Verify `/rest/health` and a tracked redirect before switching traffic. The migration does not copy data or upgrade the database engine.

## Configure ingress and check readiness

Terminate HTTPS at the ingress and keep the origin listener private. Allowlist the short-link hostnames you serve and preserve the original host, path, and query string. `DEFAULT_ORIGIN` must not contain a path; use `BASE_PATH=/go` to mount the entire app at `/go` and forward that prefix unchanged. Route each additional short domain to the same deployment: setting a domain through the API does not provision DNS or TLS.

Do not cache tracked redirects at the ingress: a cached response skips ZipTwig's rules, visit limits, and counting. Strip untrusted `CF-Connecting-IP` headers. Use `--trust-cf-connecting-ip=true` on a native deployment only if a trusted ingress overwrites the header and clients cannot bypass the ingress. See [Security](/guide/security) for credentials and proxy trust.

Request `/rest/health` (or `/go/rest/health` with the mount). Expect HTTP `200` and `"status":"pass"`; `503` means the database or its default domain is not ready. `./ziptwig health` checks the local listener using `PORT` and `BASE_PATH`. In staging, follow the [getting-started flow](/guide/getting-started) to create a disposable link, check its redirect without following it, and confirm the visit is recorded.

## Move existing links

A schema migration is not a data migration. Changing `DATABASE_URL`, `SQLITE_PATH`, a Compose override, or a D1 binding changes where ZipTwig reads and writes; none copies data. Never attach ZipTwig directly to a Shlink database.

For a same-backend move, restore a consistent database backup to separate storage. For a Shlink move, follow [Migrate from Shlink](/guide/migration) to choose which data to copy into the new ZipTwig database. Without the native CLI, you can recreate links through the [HTTP API](/api/) with explicit slugs, domains, tags, and rules; link creation does not import historical visits or counters. Check author scopes, URL paths, and visit limits before switching traffic.

## Back up and roll back

1. Record the current binary or image version, database target, runtime settings, and ingress routes. Store secret references separately from that record. Before changing the schema, make a dated backup and protect it as sensitive data.
2. For SQLite, use the [online backup API](https://www.sqlite.org/backup.html), or close every database connection and copy the database together with any remaining `-wal` file. Do not copy only a running database's main file. For PostgreSQL, take a provider snapshot or use [`pg_dump`](https://www.postgresql.org/docs/19/app-pgdump.html); keep cluster roles and grants in the recovery plan. For SQL Server, take a full database backup and retain the logins and grants needed to restore access. For MySQL or MariaDB, take a consistent snapshot that includes triggers and preserve the trigger definers. For D1, see [cloud recovery](/deploy/cloud#d1-backup-and-rollback).
3. Restore into separate storage before cutover. Check health, representative links and rules, and report totals with restricted access. For a database move, quiesce writes before the final transfer: tracked redirects write too, so pausing only management API writes is not enough. Keep the source database intact and switch traffic only after validation.
4. If the schema is still compatible, roll back the application artifact and routing without reverting data. If it is not, restore the pre-change backup into separate storage and point the old application at that copy. Retain the post-change database and account for writes made after the backup before reopening traffic. Rolling back code does not rewind the database.
