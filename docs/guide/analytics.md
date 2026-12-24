---
description: Read visit reports, limit tracking, and subscribe to live events.
---

# Visit reports and live updates

These examples use the local `article` link tagged `docs` and the environment from [Getting started](/guide/getting-started). Requests to the reporting API do not create visits.

## Read totals and visit details

```sh
api="$DEFAULT_ORIGIN/rest/v3"
curl "$api/visits" -H "X-Api-Key: $API_KEY"
```

The response gives `visits.nonOrphanVisits` and `visits.orphanVisits`, each with `total`, `nonBots` and `bots`. Orphan visits are requests not attributed to a link, such as a request to the site root or an invalid short URL.

To see the latest 20 visits to `article`:

```sh
curl "$api/short-urls/article/visits?itemsPerPage=20" \
  -H "X-Api-Key: $API_KEY"
```

Detail reports return newest records first in `visits.data` and page information in `visits.pagination`. Use `pagesCount` to decide whether to fetch another page and `totalItems` for the count after filtering. Set `itemsPerPage` explicitly so a large report does not return all rows in one request. Each row has `date`, `visitedUrl`, `redirectUrl`, `referer`, `userAgent`, `visitLocation`, and `potentialBot`. Orphan rows also have `type`.

To see visits to links tagged `docs` across domains, excluding potential bots:

```sh
curl "$api/tags/docs/visits?excludeBots=true&itemsPerPage=20" \
  -H "X-Api-Key: $API_KEY"
```

Use `excludeBots=true` to filter out potential bots. Omit the parameter to include them; `excludeBots=false` also filters them out because the API checks for the parameter's presence. Bot detection is approximate. Add `startDate` or `endDate` to set inclusive bounds; use URL-encoded ISO 8601 timestamps with an explicit offset.

| To inspect | `GET` path (after `/rest/v3`) | Notes |
| --- | --- | --- |
| Tag totals | `/tags/stats` | `tags.data` contains `tag`, `shortUrlsCount`, and `visitsSummary`. |
| Traffic linked to any short URL | `/visits/non-orphan` | Combine with `domain=DEFAULT` for the default domain only. |
| One domain | `/domains/DEFAULT/visits` | Use the custom hostname in place of `DEFAULT` where applicable. |
| Requests not attributed to a link | `/visits/orphan` | Filter with `type=base_url`, `type=regular_404`, or `type=invalid_short_url`. |

See the [API reference](/api/) for paths and more query options.

### Export or delete visit history

