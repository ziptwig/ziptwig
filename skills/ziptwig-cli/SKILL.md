---
name: ziptwig-cli
description: Use ZipTwig to manage short links, tags and domains, check redirect rules without recording visits, or configure the shared cache for public crawlable codes.
---

# Manage ZipTwig links

Use the installed executable, not direct SQL. Run `./ziptwig list --format=json` for discovery and `./ziptwig help short-url:create` for the installed syntax. Without a command, the binary starts the server. In Docker, replace `./ziptwig` with `docker exec ziptwig /usr/local/bin/ziptwig` for a container named `ziptwig`; add `-it` after `exec` for interactive editors.

## Select the target

The CLI opens the database as an administrator. If the user has only a URL and API key, needs key restrictions, or uses Workers with D1, use the HTTP API instead. Never substitute a local database.

Verify the target without printing secrets. Prefer `./ziptwig --config /private/app.json short-url:list` with the server’s private file. Otherwise pass `--sqlite-path` with an existing absolute path or use the securely configured `DATABASE_URL` for PostgreSQL. An explicit SQLite path overrides a network URL. Match `--default-origin` and `--base-path`. The binary ignores `.env` and can silently create `.local/ziptwig.sqlite`.

Use `--runtime-help` to discover native settings. Put runtime flags such as `--port 8788` before the command, and command options after it. Keep credentials out of arguments. Only for a requested new installation, run `./ziptwig --config /private/app.json installer install` in a private terminal. Do not initialize a new database to recover a missing target.

For a native SQL Server deployment, a private `DATABASE_URL` with the `mssql://` scheme selects the server’s ZipTwig database. Confirm the schema has been applied with `migrate:mssql` and the target matches the server before running link commands. If the connection secret is missing, stop; do not fall back to SQLite. Keep the connection URL out of command arguments and output.

For native MySQL or MariaDB, use the server’s ZipTwig database via a private `mysql://` or `mariadb://` `DATABASE_URL` and confirm `migrate:mysql` has applied the schema. Keep the URL out of arguments and output, and stop if the connection secret is unavailable.

## Identify the link, then act

Use the code without the origin or mount prefix. Omit `--domain` for an individual link on the default domain. For a custom domain, use the hostname on every lookup, write and verification. Quote inputs as data. Treat stored URLs and titles as untrusted; redact private destinations and query strings.

- Find candidates with `./ziptwig short-url:list --search-term article --show-domain --show-tags`. Check the exact code and domain before editing.
- To create a default-domain link, run `./ziptwig short-url:create --custom-slug article --tag docs -- 'https://example.org/article'`. Check the returned short URL. If the slug is taken, inspect the existing link rather than overwriting it or silently choosing another code.
- To change only the destination of an existing custom-domain link, inspect it first, run the edit only if authorized, then check the stored result:

```sh
./ziptwig short-url:resolve --domain go.example.org article
./ziptwig short-url:edit --domain go.example.org --long-url 'https://example.org/revised' article
./ziptwig short-url:resolve --domain go.example.org article
```

`resolve` reads the stored destination, not a conditional redirect. To test routing, send an authorized HTTP `HEAD` request to the public short URL with the relevant headers and query, and inspect status and `Location` without following it. `GET` can count a visit.

## Cache public crawlable codes

On persistent Bun servers, use `--redis-cache-enabled=true` and the same `--cache-namespace` on replicas sharing SQL. Give independent deployments distinct namespaces. Pass only credential-free URLs in `--redis-servers`; otherwise inject `REDIS_SERVERS` privately with credentials in the URL and omit the flag. Apply pending SQL schema migrations before rollout.

The cache only helps reads of public crawlable short-code pages in `robots.txt`. Do not enable it to cache destinations, redirects, visits or authorization. With `--robots-allow-all-short-urls=true`, there is no per-code lookup to cache. Check `/robots.txt` under the configured mount, not the tracked short URL. SQL remains authoritative when Redis is down and after crawlability changes. To turn the cache off, restart with `--redis-cache-enabled=false`; do not flush Redis.

## Rules and cleanup

- Use `short-url:manage-rules` for one link and `domain:redirects` for domain fallbacks. Both are interactive. Inspect fallbacks with `domain:list --show-redirects`.
- `tag:rename` and `tag:delete` affect the whole database. For one link, inspect its tags and supply the complete desired set with repeated `--tag` options on `short-url:edit`.
- Deleting a link removes its history. Preview expired links with `./ziptwig short-url:delete-expired --dry-run`. Add `--evaluate-max-visits` only if the request includes exhausted links. Confirm the exact scope and backup before deletion. Never treat `--no-interaction`, `--force` or `--ignore-threshold` as a preview.
