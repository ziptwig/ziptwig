# Tasks: Manage a ZipTwig installation from the terminal

## 1. Boundaries

- [x] T001 Audit and enforce dependency direction, separate runtime adapters and split verification tools.
- [x] T002 Separate tests by level, preserve coverage and check test-first evidence.
- [x] T003 Move external comparisons into integration and end-to-end suites. Keep network and container checks opt-in.
- [x] T004 Replace the custom boundary scanner with Biome and remove the PHP crawler fixture parser.
- [x] T005 Group source by layer and feature, organize each test level by subject, and check dependency rules and contract evidence.

## 2. Console

- [x] T006 Implement and verify command dispatch and persisted management operations.
- [x] T007 Verify command, output and interaction parity against Shlink 5.2.1 ([reference run](https://github.com/ziptwig/ziptwig/actions/runs/51161934187) at `b91f10f`).
- [x] T008 Check packaging, project checks and operator instructions.

## 3. Storage and public identity

- [x] T009 Migrate new and existing stores through Drizzle without Wrangler.
- [x] T010 Verify ZipTwig health metadata and problem types separately from Shlink’s contract.
