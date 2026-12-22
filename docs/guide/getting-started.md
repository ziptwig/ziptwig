---
description: Run ZipTwig locally with SQLite, create a short URL and verify the redirect and visit count.
---

# Getting started

Choose **Docker** or the **standalone binary**. Both include the server and the CLI. You don’t need Bun or a source checkout.

Open [ZipTwig Releases](https://github.com/rafalopilowski1/ziptwig/releases) for official downloads. While the repository is private, sign in with an account that has access. Before the first release, [build from source](/deploy/#build-from-source).

Use one Bash or Zsh session with [curl 7.82 or newer](https://curl.se/docs/manpage.html#--json). The examples create a local SQLite database. If you already have a server, set `DEFAULT_ORIGIN` and `API_KEY` for that installation and [skip to link creation](#create-a-short-link).

## Start a local server

Generate a private administrator key for this installation. Keep it across restarts. Don’t use a shell with production database settings.

```sh
export API_KEY="$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')"
export DEFAULT_ORIGIN=http://127.0.0.1:8787
```

### Docker

The image supports Linux on AMD64 and ARM64. For a private package, [sign in to GHCR](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry#authenticating-to-the-container-registry) first. Use the latest stable image for this walkthrough, or replace `latest` with the exact release tag.

```sh
image=ghcr.io/rafalopilowski1/ziptwig:latest
docker pull "$image"
docker run -d --name ziptwig -p 127.0.0.1:8787:8080 \
  -e API_KEY -e DEFAULT_ORIGIN -v ziptwig-data:/var/lib/ziptwig "$image"
```

The named volume keeps your links when you replace the container. Continue to [check the server](#check-the-server).

### Standalone binary

Download `SHA256SUMS` and **one** archive from the same release into an empty directory. Use `uname -sm` to choose:

| System | Archive |
| --- | --- |
| Linux x86_64 (glibc) | `ziptwig-linux-amd64.tar.gz` |
| Linux aarch64 (glibc) | `ziptwig-linux-arm64.tar.gz` |
| macOS Apple silicon | `ziptwig-darwin-arm64.tar.gz` |
| macOS Intel | `ziptwig-darwin-amd64.tar.gz` |

Verify the archive before extracting it. Run the following in the download directory:

```sh
archive=$(echo ziptwig-*.tar.gz)
if command -v sha256sum >/dev/null; then
  sha256sum --check --ignore-missing SHA256SUMS
else
  grep -F "  $archive" SHA256SUMS | shasum -a 256 -c -
fi
```

Continue only if your archive shows `OK`. Mac builds aren’t notarized. If local policy requires notarization, use Docker.

```sh
tar -xzf "$archive"
./ziptwig &
ziptwig_pid=$!
```

The server creates `.local/ziptwig.sqlite` in the current directory. It reads exported settings, not `.env`.

## Check the server

```sh
curl "$DEFAULT_ORIGIN/rest/health"
```

Look for `"status":"pass"`. If the connection fails or you see `503`, [check the listener and database](/guide/troubleshooting#server-startup).

## Create a short link

In `http://127.0.0.1:8787/article`, the short code is `article`. Set `customSlug` to choose that part of the link, or omit it to let ZipTwig generate a short code.

```sh
curl "$DEFAULT_ORIGIN/rest/v3/short-urls" \
  -H "X-Api-Key: $API_KEY" \
  --json '{
    "longUrl": "https://example.org/article",
    "customSlug": "article",
    "tags": ["docs"]
  }'
```

Expect `200 OK`. Here are the fields you’ll use next:

```json
{
  "shortUrl": "http://127.0.0.1:8787/article",
  "shortCode": "article",
  "longUrl": "https://example.org/article",
  "tags": ["docs"]
}
```

Share `shortUrl` with visitors. Use `shortCode` in API paths.

If you get [`non-unique-slug`](/api/error/non-unique-slug), another link on this domain already uses `article`. If it’s the link you created earlier, continue below. Otherwise, change `customSlug`, retry the request and replace `article` in the following commands with the returned `shortCode`.

## Check the redirect

```sh
curl -i "$DEFAULT_ORIGIN/article"
```

```http
HTTP/1.1 302 Found
Location: https://example.org/article
```

Lowercase `-i` shows the headers. This `GET` counts one visit but doesn’t follow the redirect. To check a destination **without** counting a visit, use uppercase `-I` instead. It sends `HEAD`.

## Read the report

```sh
curl "$DEFAULT_ORIGIN/rest/v3/short-urls/article/visits" \
  -H "X-Api-Key: $API_KEY"
```

On a fresh database, `visits.pagination.totalItems` is `1`. Each additional tracked `GET` adds another visit. If the count is off, [check tracking and report filters](/guide/troubleshooting#visit-count).

Keep the server running to [edit a link and add rules](/guide/links) or [filter visit reports](/guide/analytics).

## Inspect the link with the CLI

Run the command for your installation. Expect `article` and its `docs` tag. The [CLI](/cli/) opens the database directly, so use the running container or the directory where you started the binary.

::: code-group

```sh [Docker]
docker exec ziptwig /usr/local/bin/ziptwig short-url:list --show-tags
```

```sh [Standalone]
./ziptwig short-url:list --show-tags
```

:::

## Stop or restart

::: code-group

```sh [Docker]
docker stop ziptwig
docker start ziptwig
```

```sh [Standalone]
kill "$ziptwig_pid"
./ziptwig &
ziptwig_pid=$!
```

:::

The first command stops the server without deleting your data. Run the remaining commands to restart. For a permanent installation, store the key in a secret manager, [choose a deployment](/deploy/) and [secure the public endpoint](/guide/security).
