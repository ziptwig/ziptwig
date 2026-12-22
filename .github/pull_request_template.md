## Problem and scope

Link the issue and the Spec Kit feature directory for behavior changes. Describe what a client or operator will notice. Use a conventional title with `!` for breaking changes: the squash title determines the release.

## Evidence

Give the failure before the change and the result afterward. List commands and outcomes. Explain anything skipped or not applicable, including for a documentation-only change.

- [ ] Checked affected callers and error paths.
- [ ] Compared changed behavior with the pinned Shlink server across affected backends.
- [ ] Reviewed security, privacy, query cost and concurrent writes.
- [ ] Documented any configuration, migration, rollback or compatibility changes.
- [ ] Removed secrets, private URLs and visitor data from examples and logs.
