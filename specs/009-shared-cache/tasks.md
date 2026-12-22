# Tasks: Shared query cache

- [x] T001 [US1] Observe the missing Redis write on a production HTTP `robots.txt` read; prove reuse, page boundaries, expiry and isolation in `test/e2e/deployment/query-cache.test.ts`.
- [x] T002 [US1] Add matching revision migrations and prove replay; verify changes from HTTP/CLI writes, independent database initialization and a restored snapshot.
- [x] T003 [US1] Implement the reusable revision-checked SQL query cache, then wire only the public crawlable-code reads and Bun server startup.
- [x] T004 [US2] Verify malformed entries, a slow or unavailable Redis, recovery, redirects and permissions through the production HTTP path.
- [x] T005 [US1] Document cache configuration, supported data, ACLs and rollback; run the feature prerequisite check.
