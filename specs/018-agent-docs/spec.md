# Documentation for agents

An agent starting at the public site can find the right operation, distinguish Docker commands from standalone commands and cite the published page without running JavaScript.

This extends feature 002, FR-017. Existing HTTP clients, CLI users and documentation links keep their current behavior. Today, searching for `customSlug` finds guides but misses the operation that accepts it.

- FR-001: Use one HTTPS origin for each root-hosted build. Default to GitHub Pages. Reject credentials, paths, query strings and fragments. Changing hosts must not change API problem identifiers or the pinned Shlink contracts.
- FR-002: Index generated API operations, problems and CLI commands in local search. Preserve existing links and anchors. Distinguish CLI and API titles.
- FR-003: Give every sitemap page a canonical URL, structured data and a Markdown alternative. Preserve instructions, command labels, tables, licenses and links without repeating the navigation.
- FR-004: Advertise the sitemap in robots.txt. Provide a task-oriented index, a complete text bundle, downloadable upstream contracts and ZipTwig compatibility notes. Explain prerequisites and safe agent access before installation.

Success means a search for `customSlug` finds the create operation and both a default and a custom build expose matching links throughout. A domain change must not send readers back to the previous site.
