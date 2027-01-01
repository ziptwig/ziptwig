# Browser tools and API discovery plan

Register tools once per document on the built site. Use the browser’s WebMCP interface when available. Load VitePress’s existing MiniSearch index only on demand. It stores heading titles and links but not the usage examples or parameter tables needed for lookups. Export just the named command and operation sections during the existing HTML-to-Markdown conversion. Read these static files on demand, never interpolating input into a URL.

Use the existing publication origin and discovery workflow for the [RFC 9727](https://www.rfc-editor.org/rfc/rfc9727) linkset. Identify the self-hosted API by its base URL documentation. GitHub Pages cannot set the required `application/linkset+json` response type. This site documents a contract, not a hosted API.

## Constitution check

The existing search, rendered reference and pinned contracts remain authoritative. No credentials, storage migration or server changes are needed. Check default and alternate origins, valid and missing entries, malformed inputs, browser registration, search without WebMCP and the published links. Rebuild the previous site to roll back. Publication requires separate approval.
