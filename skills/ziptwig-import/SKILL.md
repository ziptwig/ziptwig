---
name: ziptwig-import
description: Use the ZipTwig CLI to import short URLs from Shlink, CSV, Bitly, YOURLS or Kutt, transfer Shlink visits and ownership, or recover from a partial import.
---

# Import into ZipTwig

## Separate source and destination

Back up both sides. Rehearse on an empty, private ZipTwig database. Pass `--config` or `--sqlite-path` before the command, or supply `DATABASE_URL` securely for the **ZipTwig destination only**, never the source. PostgreSQL must already have the ZipTwig schema. The CLI writes as an administrator and cannot target D1. Match `--default-origin`, `--base-path` and `--timezone` to the intended deployment.

For a native SQL Server destination, use a private `mssql://` `DATABASE_URL` for the separate ZipTwig database and confirm its schema was applied with `migrate:mssql` before importing. Keep the URL out of command arguments and logs. This selects the destination only; it does not add SQL Server as a source for Shlink key transfer.

For a native MySQL or MariaDB destination, use a private `mysql://` or `mariadb://` `DATABASE_URL` for the separate ZipTwig database and confirm `migrate:mysql` has applied the schema. Do not pass the URL as an argument or reuse the Shlink connection as the destination. Follow the source prompt rules below separately.

Confirm the target and data to transfer before writing. Run the interactive importer in a private terminal; prompts and output can contain credentials and URLs. In Docker use `docker exec -it ziptwig /usr/local/bin/ziptwig` in place of `./ziptwig` and ensure input files are accessible inside the container.

## Choose one source

- **CSV:** Run `./ziptwig short-url:import csv`, then provide the file path and delimiter (comma or semicolon). Use headers `Long URL` and `Short code`; optional fields are `Title`, `Domain` and `Tags`. Separate tags with `|`. CSV does not transfer visits.
- **Bitly, YOURLS or Kutt:** Run `./ziptwig short-url:import` followed by `bitly`, `yourls` or `kutt`. Follow the source prompts. Use HTTPS for remote sources. YOURLS needs the Shlink import plugin; protect access logs because credentials travel in the query string.
- **Shlink:** Use `./ziptwig short-url:import shlink` for links, rules and optional visits. Use one Shlink instance per destination: the importer identifies links by source type, original code and domain, not server URL. Pause traffic and writes for the final copy.

Enter the Shlink HTTPS base URL including any mount path, without `/rest/v3`, and a key with access to the requested data. Import linked visits to preserve progress toward visit limits. Choose orphan visits separately. On a code conflict, generating another code changes the public URL; do not make that choice silently.

## Transfer Shlink redirects or access

For these additional choices, run **instead**:

```sh
./ziptwig short-url:import shlink --extended
```

Opt in separately to domain fallbacks, keys and ownership. Fallbacks use HTTP only. To retain ownership, import keys and select ownership too. Active source administrators become destination administrators; get explicit approval for that access.

Key transfer targets Shlink 5.2.1. Use an active administrator API key and a consistent SQLite snapshot from the same source, or enter `@/path/to/protected-file` containing a read-only PostgreSQL or MySQL connection URL. Supply the snapshot or file reference at the source prompt, not as the destination or a command argument.

## Check the result before cutover

Compare skipped codes, destinations, visit totals, rules and fallback redirects. For multi-segment codes, enable `MULTI_SEGMENT_SLUGS_ENABLED=true` on the server and test original paths. If keys moved, check `./ziptwig api-key:list` and verify allowed and denied access through the API. Keep the original setup available for rollback.

Keys and ownership commit together, but earlier links, visits and domains can survive a failure. Inspect partial results before retrying. A Shlink rerun can add links, refresh rules and resume visits; it does not synchronize existing link metadata, deletions or key revocations. Reconcile differences or restore the destination backup before retrying. Do not switch traffic without separate approval.
