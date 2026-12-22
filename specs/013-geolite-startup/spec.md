# Initial GeoLite2 download

A Bun operator can configure GeoLite2 without preinstalling a database. This extends 002-shlink-api FR-013; it does not change the Worker or the maintenance commands.

- FR-001: With a license or mirror, obtain a missing City database before serving visits. Reuse a current copy and retain a valid old copy if refresh fails.
- FR-002: With SKIP_INITIAL_GEOLITE_DOWNLOAD=true, accept traffic immediately and use the new reader once available. A failed transfer must not expose credentials or block redirects indefinitely.
- FR-003: Do not start a download when tracking or IP tracking is disabled. Preserve explicit file-only configuration.
