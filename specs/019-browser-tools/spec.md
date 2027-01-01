# Browser tools and API discovery

An agent visiting the docs can find a command or API operation without a key or a running server. Today the search box works, but browsers find no tools and `/.well-known/api-catalog` returns 404. This extends 018-agent-docs FR-002 and FR-004. It changes no server, CLI or storage behavior.

- FR-001: On the published site, offer read-only WebMCP tools for documentation search, CLI command lookup and API operation lookup. Search for `customSlug` must find the create operation. Looking up `short-url:create` must show its usage, not `short-url:delete`. Looking up `createShortUrl` must show the method, path and access requirements. Include a working section link with each result.
- FR-002: Keep input local. Never run commands, contact an installation or fetch a user-supplied URL. Reject empty and oversized queries, bound results and return no matches for unknown names. Browsers without WebMCP keep ordinary search and navigation.
- FR-003: Publish a JSON linkset at `/.well-known/api-catalog` and link to it from the site and task index. Point to the pinned Shlink document, ZipTwig API guide and compatibility notes on the configured origin. Do not advertise a live ZipTwig installation on the docs host.
