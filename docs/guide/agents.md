---
description: Find machine-readable documentation, choose API or CLI access and install ZipTwig skills from a checkout.
---

# Use an AI agent

You can read the documentation and inspect the contracts without an account. To run the examples, [start a local server](/guide/getting-started) or use a ZipTwig installation you control. Send API requests to that installation, not to this documentation site.

## Read the documentation

Start with the [task index](/llms.txt) to find individual Markdown pages. For example, open <a href="/api/links.md" download>Short links API in Markdown</a> to check `customSlug` and the response fields. For offline use, download [all pages in one file](/llms-full.txt).

These downloads describe **Shlink 5.2.1**, not a separate ZipTwig specification:

- [OpenAPI JSON](/openapi.json) and its [license](/openapi-license.txt)
- [CLI command catalog](/cli.json) and its [license](/cli-license.txt)

Check [ZipTwig compatibility](/guide/compatibility) before generating a client. The catalog does not cover [native executable operations](/cli/#native-executable-operations). For installed commands, use `list --short --format=json` followed by `help COMMAND --format=json`.

## Choose access

Prefer the [HTTP API](/api/) with a [scoped key](/guide/security#use-scoped-api-keys) for routine work or D1. Keep secrets out of prompts and logs. Start with `GET /rest/health` to check the target. Don’t probe arbitrary URLs: [single-step shortening](/api/links#operation-shortenUrl) can create links on both `GET` and `HEAD`.

Use the [CLI](/cli/#choose-the-database-first) only if the agent needs direct database access. Verify the database and confirm changes before running them. `--no-interaction` skips prompts; it isn’t a dry run.

## Install a skill

The [discovery catalog](/.well-known/ai-catalog.json) links to the documentation, the upstream OpenAPI contract and the [skills index](/.well-known/agent-skills/index.json). To use a skill without cloning the repository, download its `SKILL.md` from the index and compare the file’s SHA-256 hash with `digest` before following the instructions.

Skills supply instructions, not a binary or credentials. If you have a trusted ZipTwig checkout and Bun, run this from the project where you use Codex. Replace `/path/to/ziptwig` with the checkout path.

```sh
bunx skills add /path/to/ziptwig --skill ziptwig-cli --agent codex
```

Choose `ziptwig-api` for HTTP access, `ziptwig-server` for setup and maintenance, `ziptwig-visits` for reports and live updates, `ziptwig-keys` for credentials or `ziptwig-import` for migrations from other shorteners.
