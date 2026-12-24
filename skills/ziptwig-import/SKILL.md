---
name: ziptwig-import
description: Use the ZipTwig CLI to import short URLs from Shlink, CSV, Bitly, YOURLS or Kutt, transfer Shlink visits and ownership, or recover from a partial import.
---

# Import into ZipTwig

## Separate source and destination

Back up both sides. Rehearse on an empty, private ZipTwig database. Pass `--config` or `--sqlite-path` before the command, or supply `DATABASE_URL` securely for the **ZipTwig destination only**, never the source. PostgreSQL must already have the ZipTwig schema. The CLI writes as an administrator and cannot target D1. Match `--default-origin`, `--base-path` and `--timezone` to the intended deployment.

For a native SQL Server destination, use a private `mssql://` `DATABASE_URL` for the separate ZipTwig database and confirm its schema was applied with `migrate:mssql` before importing. Keep the URL out of command arguments and logs. This selects the destination only; it does not add SQL Server as a source for Shlink key transfer.

For a native MySQL or MariaDB destination, use a private `mysql://` or `mariadb://` `DATABASE_URL` for the separate ZipTwig database and confirm `migrate:mysql` has applied the schema. Do not pass the URL as an argument or reuse the Shlink connection as the destination. Follow the source prompt rules below separately.

Confirm the target and data to transfer before writing. Run the interactive importer in a private terminal; prompts and output can contain credentials and URLs. For Docker, run `docker exec -it ziptwig /usr/local/bin/ziptwig short-url:import shlink` and make input files readable inside the container. For standalone use, run `./ziptwig short-url:import shlink`. Substitute the chosen source below.

## Choose one source

- **CSV:** Use `csv`, then provide the file path and delimiter (comma or semicolon). Use headers `Long URL` and `Short code`; optional fields are `Title`, `Domain` and `Tags`. Separate tags with `|`. With `Short URL` instead of `Short code`, the importer derives the code from the path and, unless `Domain` is present, the domain from the host. CSV does not transfer visits.
- **Bitly:** Use `bitly`. Choose whether to keep codes, tags, custom domains and creation dates, and whether to skip archived links. If interrupted with a continue token, wait for the rate limit to clear, repeat the same choices and enter the token at the resume prompt, not the access-token prompt. Keep both private and reconcile the result.
- **YOURLS:** Use `yourls` with the Shlink import plugin installed on the source. Choose whether to include visits and specify the destination domain (blank for default). Require HTTPS and protect access logs because credentials travel in the query string.
- **Kutt:** Use `kutt` with the HTTPS instance base URL and key at the prompts. Include anonymous links only if authorized.
- **Shlink:** Use `shlink` for links, rules and optional visits. Use one Shlink instance per destination: the importer identifies links by source type, original code and domain, not server URL. Pause traffic and writes for the final copy.

Enter the Shlink HTTPS base URL including any mount path, without `/rest/v3`, and a key with access to the requested data. Import linked visits to preserve progress toward visit limits. Choose orphan visits separately. On a code conflict, generating another code changes the public URL; do not make that choice silently.

When keeping codes from any source **except Shlink**, the importer replaces spaces and slashes with hyphens, even if the server accepts multi-segment codes. If paths must remain unchanged, stop before import. For individual links, consider explicit custom slugs with multi-segment support instead; verify the returned paths before cutover.

## Transfer Shlink redirects or access

For these additional choices, run **one** of the following instead:

```sh
# Docker
docker exec -it ziptwig /usr/local/bin/ziptwig short-url:import shlink --extended
```

Standalone alternative:

```sh
./ziptwig short-url:import shlink --extended
```

Opt in separately to domain fallbacks, keys and ownership. Fallbacks use HTTP only. To retain ownership, import keys and select ownership too. Active source administrators become destination administrators; get explicit approval for that access.

Key transfer targets Shlink 5.2.1. Use an active administrator API key and a consistent SQLite snapshot from the same source, or enter `@/path/to/protected-file` containing a read-only PostgreSQL or MySQL connection URL. Supply the snapshot or file reference at the source prompt, not as the destination or a command argument.

## Check the result before cutover

Compare skipped codes, destinations, visit totals, rules and fallback redirects. For multi-segment Shlink codes, enable `--multi-segment-slugs-enabled=true` on the native server and test original paths with `HEAD`. If keys moved, run `docker exec ziptwig /usr/local/bin/ziptwig api-key:list` or `./ziptwig api-key:list` and verify allowed and denied access through the API. Keep the original setup available for rollback.

Keys and ownership commit together, but earlier links, visits and domains can survive a failure. Inspect partial results before retrying. A Shlink rerun can add links, refresh rules and resume visits; it does not synchronize existing link metadata, deletions or key revocations. Reconcile differences or restore the destination backup before retrying. Do not switch traffic without separate approval.
