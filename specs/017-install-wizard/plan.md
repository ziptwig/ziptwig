# Native installation wizard: plan

Keep installer dispatch in the native executable. Parse only the prefix of supported runtime flags before dispatch. Load a private JSON file only when selected by `--config` or `ZIPTWIG_CONFIG`. Apply flags over exported variables over file settings; keep credentials out of arguments. Use the existing terminal, deployment validators and database adapters. Stage on the destination filesystem for atomic updates. Never print secrets or evaluate configuration as code.

Exercise the compiled wizard in a pseudo-terminal, use the result for API authentication, test update, cancellation and noninteractive operation, and verify Worker isolation.
