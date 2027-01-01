<p align="center">
  <img src="docs/public/apple-touch-icon.png" width="84" height="84" alt="">
</p>

<h1 align="center">ZipTwig</h1>

<p align="center">
  Run a URL shortener on your own domain. Manage links from the command line or through ZipTwig’s HTTP API.
</p>

<p align="center">
  <a href="https://github.com/ziptwig/ziptwig/actions/workflows/ci.yml"><img src="https://github.com/ziptwig/ziptwig/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI and releases"></a>
</p>
<p align="center">
  <a href="https://www.producthunt.com/products/ziptwig?embed=true&amp;utm_source=badge-featured&amp;utm_medium=badge&amp;utm_campaign=badge-ziptwig"><img src="https://api.producthunt.com/widgets/embed-image/v1/featured.svg?post_id=1394476&amp;theme=light" alt="ZipTwig on Product Hunt" width="250" height="54"></a>
</p>

<p align="center">
  <a href="https://ziptwig.github.io/">Website and docs</a> ·
  <a href="docs/guide/getting-started.md">Getting started</a> ·
  <a href="https://github.com/ziptwig/ziptwig/releases">GitHub Releases</a> ·
  <a href="docs/api/index.md">REST API</a> ·
  <a href="docs/cli/index.md">CLI</a> ·
  <a href="docs/guide/migration.md">Migrate from Shlink</a>
</p>

