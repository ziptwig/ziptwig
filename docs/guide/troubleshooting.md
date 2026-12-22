---
description: Diagnose startup failures, rejected API keys, duplicate short codes, unexpected redirects and missing visits.
---

# Troubleshooting

Start with the [local setup](/guide/getting-started). The commands below assume the default port, no mount path and the `article` link. For a deployment under `/go`, include `/go` before both `/rest` and `/article`.

## The server won’t start {#server-startup}

```sh
curl -i http://127.0.0.1:8787/rest/health
```

- **Connection refused:** Check the server’s startup output, `HOST` and `PORT`. The compiled server reads exported variables, not `.env`. If another process uses port 8787, set `PORT` to an unused port, update `DEFAULT_ORIGIN` to match and restart.
- **404 or an HTML page:** Check `BASE_PATH` and the proxy route. Use `/rest/health` for the readiness check; the versioned `/rest/v1/health`, `/rest/v2/health`, and `/rest/v3/health` aliases also work. Requesting `/` does not open a dashboard.
- **503:** Check that the database is reachable and the default domain is ready. Verify the SQLite directory is writable, the [PostgreSQL](/deploy/#postgresql-migrations), [SQL Server](/deploy/#sql-server-migrations) or [MySQL and MariaDB](/deploy/#mysql-and-mariadb-migrations) migration ran against the intended database, or the [Worker binding](/deploy/cloud#cloudflare-workers-and-d1) points to the migrated D1 database.

## The API rejects my request

Use `curl -i` to see the HTTP status and problem body together. Check `type` and `detail`. Don’t include keys or visitor data in a support request.

| Symptom | Next step |
| --- | --- |
| `curl: option --json: is unknown` | Use curl 7.82 or later. On older versions, replace `--json` with `-H 'Content-Type: application/json' -d` before the same JSON body. |
| `400` with `non-unique-slug` | Another link on this domain already uses the short code you requested. Retry with a different `customSlug`, or omit that field to let ZipTwig generate a short code. |
| `400` with `invalid-data` | Check `invalidElements`. For creation, include `longUrl` and send a JSON object, not a quoted JSON string. |
| `401` | Send `X-Api-Key`. Check that the client and running server use the same secret and that the key is enabled and unexpired. A new shell won’t inherit an earlier shell’s exports. |
| `403` or a missing link under a restricted key | Check [key scopes](/guide/security#use-scoped-api-keys), the author and the domain. For a custom domain, pass `?domain=go.example.org` on the individual link request. |
| `422` when deleting | The visit threshold protects the link. Confirm you have the right link and a backup before changing retention settings. |
| `501` on `/rest/v3/mercure-info` | Live updates aren’t configured. [Read reports](/guide/analytics#read-totals-and-visit-details) or [configure a hub](/guide/analytics#subscribe-to-live-updates-with-mercure). |

## The browser client fails but curl works

Use the server origin plus its mount path in the client, without `/rest/v3`. Check the browser’s network panel for a failed preflight. Allow the **client’s** origin, including its scheme and non-default port, in [CORS settings](/guide/security#separate-browser-and-outbound-origins). A successful `OPTIONS` status alone doesn’t grant access. Use HTTPS for both the client and the deployed API.

## The link goes to the wrong place

```sh
curl -I "$DEFAULT_ORIGIN/article"
```

This shows `Location` without following the redirect or recording a visit. If the hostname is wrong, check the domain on the link and the host forwarded by your proxy. If the destination is wrong, check [redirect rules](/guide/links#route-a-campaign-to-another-destination) and cached permanent redirects. For a missing link, check its validity dates and visit limit as well as the spelling and capitalization of the short code.

## The visit count hasn’t changed {#visit-count}

`curl -I` sends `HEAD`. To count a visit, use [the GET example](/guide/getting-started#check-the-redirect). If the count is still unchanged, check [tracking exclusions](/guide/analytics#control-what-you-collect), proxy caching and report filters. Omit `excludeBots` entirely to include possible bots. A successful pixel response alone does not prove a visit was recorded.

## Links disappeared after a restart

Check the working directory and `SQLITE_PATH`, the Compose project and volume names, or the selected database or D1 binding. A new empty database can pass a health check. Keep the old storage intact and follow [the recovery guide](/deploy/#back-up-and-roll-back) before changing any data.

## The CLI lists different links than the API

The CLI opens a database rather than connecting to the running server. Check `DATABASE_URL` or the absolute `SQLITE_PATH` in the same shell in which you launch the executable. If neither is set, the current working directory determines which `.local/ziptwig.sqlite` it opens or initializes. `DEFAULT_ORIGIN` and `BASE_PATH` also need to match to display the same short URLs. Finally, a [scoped HTTP key](/guide/security#use-scoped-api-keys) may hide links that the trusted operator sees in the CLI. See [choose the database first](/cli/#choose-the-database-first).
