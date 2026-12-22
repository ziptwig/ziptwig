# ZipTwig contributor instructions

ZipTwig targets complete HTTP compatibility with Shlink 5.2.1. A route count is not a compatibility guarantee. Preserve the upstream license and pin in `contract/`. Use the reference server to resolve ambiguities. Report known differences; never weaken comparisons to pass CI.

## Choose the workflow

- For behavior, load the [contract skill](.agents/skills/internal/ziptwig/backend/ziptwig-contract/SKILL.md). Follow the [Spec Kit constitution](.specify/memory/constitution.md) and [feature workflow](CONTRIBUTING.md#plan-a-feature). Use `.specify/commands/speckit.*.md` and the [numbered feature records](specs/) for this repository. Record observed failures and successes in the PR. Do not invent a red run for existing behavior.
- For storage, runtime, CI or packaging, also load the [runtime skill](.agents/skills/internal/ziptwig/backend/ziptwig-runtime/SKILL.md). Preserve Cloudflare Workers + D1, Bun + SQLite or PostgreSQL, Vercel, AWS Lambda and Docker Compose.
- For the public website or documentation UI, read [DESIGN.md](DESIGN.md) first. Use [frontend-design](.agents/skills/internal/ziptwig/website/frontend-design/SKILL.md) when designing or changing the interface and [web-design-guidelines](.agents/skills/internal/ziptwig/website/web-design-guidelines/SKILL.md) with its bundled rules for review. Keep VitePress controls and use Lucide Vue for new icons. Verify the built site on desktop and mobile. These design skills do not apply to backend-only changes.
- For prose-only edits, check sources, terminology and links. Do not manufacture a spec change or run an unrelated suite.

## Engineering rules

Prefer explicit `--flags` over environment variables for non-secret native settings. Put runtime flags before the command and command options after it. Keep environment variables for compatibility, hosted bindings and deployment automation. Never put secrets, connection strings with credentials or API keys in arguments, examples or logs. Use private files or the deployment secret manager instead.

Across the entire repository, reuse existing project code, platform APIs and established, maintained libraries before writing custom implementations. This applies to production code, the CLI, persistence, the website, tests and tooling. Keep project-specific rules in ZipTwig. When an existing solution falls short, explain the concrete gap and limit custom code to that gap.

Keep domain rules and application ports independent of Hono, Drizzle and runtime APIs. Inject persistence and external effects. Controllers translate HTTP; adapters own transactions, provider metadata and credentials. Select the latest stable compatible versions, pin direct dependencies and commit `bun.lock`. Write application code, scripts and tests in strict TypeScript (`.ts`); JavaScript is generated output only. Prefer inferred types for locals and straightforward returns. Validate external data at the boundary instead of asserting its type. Reserve casts for documented adapter constraints. Use only Bun for package management, scripts and tests. The Worker runs native JavaScript in workerd/V8; do not introduce Node.js tooling, imports or compatibility flags.

Keep `bun run build` as the single command for both the Worker module and stable `bun build --compile` executable. No experimental compiler or runtime trimming. Keep Vercel on its supported managed Bun version. Test the shipped executable, not just the source.
Maintain one Dockerfile for Docker and Podman. Keep the final image distroless, non-root and independent of a shell, source files or a Bun CLI.

Preserve indexed redirect lookups and atomic visit limits. Benchmark a proposed optimization before claiming a speedup. Use synthetic data, loopback listeners and disposable databases. Never commit credentials, private URLs or visitor records. Do not log request URLs or bindings. Review the [security policy](SECURITY.md) before reporting sensitive behavior.

Follow [CONTRIBUTING.md](CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md). Keep this file canonical; `CLAUDE.md` is a relative symlink. Project skills are regular files in this repository. Local work never authorizes remote publication, release tags, cloud resources, deployments or announcements. Get explicit owner approval for each external action.
