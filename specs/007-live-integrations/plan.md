# Plan: live integrations

Keep broker credentials and connections in Bun adapters and inject effects at startup. Filter topics once at the HTTP event boundary, serialize once and isolate failed sends. Keep Matomo independent of topic selection. Use the existing post-insert path, not a second counter or transaction. Do not send the stored IP in broker payloads.

Constitution checks: preserve indexed lookups and atomic limits, use loopback fixtures, compare topic names with the pinned implementation and build both targets. Roll back by disabling the adapters. Previously exported data remains with the operator's service.
