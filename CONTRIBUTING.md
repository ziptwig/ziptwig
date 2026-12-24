# Contributing to ZipTwig

Read the [Code of Conduct](CODE_OF_CONDUCT.md) and [security policy](SECURITY.md). Search existing issues before opening one. For a compatibility issue, include the Shlink version, operation, runtime, database, a sanitized request and both responses. For a proposal, explain who needs it and what should change. Discuss breaking changes before writing code.

## Set up a checkout

You need read access to the private repository. Use Git, Bash, [Bun 1.5.0](https://bun.com/) and the committed lockfile. Run subsequent commands from the repository root.

```sh
git clone https://github.com/ziptwig/ziptwig.git
cd ziptwig
bun install --frozen-lockfile
bun run build
bun run check
```

To try your changes in Docker, follow the [Docker quick start](docs/guide/getting-started.md#docker) from the repository root.

### Build the standalone binary from source

Run `bun install --frozen-lockfile` and `bun run build` on the target operating system and architecture, as shown above. The build produces `dist/ziptwig` and the Cloudflare Worker module `dist/worker.js`. It doesn’t publish either artifact. Skip the archive download and extraction in [Getting started](docs/guide/getting-started.md#standalone-binary) and use `./dist/ziptwig` wherever the guide shows `./ziptwig`.

For hot reload, run `bun run dev` with the same environment. To run migrations from source, use `bun run migrate:pg`, `bun run migrate:mssql` or `bun run migrate:mysql` with the matching [database configuration](docs/deploy/index.md#postgresql-migrations). Keep credentials and test databases out of Git.

### Preview the website

Run `bun run docs:dev` for the searchable VitePress site. Use `bun run docs:build` to check links and `bun run docs:preview` to review the static build. Serve `docs/.vitepress/dist/` at the site root. The build does not publish it.

Builds default to `https://ziptwig.github.io`. To target another host, run `ZIPTWIG_DOCS_ORIGIN=https://docs.example.org bun run docs:build`. Use an HTTPS origin without a path. The Pages workflow reads the same repository variable. This setting changes discovery links, not DNS or API problem identifiers. VitePress generates `docs/generated/` from the API and CLI sources. Edit the generators, not their output.

The [documentation workflow](https://github.com/ziptwig/ziptwig/actions/workflows/pages.yml) publishes the generated site to [GitHub Pages](https://ziptwig.github.io/) when a push to `main` changes a site input. If you add a build input outside `docs/`, include it in the workflow’s path filters.

## Plan a feature

ZipTwig uses [GitHub Spec Kit](https://github.com/github/spec-kit). Start with the [constitution](.specify/memory/constitution.md). Each [numbered feature](specs/) keeps its requirements, design decisions and tasks together. A typo or a mechanical rename doesn't need a feature spec.

For existing behavior, see the [Shlink API](specs/002-shlink-api/spec.md), [management console and project boundaries](specs/003-management-console/spec.md), [domain examples](specs/004-domain-examples/spec.md), [server and CLI distribution](specs/005-server-and-cli/spec.md) or [release policy](specs/006-release-management/spec.md).

1. Create a conventional branch, for example `feat/custom-alias`. Use the [bundled generic commands](.specify/commands/) with your coding agent. They are Markdown instructions, not shell commands. Start with `speckit.specify` and describe the outcome, a failure case and what stays unchanged. Use `speckit.clarify` for open questions.
2. Follow `speckit.plan` and `speckit.tasks`. Keep `spec.md`, `plan.md` and `tasks.md` in one numbered directory under `specs/`. Cite any superseded requirement by feature number and ID, for example `002-shlink-api FR-001`. See the [worked example](specs/001-spec-driven-development/).
3. Run `speckit.analyze` before `speckit.implement`. Follow the [contract workflow](.agents/skills/internal/ziptwig/backend/ziptwig-contract/SKILL.md): capture the failing assertion, implement the smallest fix, then verify the affected callers. Mark only verified tasks complete.

Without an agent, use the bundled scripts to create the directory and plan on your existing branch. Fill in the templates between commands. The active selection in `.specify/feature.json` is local. To resume an existing feature, set `SPECIFY_FEATURE_DIRECTORY` to its repository-relative path.

```sh
bash .specify/scripts/bash/create-new-feature.sh --short-name custom-alias 'Choose a custom alias'
# Complete spec.md before planning.
bash .specify/scripts/bash/setup-plan.sh
# Complete plan.md before preparing tasks.
bash .specify/scripts/bash/setup-tasks.sh
# Write tasks.md in FEATURE_DIR using the printed TASKS_TEMPLATE, then check it.
bun run spec:check
```

`spec:check` checks the prerequisites for every feature without switching your selection. It doesn't judge the design or verify task completion. Keep domain rules and use cases independent of HTTP frameworks, database drivers and host bindings. Write project code and tests in strict TypeScript. Follow the [runtime guidance](.agents/skills/internal/ziptwig/backend/ziptwig-runtime/SKILL.md) for storage, CI and packaging.

Keep installable agent skills in `skills/` and contributor skills in `.agents/skills/internal/ziptwig/<area>/<name>/`. Run `bunx skills add . --list` from the repository root to check which skills the [Skills CLI](https://github.com/vercel-labs/skills/blob/main/docs/creating-skills.md#skill-discovery) finds.

## AI-assisted coding

AI tools are optional. You’re responsible for everything you submit. Review the full diff, keep it focused and be ready to explain why each change is needed. Test the behavior yourself, including failure cases, and report what you actually ran.

Use synthetic examples. Keep secrets, private URLs, visitor data and production logs out of prompts and shared context. Only share code you’re authorized to share. Check suggested commands and dependencies before running them, especially when they affect permissions or access to data.

## Open a pull request

Use `<type>/<kebab-case>` for the branch and [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/) for **every** commit and the PR title. For example, use `fix/redirect-loop` and `fix(api): reject redirect loops`. Supported types are `feat`, `fix`, `perf`, `revert`, `docs`, `style`, `refactor`, `test`, `build`, `ci` and `chore`. Dependabot may use its own branch prefix.

Put `!` before the colon for a breaking change, for example `feat(api)!: require a domain`. The PR title must also carry `!` if any commit uses it or a `BREAKING CHANGE:` footer. Choose the title for the highest release impact in the PR: it becomes the squash commit. Rebase rather than adding an automatic merge message.

Run `bun run check` and the affected tests. The check covers TypeScript, Biome, feature prerequisites and the API contract. Use `bun run test:unit`, `bun run test:component`, `bun run test:integration` or `bun run test:e2e` for the relevant layer. `bun run test:worker` builds and runs the Worker on local workerd with native D1.

Link the issue and feature directory. Include failures, fixes, verification, compatibility risks and any migration or rollback steps. Explain skipped checks. For prose changes, verify the examples and links. Never post credentials, private URLs, visitor records or production logs. Reviewers should check access control, data retention, concurrent writes, backend parity and redirect cost.

The **Merge gate** job combines contribution policy, application checks and native Linux and macOS builds for AMD64 and ARM64. Editing the PR title reruns the checks. The release workflow does not publish from a PR or push. A separate workflow publishes documentation on qualifying pushes to `main`.

### How we choose CI runners

CI tests each [download](specs/005-server-and-cli/spec.md) on its native CPU. The [pinned GitHub images](https://github.com/actions/runner-images#available-images) are `ubuntu-26.04` and `ubuntu-26.04-arm` for Linux, `macos-26-intel` and `macos-26` for Macs. Both Linux jobs exercise SQLite and PostgreSQL. If GitHub can’t assign a runner, retry the failed job and its dependents. All four builds are required.

The matrix follows shipped binaries, not [desktop traffic](https://gs.statcounter.com/os-market-share/desktop/worldwide). [Cloud workloads](https://www.datadoghq.com/state-of-containers-and-serverless/) and [Mac developer tools](https://formulae.brew.sh/analytics/homebrew-os-arch-ci/30d/) use both x86-64 and Arm. For [lower cost](https://docs.github.com/en/billing/reference/actions-runner-pricing), policy, the merge gate and Pages sync use `ubuntu-slim`. Builds, browser tests and release publication use full VMs because [Slim containers](https://docs.github.com/en/actions/reference/runners/github-hosted-runners#single-cpu-runners) have one CPU and can’t run Docker.

## Test Redis topologies

The Redis integration tests start disposable standalone, Cluster and Sentinel fixtures on loopback. Use a local Docker socket and pull the pinned image before running them:

```sh
docker pull redis:7.4-alpine@sha256:7f7d30b7fdd09467bac58198a1f166dd69789d348d4fe859cccb20e0cf287fbe
ZIPTWIG_REDIS_INTEGRATION=1 bun --no-env-file test test/integration/services/redis.test.ts
```

By default the tests run the native server from source. After `bun run build`, add `ZIPTWIG_REDIS_RUNTIME=binary` to the test command to exercise the compiled executable instead.

The shared query cache has a separate deployment test. Run it against the pinned Redis image above, or pull the pinned Valkey image and select `valkey`:

```sh
ZIPTWIG_QUERY_CACHE_INTEGRATION=redis bun --no-env-file test test/e2e/deployment/query-cache.test.ts
docker pull valkey/valkey:8.1-alpine@sha256:082126f460d612af52b7266ca1b20e870a2f03487c680fabd1d6c053f6d2d6b1
ZIPTWIG_QUERY_CACHE_INTEGRATION=valkey bun --no-env-file test test/e2e/deployment/query-cache.test.ts
```

## Test SQL Server storage

Use a disposable SQL Server 2022 Developer instance bound only to `127.0.0.1`. Export the mapped port as `ZIPTWIG_MSSQL_TEST_PORT` and the disposable `sa` password as `ZIPTWIG_MSSQL_TEST_PASSWORD`. Run `bun --no-env-file test ./test/integration/database/sqlserver.test.ts`. Each integration case creates and drops a separate database. Without either variable, only the configuration check runs. Remove the instance and unset both variables afterwards.

This is a native storage integration test, not part of the Shlink comparison below. For manual checks, follow the [SQL Server deployment guide](docs/deploy/index.md#sql-server-migrations) with a disposable ZipTwig database, not the operator’s database.

## Test MySQL and MariaDB storage

With a local Docker socket and the pinned Bun version, pull the two database images used by the deployment test:

```sh
docker pull mysql:8.4@sha256:40cbe63f35f4ebcf8261d4bf3eceabce8a7d0043fef38b36315206a0c91a60ea
docker pull mariadb:11.8@sha256:2b25eed044d8a905fc485627cd479a424b44561ae5f5a39b63cc3e89edbb20d8
bun run test:mysql
```

This opt-in test builds the executable and starts disposable databases on random loopback ports. It uses generated credentials, not your `DATABASE_URL`. It checks installation, restart, scoped access, concurrent redirects, reports and import replay, then removes the containers. It is separate from the Shlink comparison.

## Compare with Shlink

Use a local Docker socket, Docker Compose v2.24.4 or newer and disposable data. The comparison harness uses the exact PostgreSQL image pinned in the Compose override. Pull both images before starting the database matrix:

```sh
docker pull shlinkio/shlink:5.2.1@sha256:541d6ac3d3465e82588b716a48b3aa0d43ae5fec7c8b01ec78e8b185bef651f1
docker pull "$(docker compose -f compose.yaml -f compose.postgres.yaml config --no-interpolate --images postgres)"
bun run compare
```

This compares SQLite, PostgreSQL and D1 against Shlink on SQLite, then PostgreSQL against Shlink on PostgreSQL. It checks status, headers, bodies, redirects, pixels, CLI output and persistent state. Generated cases cover invalid inputs and competing writes. To replay a sequence, use `ZIPTWIG_SEED=521 bun run compare`, replacing `521` with the reported seed. To isolate CLI behavior after building, use `ZIPTWIG_MATRIX=1 bun --no-env-file test ./test/e2e/reference.test.ts -t 'Shlink CLI'`.

For client, proxy, outage and live-update checks, also install OpenSSL, `unzip` and sandboxed Chrome. Set `CHROME_EXECUTABLE_PATH` if needed. With the previous images available, run:

```sh
docker pull dunglas/mercure:v1.1.9@sha256:c897b2a65b8069a0fdd1c2c6b28da3fc027bf161fa32caafb07ce77514d9d30b
docker pull docker.io/oven/bun@sha256:87bb0c95059d336a4f0eeb75385e4035a6027e7323ac0d91587c2fa83e44123d
mkdir -p .local
client=shlink-web-client_4.9.1_dist.zip
curl -fsSL -o ".local/$client" "https://github.com/getshlink/shlink-web-client/releases/download/v4.9.1/$client"
ZIPTWIG_WEB_CLIENT=".local/$client" bun run test:e2e:external
```

Both comparisons write `.local/contract-coverage.json`. Review the [compatibility notes](docs/guide/compatibility.md) before changing an assertion. Local startup checks do not prove that hosted providers work. `bun run compare:upstream` checks the current Shlink release and schema digest without changing either pin.

## Automatic releases

Releases require a public repository, **protected `main`** and the repository variable `RELEASES_ENABLED=true`. Follow the [launch checklist](.github/launch/README.md) before enabling publication.

At **00:00 UTC on 1 January 2027**, the launch operator makes the repository public, protects `main` and dispatches [CI and releases](https://github.com/ziptwig/ziptwig/actions/workflows/ci.yml). The weekly Monday upstream check runs at 00:00 UTC and considers a release every other week starting **4 January 2027**. After launch time, **Run workflow → main** skips the wait for the next window, not the checks.

The first eligible release uses `v1.0.0`. After that, the highest-impact change since the last stable tag determines the version:

| Squash commit | Release |
| --- | --- |
| `!` or a breaking-change footer | Major |
| `feat` | Minor |
| `fix`, `perf`, `revert` | Patch |
| Only other changes, or no changes | No release |

Don’t edit the source version or push release tags. [git-cliff](https://git-cliff.org/) generates the changelog. CI stamps the selected version before testing. Only the publisher in `ziptwig/ziptwig` can write releases and images. It stages four archives, `CHANGELOG.md` and `SHA256SUMS` in a draft, verifies the multi-architecture image digest on GHCR and rechecks `main` before publishing the release and updating `latest`.

GitHub Releases and GHCR can fail independently. Inspect the draft, tag and image before retrying. Never reuse a published version. [GHCR visibility](https://docs.github.com/en/packages/learn-github-packages/configuring-a-packages-access-control-and-visibility) is separate from repository visibility. Get owner approval before making anything public.

Contributions use the [MIT license](LICENSE), except for files with their own terms, including [Spec Kit](.specify/LICENSE).
