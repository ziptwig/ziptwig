# Native Redis topologies

## User scenarios

- **Cluster operator (P1):** Set `REDIS_SERVERS` to comma-separated Redis Cluster seed endpoints and opt into Pub/Sub. A subscriber on a different node receives the unmodified Shlink channel and JSON. The client can discover members that are not configured as seeds.
- **Sentinel operator (P1):** Set `REDIS_SENTINEL_SERVICE` and one or more Sentinel endpoints. ZipTwig authenticates to Sentinel with the endpoint credentials and to the named service with `REDIS_SERVERS_USER` and `REDIS_SERVERS_PASSWORD`. Publishing continues to the new primary after a completed promotion without restarting ZipTwig.
- **Existing operator (P1):** A single endpoint without a Sentinel service still publishes directly, including existing TCP/TLS/Unix URL spellings and database selection. An operator who has not enabled Pub/Sub does not get a connection for publishing, even if a future native consumer uses the same Redis configuration.

## Requirements

- **FR-001:** An absent or blank `REDIS_SERVERS` means Redis is not configured. A nonblank `REDIS_SENTINEL_SERVICE` selects Sentinel before endpoint-count selection; otherwise one endpoint selects standalone and multiple endpoints select Cluster. Parse a comma-separated list after trimming each entry, and reject malformed or ambiguous configuration without displaying supplied values.
- **FR-002:** Read URI credentials on the endpoints and use shared credentials and transport for Cluster members discovered through the slot map. In Sentinel mode, do not forward Sentinel URI credentials to the data nodes or data-node credentials to Sentinel. A list of Sentinel endpoints uses one common Sentinel credential pair. Topology endpoint schemes must agree and Cluster accepts only database zero.
- **FR-003:** Extend 007-live-integrations FR-001 with native Redis topology support. Use regular `PUBLISH`, not sharded Pub/Sub; preserve topics and payload bytes, independent opt-in, best-effort delivery, and isolation from other brokers and database writes. Do not log supplied URLs, credentials, or payloads.
- **FR-004:** Keep Redis optional and native to Bun. This does not add a shared cache, shared locks, Worker connectivity, an HTTP change, or a delivery guarantee. No migrations are required.

## Success criteria

- **SC-001:** A real Redis standalone server, multi-node Cluster, and Sentinel primary each deliver an expected notification. A cross-node subscriber receives the Cluster event, and a subscriber on the promoted Sentinel replica receives a subsequent event without restarting ZipTwig.
- **SC-002:** The same persistent server process remains usable after a broker failure, and a malformed configuration error contains neither the endpoint nor credentials. An opt-out starts no publisher.
