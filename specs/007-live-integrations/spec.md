# Live integrations

Operators of a persistent Bun server can receive Shlink 5.2.1 events without running a Mercure hub. This extends 002-shlink-api FR-011 without changing subscriber permissions or HTTP responses.

- FR-001: On creation and recorded visits, send the same filtered JSON to each configured broker. A disabled topic, reused link or skipped visit emits no corresponding update. Broker failures must not undo writes or stop other transports.
- FR-002: Operators can opt into automatic Matomo delivery of recorded visits. Historical import settings alone must never start exporting visitor data. Apply tracking exclusions and privacy controls before delivery.
- FR-003: Preserve Mercure on Workers and Bun. Without a hub, the information endpoint still returns 501. No schema changes, guaranteed delivery or shared cache are implied.
