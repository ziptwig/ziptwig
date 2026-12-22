---
description: Operate ZipTwig with Docker Compose or Podman and keep its database across container replacements.
---

# Containers

The [Docker quick start](/guide/getting-started#docker) runs the official Linux image without a checkout. Choose the versioned GHCR image from the GitHub Release. Pin its digest for repeatable deployments. The `latest` tag moves with each release.

## Run CLI commands

Use the running container to inherit its database and settings. Add `-it` for interactive commands.

```sh
docker exec ziptwig /usr/local/bin/ziptwig list
docker exec -it ziptwig /usr/local/bin/ziptwig short-url:import shlink
```

For a one-off command without a running server, use the same image and volume as the quick start:

```sh
docker run --rm -e API_KEY -e DEFAULT_ORIGIN \
  -v ziptwig-data:/var/lib/ziptwig "$image" short-url:list
```

Use the same database settings for [other deployments](/cli/#choose-the-database-first). Without the volume or a database connection, a new container won’t see your links.

## Docker Compose

Use Compose v2.24.4 or newer with the project’s Compose files. Export `API_KEY` from your secret manager and set `DEFAULT_ORIGIN` to your public HTTPS origin without a path. Put optional settings such as `BASE_PATH` in `.env.runtime`. Keep deployment credentials out of that file. Both configurations bind to `127.0.0.1:8787`. Set up [HTTPS ingress](/deploy/#configure-ingress-and-check-readiness) for public links.

To use the published image, set `export ZIPTWIG_IMAGE="$image"` with the versioned reference from the quick start. Choose one configuration. For a local build from the project root, leave `ZIPTWIG_IMAGE` unset and replace `--no-build` with `--build`.

**SQLite** starts one application instance with a named volume, `sqlite_data`, mounted at `/var/lib/ziptwig`:

```sh
docker compose up --no-build -d --wait
```

**PostgreSQL 19** uses the override. If you have an existing PostgreSQL 18 volume, [upgrade it first](#upgrade-from-postgresql-18). For a new installation, generate `POSTGRES_PASSWORD` once with `export POSTGRES_PASSWORD="$(openssl rand -hex 32)"`. Save it in your secret manager and inject the same value on subsequent runs.

```sh
docker compose -f compose.yaml -f compose.postgres.yaml up --no-build -d --wait
```

The override removes the SQLite mount. It provides the password to PostgreSQL, the app, and the one-shot `migrate` service through a Compose secret file. Migration waits for PostgreSQL, and the app waits for successful migration. PostgreSQL uses the `postgres_data` named volume and does not publish a host port. Changing the environment secret alone does not rotate the password of a database already initialized on that volume.

The base Compose file explicitly clears `DATABASE_URL`; setting it in `.env.runtime` does not select external PostgreSQL. The supplied override selects its own `postgres` service. To use external PostgreSQL with containers, configure a `DATABASE_URL` for the HTTP image in your own container configuration and [run the migration](/deploy/#postgresql-migrations) from a trusted host first.

For [SQL Server](/deploy/#sql-server-migrations) or [MySQL or MariaDB](/deploy/#mysql-and-mariadb-migrations), use your own container configuration rather than either supplied Compose setup. Inject `DATABASE_URL` as a secret in the container environment and apply the matching schema migration before starting the app.

## Upgrade from PostgreSQL 18

Changing the image tag is not a [PostgreSQL major upgrade](https://www.postgresql.org/docs/19/upgrading.html). The PostgreSQL 19 image refuses to start on the old volume. ZipTwig’s `migrate:pg` updates the application schema, not the database engine.

These steps assume the supplied single-database stack. Keep the old checkout, project name, image and credentials for rollback. Use the same `API_KEY`, `POSTGRES_PASSWORD` and `DEFAULT_ORIGIN` throughout. Copy `.env.runtime` if present and reproduce any other runtime settings in the new checkout, including `BASE_PATH`. Run each step separately and stop on any error.

Before downtime, prepare the new image in the **new checkout**. Pull the versioned release with `docker pull "$image"` or build locally with `docker build -t ziptwig:pg19 .` using an unused tag. Keep the old image intact. Set `BACKUP_DIR` to an absolute path on encrypted storage outside both checkouts.

1. Pause traffic and stop all other writers. Record an existing link’s destination and visit count through the management API. In the **old checkout**, with the original project name, stop the app and dump the running PostgreSQL 18 database.

   ```sh
   umask 077
   backup=$(mktemp -d "${BACKUP_DIR:?Set BACKUP_DIR}/ziptwig-backup.XXXXXXXX")
   echo "$backup"
   docker compose -f compose.yaml -f compose.postgres.yaml stop app
   docker compose -f compose.yaml -f compose.postgres.yaml exec -T postgres \
     pg_dump -U ziptwig -d ziptwig -Fc > "$backup/ziptwig.dump"
   docker compose -f compose.yaml -f compose.postgres.yaml stop postgres
   ```

2. In the **new checkout**, in the same shell, set `export ZIPTWIG_IMAGE="$image"` for the release or `export ZIPTWIG_IMAGE=ziptwig:pg19` for the local build. Choose an unused project name to create a separate volume. Start only PostgreSQL, then restore the dump **before** starting ZipTwig.

   ```sh
   export COMPOSE_PROJECT_NAME=ziptwig-pg19
   docker compose -f compose.yaml -f compose.postgres.yaml up -d --wait postgres
   docker compose -f compose.yaml -f compose.postgres.yaml exec -T postgres \
     pg_restore -U ziptwig -d ziptwig --single-transaction < "$backup/ziptwig.dump"
   docker compose -f compose.yaml -f compose.postgres.yaml up --no-build -d --wait
   ```

3. Check health and compare the destination and visit count through the management API. Don’t follow the short link: a redirect can consume a limited visit. Keep using the new project name after cutover. Retain the encrypted dump and the old volume until you have verified your backups.

To roll back **before reopening traffic**, stop the new stack with `docker compose -f compose.yaml -f compose.postgres.yaml down` (no `-v`). Return to the old checkout, restore the original project name and `ZIPTWIG_IMAGE`, and start the old stack. After traffic resumes, reconcile any new writes before switching back.

## Podman

Use Podman on Linux or a running Podman machine. The Docker image format preserves the image's health check. This example starts a single SQLite instance:

```sh
podman pull "$image"
podman run -d --name ziptwig -p 127.0.0.1:8787:8080 \
  -e API_KEY -e DEFAULT_ORIGIN -v ziptwig-data:/var/lib/ziptwig "$image"
podman healthcheck run ziptwig
```

Run the health check after the server starts. Supply any additional runtime settings explicitly when creating the container; this command does not read `.env.runtime`. Keep the `ziptwig-data` volume when replacing the container. To build locally instead, run `podman build --format docker -t localhost/ziptwig:local .` from the project root and use `localhost/ziptwig:local`.

## Health, logs, and volumes

The HTTP image runs as `65532:65532` and contains the compiled server, not a shell or the Bun CLI. Its health check runs `ziptwig health` against port `8080` inside the container and honors `BASE_PATH`. Give that container UID write access when replacing the SQLite named volume with a bind mount, accounting for user-namespace mapping on rootless engines.

Use `docker compose ps -a` and `docker compose logs app` to inspect startup. For the PostgreSQL stack, use the same two `-f` options and inspect the `postgres` and `migrate` logs if the app has not started. A migration container that exits successfully is expected. Review logs privately and redact credentials and visitor data before sharing them.

Keep the same Compose project name and `-f` options when stopping, upgrading, or restoring the stack. `docker compose down` preserves volumes; **`docker compose down -v` deletes them**. A checkout under a different Compose project name can create fresh volumes and make existing data appear missing.

## Back up and replace containers

- **SQLite:** Stop the app (`docker compose stop app` or `podman stop ziptwig`) and close all other database connections before archiving the entire volume, including any remaining WAL file. Use the [Docker volume backup workflow](https://docs.docker.com/engine/storage/volumes/#back-up-restore-or-migrate-data-volumes) or [`podman volume export`](https://docs.podman.io/en/latest/markdown/podman-volume-export.1.html), not an archive of the container's writable layer. Restore into a fresh volume and verify ownership before starting a test container against it.
- **PostgreSQL:** Use a database-aware backup rather than archiving a live data directory. With the supplied Compose stack, the database container includes `pg_dump`. Run the following in a private directory, use a new filename for each backup, and check the command succeeded before retaining the dump:

  ```sh
  umask 077
  docker compose -f compose.yaml -f compose.postgres.yaml exec -T postgres \
    pg_dump -U ziptwig -d ziptwig -Fc > ziptwig-postgres.dump
  ```

  Restore with [`pg_restore`](https://www.postgresql.org/docs/19/app-pgrestore.html) into a separate empty database before testing.

Keep SQLite archives and PostgreSQL dumps encrypted and off the container host.

Set `ZIPTWIG_IMAGE` to the full versioned reference from [ZipTwig Releases](https://github.com/ziptwig/ziptwig/releases). Prefer a digest for repeatable deployments. Pull the image before using `up --no-build`:

```sh
# SQLite
docker compose pull app
docker compose up --no-build -d --wait

# PostgreSQL, using the same image for app and migrate
docker compose -f compose.yaml -f compose.postgres.yaml pull app
docker compose -f compose.yaml -f compose.postgres.yaml up --no-build -d --wait
```

Test health, a disposable redirect, and visit persistence before routing traffic. Keep the previous image reference. If its schema is compatible, select it with `ZIPTWIG_IMAGE` and use the same pull and `up --no-build` steps; for Podman, recreate the container with the previous image and the same volume. If the schema is incompatible, follow the [database recovery procedure](/deploy/#back-up-and-roll-back) instead of starting the old image on the upgraded data.
