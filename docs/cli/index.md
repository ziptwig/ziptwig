---
description: Run ZipTwig management commands and look up their arguments, flags and runtime requirements.
---

# CLI reference

The [official binary and Docker image](/guide/getting-started) include the same CLI. With no arguments, the executable **starts the HTTP server**. Use `list` to discover commands and `help` to inspect one of them:

::: code-group

```sh [Standalone]
./ziptwig list
./ziptwig help short-url:create
./ziptwig list --format=json
```

```sh [Docker]
docker exec ziptwig /usr/local/bin/ziptwig list
docker exec ziptwig /usr/local/bin/ziptwig help short-url:create
docker exec ziptwig /usr/local/bin/ziptwig list --format=json
```

:::

For interactive commands, use `docker exec -it`. From a source build, replace `./ziptwig` with `./dist/ziptwig`.

The reference pages are generated from the [Shlink 5.2.1](https://github.com/getshlink/shlink/releases/tag/v5.2.1) command catalog pinned by ZipTwig. The installed binary's `help` is the reference for that build's command syntax. `list --format=json` includes maintenance and internal commands that the normal listing hides.

## Use an AI agent

Install [ZipTwig skills](https://github.com/ziptwig/ziptwig/tree/main/skills) from the project where the agent works. For example, to give Codex instructions for short links, tags and redirects:

```sh
bunx skills add ziptwig/ziptwig --skill ziptwig-cli --agent codex
```

Use `ziptwig-server` for setup and maintenance, `ziptwig-visits` for reports and live updates, `ziptwig-keys` for credentials or `ziptwig-import` for migrations from other shorteners. For scoped access or D1, choose `ziptwig-api` to work through the [HTTP API](/api/) instead of opening the database.

Skills supply instructions, not a binary or credentials. Verify the target database before granting shell access.

## Native runtime flags

Put settings **before** the command. Keep command options after it. Use `--name value` or `--name=value`, with explicit `true` or `false` for switches. Omit the command to start the server.

```sh
./ziptwig --runtime-help
./ziptwig --config "$HOME/ziptwig.json" --port 8788
./ziptwig --config "$HOME/ziptwig.json" short-url:list --show-tags
```

Flags take precedence over exported variables, then the [private installer file](#interactive-setup), then built-in defaults. An explicit `--sqlite-path` selects SQLite even when a network database is configured. Keep passwords, API keys and credential-bearing URLs out of arguments: other processes can see them. The Shlink command catalog does not list these native flags.

## Choose the database first

The CLI opens **ZipTwig's own database directly**. It does not connect through the HTTP API, and it does not use HTTP key scopes. Give shell and database access only to trusted operators. Never point it at a Shlink database; use the [migration guide](/guide/migration) instead.

- **SQLite:** Run in the same working directory as the server or pass `--sqlite-path` with the same absolute path. Without either an explicit path or `DATABASE_URL`, the CLI opens or creates `.local/ziptwig.sqlite` in the current directory.
- **PostgreSQL:** Provision the database and [apply the schema](/deploy/#postgresql-migrations) first. Export the same `DATABASE_URL` as the application. For Lambda or Vercel deployments, run the CLI from a trusted host that can reach the PostgreSQL database.
- **SQL Server:** [Apply the schema](/deploy/#sql-server-migrations) first. Use the same `mssql://` database as the native server for everyday commands. Supply `DATABASE_URL` through a private environment or protected environment file loaded by your process manager, never as an argument.
- **MySQL or MariaDB:** [Apply the schema](/deploy/#mysql-and-mariadb-migrations) first. Use the same `mysql://` or `mariadb://` database as the native server and protect `DATABASE_URL` the same way.
- **Docker Compose:** Run `docker compose exec app /usr/local/bin/ziptwig list`. For PostgreSQL use the same Compose files and project name that started the stack. The image contains the executable but no shell or Bun CLI.
- **Cloudflare Workers and D1:** The standalone CLI cannot open a D1 binding. Use the [HTTP API](/api/) for supported remote operations and the [D1 tooling](/deploy/cloud#cloudflare-workers-and-d1) for schema changes. The HTTP API does not expose every management command.

Match the server’s `--default-origin` and `--base-path` so displayed URLs and default-domain handling agree. The binary never reads `.env` automatically. See [Configuration](/deploy/configuration) for defaults.

## Commands by task

| Task | Reference |
| --- | --- |
| Discover commands, format help or configure shell completion | [Console and global options](/cli/console) |
| Generate, list, rename or revoke database-managed credentials | [API keys](/cli/api-key) |
| Create, edit, resolve, import or delete links and redirect rules | [Short URLs](/cli/short-url) |
| List domains or set fallback redirects | [Domains](/cli/domain) |
| List, rename or delete tags | [Tags](/cli/tag) |
| Export, geolocate or delete visit records | [Visits](/cli/visit) |
| Send historical visits to Matomo | [Integrations](/cli/integration) |
| Initialize or migrate the database schema | [Database maintenance](/cli/db) |
| Inspect supported Shlink environment variables locally | [Environment inspection](/cli/env-var) |

For scripts, use complete command names and `--no-interaction` (`-n`) where supported. This flag can skip confirmation for **destructive commands**; it is not a dry run. Prefer JSON for command discovery and CSV for visit reports rather than parsing tables. Commands that need answers, such as importing files or setting redirect rules, may require a terminal.

## Native executable operations

These are not part of the Shlink command catalog and do not appear in `list`.

| Invocation | Behavior |
| --- | --- |
| `./ziptwig` | [Start the standalone HTTP server](/deploy/#run-the-standalone-server). |
| `./ziptwig health` | Check the local listener at `127.0.0.1` using `PORT` and `BASE_PATH`. Exits successfully only for a successful health response. |
| `./ziptwig migrate:pg` | [Apply schema migrations](/deploy/#postgresql-migrations) to the PostgreSQL database selected by `DATABASE_URL`. This does not copy data. |
| `./ziptwig migrate:mssql` | [Apply schema migrations](/deploy/#sql-server-migrations) to the SQL Server database selected by `DATABASE_URL`. This does not copy data. |
| `./ziptwig migrate:mysql` | [Apply schema migrations](/deploy/#mysql-and-mariadb-migrations) to the MySQL or MariaDB database selected by `DATABASE_URL`. This does not copy data. |
| `./ziptwig installer` | Show the native installation and configuration commands. |

### Interactive setup

The installer supports SQLite and PostgreSQL only. Use `migrate:mssql` for SQL Server or `migrate:mysql` for MySQL and MariaDB.

Choose a new file in a private directory outside the web root and source tree. The wizard asks for the public origin, SQLite file or PostgreSQL connection, tracking preference and time zone. For PostgreSQL, provision an empty database and export `DATABASE_URL` securely before starting. The wizard never asks you to paste secrets into a visible prompt.

```sh
./ziptwig --config "$HOME/ziptwig.json" installer install
./ziptwig --config "$HOME/ziptwig.json"
```

After confirmation, the installer initializes the schema and writes a private JSON file (mode `0600`). It contains a generated administrator `API_KEY` and, for PostgreSQL, the connection string. Protect the file and its backups. Pass the same `--config` path to the server and CLI. `ZIPTWIG_CONFIG` remains available for automated deployments. The binary never searches for this file. Exported variables take precedence, including `DATABASE_URL` over a saved SQLite path.

- `installer update` imports a previous ZipTwig JSON file, not a PHP configuration. It preserves the key and database location. It does not copy data.
- `installer set-option` lists editable names. To change a secret, export the variable first and select its name. Restart the server after saving.
- `installer init` initializes or migrates storage from environment variables or the selected file without a terminal. Add `--skip-download-geolite` to omit the configured download. Add `--initial-api-key` only when you want a **new** database-managed administrator key printed once. Keep that output out of logs.

::: details Command catalog license
<<< ../../contract/CLI-LICENSE{text}
:::
