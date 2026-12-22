---
name: ziptwig-keys
description: Use the ZipTwig CLI to list, generate, scope, rename, disable or delete managed API keys, or distinguish them from environment credentials.
---

# Manage ZipTwig API keys

Identify the credential source before changing access. Do not request or print secrets, connection strings or environment dumps.

- `API_KEY` and `API_KEYS` are deployment secrets. The CLI neither lists nor changes them. Use the deployment's secret manager and restart or redeploy only when authorized. Workers with D1 use environment bindings, not the native CLI.
- For managed keys, verify the target and credential source. Before the command, pass the server’s `--config` file or existing absolute `--sqlite-path` and matching `--default-origin`. For PostgreSQL use the securely configured `DATABASE_URL`. The binary ignores `.env`; a new working directory can silently select a new SQLite database. The CLI acts as an administrator.

On native SQL Server, confirm the private `mssql://` `DATABASE_URL` targets the same migrated ZipTwig database as the server before listing or changing managed keys. If the connection secret is missing, stop rather than opening SQLite. Keep it out of command arguments and output.

On native MySQL or MariaDB, verify the private `mysql://` or `mariadb://` `DATABASE_URL` selects the same migrated ZipTwig database as the server. Without the expected connection secret, stop; keep the URL out of command arguments and output.

## Inspect and scope

Run `./ziptwig api-key:list` to inspect managed key names, roles, status and expiry. Use `./ziptwig help api-key:generate` for syntax. Confirm the requested identity, permissions and expiry before issuing a key.

For a writer that manages only its own links and cannot see orphan visits, have the operator run this in a private terminal, outside the agent transcript:

```sh
./ziptwig api-key:generate --name report-writer --author-only --no-orphan-visits
```

The command displays the secret once. Save it directly to a secret manager. Do not put it in chat, logs or command arguments. Check the metadata with `api-key:list`.

- `--author-only` restricts access to the key's own links. `--domain-only go.example.org` restricts access to a non-default host. Neither makes a key read-only or excludes orphan visits.
- Combine restrictions as needed. Use `--expiration-date` with an explicit timezone. Do not issue an unrestricted key as a substitute for an unsupported permission.
- Check permissions through the HTTP API with the scoped credential, not through the admin CLI. Verify an allowed and a denied case without disclosing the key.

## Change or revoke access

Use the managed **name**, never the secret. `api-key:rename OLD NEW` preserves the secret and link ownership; it does not rotate credentials. `api-key:disable NAME` revokes access. `api-key:delete NAME` permanently removes the key but not its links. Recreating the name does not restore ownership.

Confirm the exact key and impact before revocation or deletion. Do not use `--no-interaction` to bypass confirmation. Verify status with `api-key:list` and check that the retired credential is rejected by the API.
