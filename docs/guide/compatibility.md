---
description: Check Shlink 5.2.1 client compatibility, tested operations and intentional differences before switching servers.
---

# Shlink compatibility

ZipTwig targets the **HTTP API of [Shlink 5.2.1](https://github.com/getshlink/shlink/releases/tag/v5.2.1)**. The local comparison exercises all 26 operations in the pinned [OpenAPI document](https://github.com/getshlink/shlink-open-api-specs/blob/main/specs/v5.2.1/open-api-spec.json), including public redirects, pixels and health checks. Examples in the [API reference](/api/) use v3. The comparison also exercises v1 and v2.

::: warning Keep the databases separate
Use the [ZipTwig CLI](/cli/) in Docker or with the standalone binary, always against ZipTwig’s own database. Never point it at a Shlink database. [Plan the Shlink data transfer](/guide/migration) separately from the client switch.

Check how your client detects features. ZipTwig reports its own `version` in the health response, with the supported Shlink version in `shlinkVersion`. Clients that only read `version` may disable features. Problem types use `https://ziptwig.org/api/error/` rather than Shlink’s host.
:::

## Run management commands

The [CLI reference](/cli/) documents commands from the pinned 5.2.1 catalog. Check the syntax supported by your installed version:

::: code-group

```sh [Docker]
docker exec ziptwig /usr/local/bin/ziptwig help short-url:create
```

```sh [Standalone]
./ziptwig help short-url:create
```

::::

The CLI works directly with SQLite, PostgreSQL, SQL Server, MySQL or MariaDB, not with D1 or a remote HTTP API. Errors include native diagnostics, not PHP stack traces. Shell completion targets `ziptwig`; its debug log records suggestions, not command arguments.

Renaming a console-managed API key preserves its links. If you delete the key and reuse its name, the new key does not inherit those links. [Environment keys](/guide/security) still identify authors by name.

## Connect an existing client

1. Start a test instance on a separate hostname. Configure an API key in ZipTwig, not through the Shlink CLI.
2. In your client, enter the server origin, including any mount path, without `/rest/v3`. Use a scoped key unless the client needs administrator features. For a browser client on another origin, [allow that exact origin](/guide/security#separate-browser-and-outbound-origins).
3. Create a disposable link, change its destination, exercise a rule and read the visit report. Check a custom domain and restricted reports before moving real traffic.

| Client in the comparison | What to watch for |
| --- | --- |
| Shlink Web Client 4.9.1 and 4.9.0 | The live-update checks use stable Mercure. Restricted keys can't subscribe. |
| Shlink Web Client 4.8.1 | Legacy Mercure sends the subscriber credential in a query string. Exclude query strings from logs. |
| `shlink-client` 1.0.1 and `shlink.ts` 1.0.2 | The `shlink.ts` update helper forces URL validation. Its delete helper sends `domain=null`, which both servers reject for default-domain links. Use the lower-level request method and omit the domain. |

## Differences that affect a switch

| Area | ZipTwig behavior |
| --- | --- |
| Titles | Shlink fetches titles by default; ZipTwig requires you to [opt in and allow trusted origins](/guide/security#separate-browser-and-outbound-origins). ZipTwig ignores apparent titles in scripts and comments, recognizes a Unicode byte-order mark without a declared charset, and truncates stored titles to complete UTF-8 characters within 512 bytes. |
| Deletion | By default, ZipTwig blocks deletion through the API once a link has more than 15 visits. Shlink's default has no threshold. An explicitly empty `DELETE_SHORT_URL_THRESHOLD` disables the protection in ZipTwig. |
| URLs and methods | Hostnames and their default ports share one identity; non-default ports remain distinct. ZipTwig rejects ambiguous authorities, script URLs and data URLs. Only `GET` and `HEAD` resolve short links. Requests outside `BASE_PATH` return `404` without tracking, and fallback redirects never forward a request body. |
| Searches | SQLite and D1 fold ASCII case. PostgreSQL, SQL Server, MySQL and MariaDB match case sensitively. SQL Server uses binary comparisons; PostgreSQL’s locale can change sort and page order. `%` and `_` act as wildcards. The search term `0` disables the link search filter but still matches tags in a tag search. |
| Redirect rules and visitor data | For rules submitted as an indexed object, the write response retains input order; a subsequent read and redirects use priority order. ZipTwig evaluates IPv6 rules that can fail on Shlink 5.2.1. Geography depends on the provider. Browser and bot checks inspect at most 2,048 characters and 8,192 bytes of the user agent, respectively. |
| Date parsing | Named time zones, ISO weeks and relative calendar expressions are supported within 512 characters, not the full PHP date grammar. Prefer ISO 8601 with an explicit offset. ZipTwig preserves the exact instant across daylight-saving overlaps; Shlink 5.2.1 can reload the second occurrence of a local time as the first. |
| Request limits | Bodies are limited to 2,000,000 bytes, JSON to 511 nesting levels, and forms to 1,000 fields and 64 bracket levels. File uploads are not supported. Single-step shortening requires one scalar `apiKey`: duplicate parameters, bracketed keys, leading spaces or NUL suffixes return `401`. Prefer the [header-authenticated endpoint](/api/#authentication). |
| Concurrent writes | If two requests try to create links with the same short code on one domain, only one link is created. Equivalent `findIfExists` requests reuse a link, and only one request can consume the last available visit. Parallel Shlink 5.2.1 workers on PostgreSQL can admit both requests or return a stale edit response even when both edits persist. |
| Operations | Use `DEFAULT_ORIGIN` (or `--default-origin` for standalone) and private `DATABASE_URL` rather than Shlink’s domain/protocol and database settings. The Docker and standalone servers support [shared maintenance locks](/deploy/configuration#redis-maintenance-locks), an opt-in [Redis/Valkey cache for public `robots.txt` pages](/deploy/configuration#shared-query-cache) and [live brokers](/deploy/configuration#live-brokers), including [standalone Redis, Cluster and Sentinel](/deploy/configuration#redis-connection). GeoLite refresh and Matomo history transfer are [CLI maintenance commands](/deploy/configuration#maintenance-commands). Live Matomo export requires a separate opt-in. |

## What to verify before cutover

The local comparison checks SQLite, local Workers D1, and PostgreSQL against Shlink. It matches title and deletion settings for like-for-like checks and tests stock defaults separately. Operation coverage does not guarantee identical behavior for all inputs, concurrent workloads, provider data, or hosted environments.

Test your own client, permissions, routing, and storage before moving traffic. A reachable database is not enough for readiness: [check that the default domain is usable](/deploy/#configure-ingress-and-check-readiness). See the [exception register](https://github.com/ziptwig/ziptwig/blob/main/contract/exceptions.json) for deliberate differences and [the contributor guide](https://github.com/ziptwig/ziptwig/blob/main/CONTRIBUTING.md#compare-with-shlink) to run the comparison.
