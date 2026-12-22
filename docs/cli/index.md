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

Install [ZipTwig CLI skills](https://github.com/ziptwig/ziptwig/tree/main/skills) from the project where the agent works. For example, to give Codex instructions for short links, tags and redirects:

```sh
bunx skills add ziptwig/ziptwig --skill ziptwig-cli --agent codex
```

Use `ziptwig-visits` for reports, `ziptwig-keys` for managed credentials or `ziptwig-import` for migrations. The skills supply instructions, not a binary or credentials. Verify the target database before granting shell access. For scoped access or D1, use the [HTTP API](/api/) instead.

## Choose the database first

The CLI opens **ZipTwig's own database directly**. It does not connect through the HTTP API, and it does not use HTTP key scopes. Give shell and database access only to trusted operators. Never point it at a Shlink database; use the [migration guide](/guide/migration) instead.

- **SQLite:** Run in the same working directory as the server or export the same absolute `SQLITE_PATH`. Without either an explicit path or `DATABASE_URL`, the CLI opens or creates `.local/ziptwig.sqlite` in the current directory.
- **PostgreSQL:** Provision the database and [apply the schema](/deploy/#postgresql-migrations) first. Export the same `DATABASE_URL` as the application. For Lambda or Vercel deployments, run the CLI from a trusted host that can reach the PostgreSQL database.
- **Docker Compose:** Run `docker compose exec app /usr/local/bin/ziptwig list`. For PostgreSQL use the same Compose files and project name that started the stack. The image contains the executable but no shell or Bun CLI.
- **Cloudflare Workers and D1:** The standalone CLI cannot open a D1 binding. Use the [HTTP API](/api/) for supported remote operations and the [D1 tooling](/deploy/cloud#cloudflare-workers-and-d1) for schema changes. The HTTP API does not expose every management command.

Set `DEFAULT_ORIGIN` and `BASE_PATH` to match the server so that displayed URLs and default-domain handling match the deployment. The compiled executable reads exported environment variables, not `.env`. See [Configuration](/deploy/configuration) for defaults.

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

::: details Command catalog license
<<< ../../contract/CLI-LICENSE{text}
:::
