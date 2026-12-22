# Distributed maintenance locks tasks

- [x] T001 (FR-001–FR-003): Demonstrate an unwanted concurrent refresh with the existing CLI and a loopback mirror.
- [x] T002 (FR-001, FR-003): Implement namespaced Redis acquisition, renewal, owner-checked release and sanitized errors. Verify owner loss, expiry and successor safety against Redis.
- [x] T003 (FR-002, FR-003): Guard visit location and GeoLite refresh, including the shared freshness check and atomic replacement. Verify contention, namespace independence, lease loss, outage and retry after failure.
- [x] T004 (FR-002, FR-004): Guard explicit schema work without removing native database locks. Verify an externally held lease delays database creation.
- [x] T005 (FR-001–FR-004): Document operator settings, platform scope, contention and failure limits. Run the feature prerequisite check and focused tests, including GeoLite without Redis.
