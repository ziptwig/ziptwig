# Tasks: MySQL and MariaDB primary storage

- [x] T001 [US1] Test migration selection, including a wrong or missing URL, in test/e2e/deployment.
- [x] T002 [US1] Embed migrations/mysql/0001_schema.sql, implement the Bun database adapter and wire server.ts and src/adapters/cli/main.ts. Check replay after restart (FR-001).
- [x] T003 [US2] Implement scoped keys, link operations, management and imports in src/infrastructure. Check ownership and replay (FR-002).
- [x] T004 [US2] Lock the candidate before recording visits. Check competing redirects, reuse, analytics and deletion on both engines (FR-003).
- [x] T005 [US1] Document selection, migration, recovery and an opt-in Docker test in docs/deploy and CONTRIBUTING.md (FR-004).
