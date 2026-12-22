# Live GeoLite2 replacement

A native operator can replace the City database without interrupting traffic or restarting the process. This extends 013-geolite-startup FR-001 and FR-002.

- FR-001: New requests use a valid replacement on the next refresh. Requests never wait for disk I/O. Both file-only deployments and downloaded databases support replacement.
- FR-002: A missing, unreadable or corrupt replacement leaves the last working reader in service. Detect the next valid replacement even if it has the same size.
