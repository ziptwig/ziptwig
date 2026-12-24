# Agent documentation implementation plan

Keep publishing separate from API identity. Validate the build origin once in the VitePress configuration. Use the same origin for discovery files and page metadata. Leave GitHub Pages domain binding and the existing CNAME untouched.

Generate reference Markdown before route discovery so VitePress indexes real files. Rewrite only their source prefix. Convert the rendered main region rather than copying Vue templates, since the landing page, code groups, benchmark and license includes require rendering. Publish the exact pinned contracts alongside links to their licenses and ZipTwig differences.

## Constitution check

Reuse VitePress for local search, routing, metadata and the sitemap. Its local search skips virtual pages. Materialize the existing generators’ output rather than building a second index. The VitePress llms plugin processes Markdown before server rendering, so it cannot see the Vue landing page or benchmark. Use `node-html-parser` to select the rendered article and `node-html-markdown` to convert it. Limit project code to VitePress markup conventions, link targets and the task index.

Check the default and alternate origins, invalid inputs, route coverage, code samples and download contents. Exercise search and deep links in the built desktop and phone layouts. The constitution checks apply to public documentation only: no server, CLI, storage, credential or HTTP contract changes. Roll back by rebuilding the previous site configuration.