Give a campaign a short address like `go.example.org/summer`. You can [change the destination](https://ziptwig.github.io/guide/links#edit-a-disposable-link) without reprinting a QR code that contains the short address. Redirect rules can send visitors to different pages by country or device when that information is available. You can choose which visit details to record or turn off tracking.

The server and CLI ship in one executable. Start with SQLite on a single host, use a shared database across native instances (PostgreSQL, [SQL Server](docs/deploy/index.md#sql-server-migrations), [MySQL or MariaDB](docs/deploy/index.md#mysql-and-mariadb-migrations)), or run on Cloudflare Workers with D1. No separate dashboard is required.

## Install ZipTwig

Start with **Docker**. You can build the image from this checkout without installing Bun. To run ZipTwig without a container, use the **standalone executable**.

For this local example, open Bash or Zsh and generate an administrator key. Save it somewhere private and reuse it when you restart the server.

```sh
export API_KEY="$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')"
export DEFAULT_ORIGIN=http://127.0.0.1:8787
```

### Docker

For a published image, set `image` to its pinned reference (for example, `image=ghcr.io/ziptwig/ziptwig:v1.0.0`) and skip the build. To build from a checkout, run these commands from the repository root:

```sh
image=ziptwig:local
docker build -t "$image" .
```

Start the server with the image you chose:

```sh
docker run -d --name ziptwig -p 127.0.0.1:8787:8080 \
  -e API_KEY -e DEFAULT_ORIGIN -v ziptwig-data:/var/lib/ziptwig \
  "$image"
```

The named volume keeps your links when you replace the container. See [Docker Compose, PostgreSQL and Podman](docs/deploy/containers.md) for other setups.

### Standalone executable

Download the archive for your platform and `SHA256SUMS` from the same [GitHub release](https://github.com/ziptwig/ziptwig/releases). For private downloads, use the [authenticated instructions](docs/guide/getting-started.md#standalone-binary). If you don’t have access to a release, [build the Docker image](#docker) from your checkout.

For a public release on Linux AMD64 with glibc, run these commands in an empty directory:

```sh
base=https://github.com/ziptwig/ziptwig/releases/latest/download
archive=ziptwig-linux-amd64.tar.gz
curl -fLO "$base/$archive" && curl -fLO "$base/SHA256SUMS"
```

For other platforms, choose the [matching archive](docs/guide/getting-started.md#standalone-binary). [Verify the checksum](docs/guide/getting-started.md#standalone-binary) before extracting the archive and starting the server:

```sh
tar -xzf "$archive"
./ziptwig --default-origin "$DEFAULT_ORIGIN" &
ziptwig_pid=$!
```

ZipTwig creates `.local/ziptwig.sqlite` in the current directory. Start it from the same directory next time, or pass `--sqlite-path` with an absolute path.

## Create your first link

In the same shell, check that `/rest/health` reports `"status":"pass"`. Then use curl 7.82 or newer to create and visit a link:

```sh
curl "$DEFAULT_ORIGIN/rest/health"
printf 'X-Api-Key: %s\n' "$API_KEY" | \
  curl -H @- "$DEFAULT_ORIGIN/rest/v3/short-urls" \
  --json '{"longUrl":"https://example.org/article","customSlug":"article"}'
curl -i "$DEFAULT_ORIGIN/article"
```

Expect `302 Found` and `Location: https://example.org/article`. That last request counts as a visit. Use `curl -I` instead to check a destination without recording a visit. The [first-link guide](docs/guide/getting-started.md#read-the-report) shows how to read the report.

### Use the CLI

The CLI opens the database directly with administrator access. Run **one** of these commands, depending on how you started the server:

```sh
# Docker
docker exec ziptwig /usr/local/bin/ziptwig short-url:resolve article

# Standalone
./ziptwig --default-origin "$DEFAULT_ORIGIN" short-url:resolve article
```

Use `list` to discover commands and `help short-url:create` to inspect options. Stop the Docker container with `docker stop ziptwig` or the standalone server with `kill "$ziptwig_pid"`.

### Use ZipTwig with an AI agent

From the project where you use your agent, install the [ZipTwig skills](skills/) with the [Skills CLI](https://github.com/vercel-labs/skills). Replace `/path/to/ziptwig` with the checkout’s absolute path:

```sh
bunx skills add /path/to/ziptwig
```

Choose a skill for the task:

| Skill | Use it for |
| --- | --- |
| `ziptwig-api` | [HTTP API](docs/api/index.md) requests with a scoped key, remote management and Cloudflare D1 |
| `ziptwig-cli` | Local link, tag, domain and redirect management |
| `ziptwig-server` | Installation, deployment, configuration, schema migrations and health checks |
| `ziptwig-visits` | Reports, exports, retention, geolocation and live updates |
| `ziptwig-keys` | Managed API keys and deployment credentials |
| `ziptwig-import` | Imports from Shlink, CSV, Bitly, YOURLS or Kutt |

To install one skill for one agent, append `--skill ziptwig-api --agent codex` or substitute your agent's name. Skills supply instructions, not the executable or credentials. The native CLI has administrator access to the database. Use `ziptwig-api` instead when the agent must respect key restrictions.

### Connect a Shlink client

ZipTwig targets the HTTP API of [Shlink 5.2.1](https://github.com/getshlink/shlink/releases/tag/v5.2.1). The comparison suite covers examples for all 26 operations in that version’s API. Input validation, defaults and some edge cases differ. Check the [compatibility notes](docs/guide/compatibility.md) and test your client before switching.

To move an existing installation, [import from Shlink](docs/guide/migration.md) into a separate ZipTwig database. Never point ZipTwig at Shlink's live tables.

## Documentation

- [Links and rules](docs/guide/links.md): use a custom domain, organize links with tags and route a campaign.
- [Analytics](docs/guide/analytics.md): filter visits, limit data collection and subscribe to live updates.
- [Deployment](docs/deploy/index.md): choose storage, configure HTTPS and plan backups.
- [Configuration](docs/deploy/configuration.md) and [security](docs/guide/security.md): set environment variables, scope keys and restrict proxy trust.
- [Troubleshooting](docs/guide/troubleshooting.md): diagnose startup failures, unexpected redirects and missing visits.

## Contributing

See [Contributing](CONTRIBUTING.md) for development setup, the searchable documentation site, compatibility tests and [automatic releases](CONTRIBUTING.md#automatic-releases). Follow the [Code of Conduct](CODE_OF_CONDUCT.md) and [report vulnerabilities privately](SECURITY.md).

The [MIT license](LICENSE) covers ZipTwig. The [upstream API document, command catalog and other bundled assets](docs/licenses.md) retain their own licenses.
