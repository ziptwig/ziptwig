## 1. Boundaries
- [x] 1.1 Audit and enforce dependency direction, separate runtime adapters and split verification tools.
- [x] 1.2 Separate tests by level, preserve coverage and check test-first evidence.
- [x] 1.3 Move external comparisons into integration and end-to-end suites. Keep network and container checks opt-in.
- [x] 1.4 Replace the custom boundary scanner with Biome and remove the PHP crawler fixture parser.
- [x] 1.5 Group source by layer and feature, organize each test level by subject, and check dependency rules and contract evidence.

## 2. Console
- [x] 2.1 Implement and verify command dispatch and persisted management operations.
- [ ] 2.2 Verify command, output and interaction parity against Shlink 5.2.1.
- [x] 2.3 Check packaging, project checks and operator instructions.

## 3. Storage and public identity
- [x] 3.1 Migrate new and existing stores through Drizzle without Wrangler.
- [x] 3.2 Verify ZipTwig health metadata and problem types separately from Shlink’s contract.