To export the `article` visits from SQLite, PostgreSQL, SQL Server, MySQL or MariaDB without following the short URL, run the [CLI](/cli/#choose-the-database-first) against the server’s database. Set `REPORT_DIR` to the absolute path of a private directory on the host and use a new output file. In Docker, the host shell writes the CSV; don’t allocate a terminal with `-t`. For standalone SQLite, keep the server’s working directory unless you set an absolute database path.

::: code-group

```sh [Docker]
umask 077
docker exec ziptwig /usr/local/bin/ziptwig short-url:visits --format=csv article > "$REPORT_DIR/article-visits.csv"
```

```sh [Standalone]
umask 077
./ziptwig short-url:visits --format=csv article > "$REPORT_DIR/article-visits.csv"
```

::::

Use `--start-date` and `--end-date` to limit the export. For large HTTP reports, read the filtered pages instead of fetching all visits in one request.

For retention, the [visit API](/api/visits) can delete all visits of a specific link or all orphan visits. These are whole-report deletions, not date-range deletions. The CLI equivalents are [`short-url:visits-delete`](/cli/short-url#command-short-url-visits-delete) and [`visit:orphan-delete`](/cli/visit#command-visit-orphan-delete). Review the target and backup before deleting. Protect exported records as you would the original data.

## Control what you collect

A public `GET` can record a visit without the visitor following the redirect. `HEAD` does not count. To record a pixel visit without issuing a redirect, request `<shortUrl>/track`. On the local instance this adds one visit with `redirectUrl: null` if tracking is enabled:

```sh
curl -D - -o /dev/null "$DEFAULT_ORIGIN/article/track"
```

`-D -` shows the headers and `-o /dev/null` discards the GIF instead of printing binary data. Look for `Content-Type: image/gif`. ZipTwig can return the same image even if no link matches the short code. Check the visit report to confirm that ZipTwig recorded the visit.

| Runtime setting | Effect on new visits |
| --- | --- |
| `DISABLE_TRACKING=true` | Stops all visit recording. |
| `TRACK_ORPHAN_VISITS=false` | Stops recording requests not attributed to a link. |
| `DISABLE_TRACK_PARAM=no_track` | Lets visitors opt out by including `?no_track=1` on the short URL. |
| `DISABLE_TRACKING_FROM` | Skips tracking for a comma-separated list of addresses, CIDRs, or IPv4 wildcards, for example `192.0.2.7,198.51.*.4,2001:db8::/64`. Matching visitors can still follow links. |
| `DISABLE_REFERRER_TRACKING=true`, `DISABLE_UA_TRACKING=true`, `DISABLE_IP_TRACKING=true` | Suppress individual fields without directly stopping the count. The first two store empty strings; the last makes `visitLocation` null. Bot classification can still use the user agent. |

Skipped requests do not create visit notifications or consume a visit from `maxVisits`. These settings do not erase existing records. Treat both URLs and their query strings as sensitive even if you suppress location, referrers, and user agents. Restrict report access, set a retention policy, and review proxy and hub logs separately.

### Refresh location data or send a Matomo report

[`visit:download-db`](/cli/visit#command-visit-download-db) refreshes the local GeoLite2 City file. For downloads, provide a MaxMind license key through the private environment or configure a [trusted mirror](/deploy/configuration#maintenance-commands). Configure the server to use the same path as the CLI. For the Docker example, set `GEOLITE_DB_PATH=/var/lib/ziptwig/GeoLite2-City.mmdb` when creating the container so the file is in the persistent volume. For standalone, run from the server’s working directory and use the path shown or substitute the server’s configured path.

::: code-group

```sh [Docker]
docker exec ziptwig /usr/local/bin/ziptwig visit:download-db
docker exec ziptwig /usr/local/bin/ziptwig visit:locate
```

```sh [Standalone]
./ziptwig --geolite-db-path=.local/GeoLite2-City.mmdb visit:download-db
./ziptwig --geolite-db-path=.local/GeoLite2-City.mmdb visit:locate
```

::::

The server picks up replacements without a restart, but existing visit records do not change automatically. [`visit:locate`](/cli/visit#command-visit-locate) uses addresses already stored in the database; it cannot recover addresses that were never saved. Treat its output as sensitive because it can print those addresses. Use `--retry` to revisit empty locations and `--retry --all` to recalculate existing locations after confirmation. For confirmation prompts in Docker, use `docker exec -it`. Recalculation can reduce precision if the stored address is anonymized. These commands do not update Cloudflare’s location metadata.

[`integration:matomo:send-visits`](/cli/integration#command-integration-matomo-send-visits) sends stored visits from a selected date range. Before running it, set `MATOMO_BASE_URL` to the HTTPS endpoint, `MATOMO_SITE_ID` to your target site and `MATOMO_API_TOKEN` through the private environment. Supply them to the container when creating it or export them before running the standalone CLI. Replace the example dates with the range you want to send and review the prompt before confirming.

::: code-group

```sh [Docker]
docker exec -it ziptwig /usr/local/bin/ziptwig --matomo-enabled=true integration:matomo:send-visits \
  --since 2026-01-01T00:00:00Z --until 2026-01-31T23:59:59Z
```

```sh [Standalone]
./ziptwig --matomo-enabled=true integration:matomo:send-visits \
  --since 2026-01-01T00:00:00Z --until 2026-01-31T23:59:59Z
```

::::

To send new visits, opt in separately with [both Matomo switches](/deploy/configuration#maintenance-commands). Avoid overlapping date ranges and visits already forwarded live: the command does not check whether a visit has already been sent.

## Publish to Redis or RabbitMQ

A persistent Bun server can publish [Shlink updates](https://getshlink.org/documentation/advanced/real-time-updates/) to Redis or RabbitMQ alongside Mercure. [Configure each destination](/deploy/configuration#live-brokers) separately. All use the same JSON and `--real-time-updates-topics` filter (`REAL_TIME_UPDATES_TOPICS` in the environment).

Subscribe to the Redis channel or consume the durable RabbitMQ queue named after the full topic URL:

- `https://shlink.io/new-short-url`: a new link, not an existing link returned again.
- `https://shlink.io/new-visit` and `https://shlink.io/new-visit/{shortCode}`: a recorded link visit.
- `https://shlink.io/new-orphan-visit`: a recorded orphan visit.

Restrict broker access. Events can include destinations, visited URLs, referrers and location data across all domains. RabbitMQ creates a durable direct exchange and queue per topic, including each visited code when per-link updates are enabled. Plan queue retention accordingly. Delivery is best effort, not a transaction with the database.

## Subscribe to live updates with Mercure

Set the [Mercure public hub URL](/deploy/configuration#visit-data-and-notifications) to its HTTPS base **without** `/.well-known/mercure`. Set a separate strong `MERCURE_JWT_SECRET` shared with that hub, and match the configured version (`legacy` or `stable`) to the hub. An optional internal hub URL changes where ZipTwig publishes, not where clients subscribe.

Use an unrestricted key on a trusted instance. `GET /rest/v3/mercure-info` returns `mercureHubUrl`, `token`, `version` and `jwtExpiration`. Send the token to the hub in an `Authorization` header, never in the URL. Refresh it before `jwtExpiration`.

::: details Subscribe from a terminal with Bun

This Bun example opens a private event stream for `article` without printing the token or passing it on the command line. Set `DEFAULT_ORIGIN` and `API_KEY` for the deployment first. Include any mount path before `/rest`.

```sh
bun --no-env-file -e '
  const { DEFAULT_ORIGIN, API_KEY } = process.env
  const info = await fetch(`${DEFAULT_ORIGIN}/rest/v3/mercure-info`, {
    headers: { "X-Api-Key": API_KEY },
    redirect: "error"
  })
  if (!info.ok) throw Error(`Subscription credentials: HTTP ${info.status}`)

  const { mercureHubUrl, token, version } = await info.json()
  const hub = new URL(mercureHubUrl)
  const selector = version === "stable" ? "match" : "topic"
  hub.searchParams.set(selector, "https://shlink.io/new-visit/article")
  const events = await fetch(hub, {
    headers: { Authorization: `Bearer ${token}`, Accept: "text/event-stream" },
    redirect: "error"
  })
  if (!events.ok) throw Error(`Hub: HTTP ${events.status}`)
  for await (const chunk of events.body) process.stdout.write(chunk)
'
```

Make a tracked `GET` to the short URL in another terminal. The event data contains `visit` and `shortUrl`. Press Ctrl+C to stop the stream.

:::

ZipTwig marks events private, but the subscriber credential grants access to all topics. The topic for a link includes only its short code, not its domain or owner. When a hub is configured, the information endpoint returns `403` for scoped keys. `REAL_TIME_UPDATES_TOPICS` can limit what ZipTwig publishes (`NEW_SHORT_URL`, `NEW_VISIT`, `NEW_SHORT_URL_VISIT`, `NEW_ORPHAN_VISIT`) but does not narrow the credential. Without a hub, the information endpoint returns `501`. Delivery is best effort; use visit reports to reconcile counts. See [Secure a deployment](/guide/security) for guidance on credentials and proxy trust.
