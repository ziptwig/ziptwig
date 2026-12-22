---
description: Import Shlink short URLs and visits, then transfer domain redirects, API keys, permissions and link ownership to ZipTwig.
---

# Migrate from Shlink

Use the [standalone CLI](/cli/) to copy data into a separate ZipTwig database on SQLite, PostgreSQL, SQL Server, MySQL or MariaDB. The basic import reads Shlink’s HTTP API. The optional credential transfer also reads the Shlink database. It targets the **Shlink 5.2.1** schema. The CLI cannot write directly to a Workers D1 binding.

## Prepare a destination

1. Back up both installations. Rehearse on an empty ZipTwig database before routing traffic to it. Use one Shlink source per destination: the importer identifies links by source type, original code and domain, not by server URL.
2. Set `DEFAULT_ORIGIN` to the public short-link origin. Match `BASE_PATH`, `TIMEZONE` and [redirect settings](/deploy/configuration#short-codes-and-redirects) to your deployment. The importer keeps `/` in Shlink short codes. Set `MULTI_SEGMENT_SLUGS_ENABLED=true` on the **ZipTwig server** before testing any imported multi-segment links; setting it only in the importer's shell does not change the running server.
3. Pass `--sqlite-path` or set `DATABASE_URL` for the **ZipTwig destination only**. For [PostgreSQL](/deploy/#postgresql-migrations), [SQL Server](/deploy/#sql-server-migrations) or [MySQL and MariaDB](/deploy/#mysql-and-mariadb-migrations), apply the schema first. Keep `DATABASE_URL` in the private environment or a protected environment file loaded by your process manager, never on the command line. The Shlink source credentials are separate.
4. Pause writes and traffic to Shlink during the final copy. Keep the destination private until you verify permissions. Don’t change keys, redirects or links on either side while the import runs.

## Import links and visits

```sh
./ziptwig short-url:import shlink
```

Choose whether to import each link’s visits and orphan visits. Enter the source HTTPS base URL, including any mount path but **without** `/rest/v3`, then a Shlink API key that can see all the data you intend to copy. If the public hostname already points to ZipTwig, use a private HTTPS address for the Shlink instance. Plain HTTP is accepted only on loopback. Use a private terminal and protect logs: prompts and output can contain credentials and destination URLs.

The importer copies visible links with their codes, domains, tags, titles, validity dates, visit limits, crawlability, query forwarding and redirect rules. Import visits to preserve progress toward visit limits. For a conflicting code, the CLI offers to generate a new one or skip the link. A new code changes the public URL.

Rerunning adds new links, refreshes rules and resumes visit history. It does not replace existing link metadata or propagate deletions. If visit counts change during the copy, pause traffic and retry. Review every skipped link before switching DNS.

## Include redirects, keys or ownership

Use ZipTwig’s `--extended` option for extra questions after the usual prompts. Each yes/no choice defaults to **no**. Redirects alone need no database access. For a full transfer, use an active administrator API key from the same Shlink installation and provide a fresh, consistent database snapshot or read-only connection.

```sh
./ziptwig short-url:import shlink --extended
```

If you choose to import keys, the CLI asks for the source database after the ownership question. Enter one of:

- A SQLite snapshot path, such as `/backups/shlink.sqlite`. Use a consistent backup that includes pending WAL changes, not a copy of the active main file alone.
- `@` followed by the path to a protected file, such as `@/run/secrets/shlink-db`. The file must contain a `postgres://`, `postgresql://` or `mysql://` URL. Give the source account only read access. Don’t paste credentials into the path prompt.

Use TLS for remote database connections. Match `TIMEZONE` to Shlink’s setting (default `UTC`): Shlink stores expiration dates without an offset. A different time zone can make a key expire too early or too late.

### Domain-level redirects

The importer reads [domains](/api/domains) over HTTP, including domains with no short links. It fills unset destinations for the site root, invalid short links and other missing pages. It maps the source default domain to the destination default and keeps existing redirects on conflict, with a warning.

Global defaults are not domain overrides. Review the reported values and set `DEFAULT_BASE_URL_REDIRECT`, `DEFAULT_INVALID_SHORT_URL_REDIRECT` and `DEFAULT_REGULAR_404_REDIRECT` separately if needed. DNS, TLS and server configuration are not copied.

### API keys and permissions

Only use a trusted source. **Active source administrators also become destination administrators.** The importer transfers stored SHA-256 digests, not plaintext secrets. Existing clients can keep their keys. Names, expiry and disabled status are preserved. A missing name or a name equal to an API key is replaced with `shlink-key-<id>` to avoid exposing a secret through the CLI.

| Source role | Access after migration |
| --- | --- |
| `AUTHORED_SHORT_URLS` | Only links owned by the key. Choose ownership transfer to include its existing links. |
| `DOMAIN_SPECIFIC` | Only the assigned custom domain. The numeric domain ID is resolved on the source. |
| `NO_ORPHAN_VISITS` | No orphan visit data, even when other visits are visible. |

Restrictions combine. The importer refuses unsupported roles and conflicts with environment credentials. A stored credential is reusable only when its name, digest, status, expiry and permissions match exactly. A rerun does not synchronize revocations or overwrite local changes. If source permissions change, reconcile them before cutover.

### Link ownership

This question appears only when importing keys. Choose **yes** to associate imported links with their original managed keys. The importer checks the original code, domain and destination, including when a new local code was generated. It won’t take a link from another owner. A skipped link, changed destination or stale snapshot can prevent the transfer.

Keys and ownership are committed together. Earlier link, visit and domain writes are separate: they can remain after a failure. Resolve the conflict and retry, or restore the destination backup before starting again.

## Verify before switching traffic

Run `./ziptwig api-key:list` if you imported keys, and compare key names, roles and expiry dates. With existing client credentials, check that an owner can read an owned link but not someone else’s, a domain key cannot read a different domain, and disabled or expired keys return `401`. Compare visit totals, test all three fallback URLs, and check a link with a redirect rule. If you imported multi-segment codes, test their original public paths, including any mount prefix. See [Shlink compatibility](/guide/compatibility) for differences that can affect clients.

Keep the original database and routing available for rollback. Remove the source connection secret and protect or discard the temporary snapshot after verification.
