---
version: alpha
name: ZipTwig
description: Public website and HTTP API documentation for self-hosters and client developers.
colors:
  primary: "#194DC7"
  on-primary: "#FFFFFF"
  accent: "#FF7445"
  light:
    surface: "#F9FBFF"
    text: "#112544"
    secondary: "#41526C"
    link: "#1642B1"
    divider: "#D3DEEC"
  dark:
    surface: "#0E1B31"
    text: "#F2F7FF"
    secondary: "#C1CFE5"
    link: "#A4CAFF"
    divider: "#344967"
  ticket:
    paper: "#C1DCFF"
    ink: "#122443"
    header: "#193868"
typography:
  display:
    fontFamily: DM Sans
    fontSize: 4.5rem
    fontWeight: 780
    lineHeight: 1.04
    letterSpacing: -0.04em
  body:
    fontFamily: DM Sans
    fontSize: 1rem
    lineHeight: 1.75
  code:
    fontFamily: IBM Plex Mono
    fontSize: 0.875rem
    fontWeight: 400
rounded:
  control: 9px
  terminal: 12px
  ticket: 18px
spacing:
  small: 8px
  medium: 16px
  large: 24px
  section: 64px
components:
  page:
    backgroundColor: "{colors.light.surface}"
    textColor: "{colors.light.text}"
    typography: "{typography.body}"
  page-dark:
    backgroundColor: "{colors.dark.surface}"
    textColor: "{colors.dark.text}"
    typography: "{typography.body}"
  description:
    textColor: "{colors.light.secondary}"
  description-dark:
    textColor: "{colors.dark.secondary}"
  link:
    textColor: "{colors.light.link}"
  link-dark:
    textColor: "{colors.dark.link}"
  divider:
    backgroundColor: "{colors.light.divider}"
    height: 1px
  divider-dark:
    backgroundColor: "{colors.dark.divider}"
    height: 1px
  mark:
    backgroundColor: "{colors.accent}"
    rounded: "{rounded.control}"
  preview-header:
    backgroundColor: "{colors.ticket.header}"
    textColor: "{colors.on-primary}"
  primary-action:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    rounded: "{rounded.control}"
  link-preview:
    backgroundColor: "{colors.ticket.paper}"
    textColor: "{colors.ticket.ink}"
    rounded: "{rounded.ticket}"
---

## Overview

ZipTwig serves people deciding where to host short links and developers connecting a Shlink client. Show example short links on fictional domains. The documentation site never creates links or asks for credentials.

## Colors

Use navy for reading and blue for actions. Reserve orange for the fork in the wordmark and the ticket backing. Keep the ticket legible in both themes. Use the shared [theme variables](docs/.vitepress/theme/site.css), not a new palette per page. Check text contrast at 4.5:1 or better and large text, focus indicators and control boundaries at 3:1 or better.

## Typography

Serve DM Sans and IBM Plex Mono locally. Reserve monospace for commands, identifiers and addresses. The display size is a ceiling. Adjust the line breaks and available width before tightening tracking. Keep API names intact, including brackets in `tags[]`. Let long paths wrap and wide tables scroll within the article.

## Layout

On the [home page](docs/.vitepress/theme/Landing.vue), put the local setup action beside the example ticket. On narrow screens, put the action first and the ticket immediately below. Stack the domains vertically with one short link per row. Elsewhere, use VitePress navigation, local search, article outline, code blocks and previous/next links. Keep a single reading column between the navigation and outline.

## Elevation & Depth

The orange backing sheet belongs to the ticket. Keep articles flat. Group related controls by proximity rather than placing every block in a panel.

## Shapes

Use the official `@lucide/vue` components for new icons, imported by name. Keep the existing VitePress controls. The `Split` mark represents redirect routing. Don't draw replacement SVGs or use text glyphs as icons.

## Motion & Micro-interaction

Keep the ticket static. Make the guide link visible without hovering and give it a clear keyboard focus indicator.

## Voice & Content Strategy

Name the task and its outcome. Prefer “Run locally” to a vague invitation. Use a short paragraph, then a real command and its expected result. Distinguish an example from a request that changes data. Give the scope of compatibility claims and link to limitations. Avoid decorative labels, invented metrics, repeated feature cards and slogans that would fit any developer tool.

## Components

Use [VitePress configuration](docs/.vitepress/config.ts) for navigation and the [pinned schema](contract/open-api-spec.json) for the [API reference](docs/api/%5Bgroup%5D.paths.ts). Keep the reserved `.test` addresses as plain text and link the stub to the [custom-domain guide](docs/guide/links.md#use-a-custom-domain). Give controls visible labels and hide decorative icons from assistive technology.

## Do's and Don'ts

- Build with `bun run docs:build`. Check the preview at phone and desktop sizes in light and dark mode. Try keyboard navigation, search and a long parameter. Follow the ticket link and a deep link to an operation. Check that the headings are visible below the header and that the site makes no requests to a shortener.
- Keep these tokens and the theme in sync. Validate this file with `bunx --bun @google/design.md@0.5.0 lint DESIGN.md` using the [Google DESIGN.md format](https://github.com/google-labs-code/design.md).
- Use the two upstream skills linked in [AGENTS.md](AGENTS.md). Keep product decisions here rather than editing their instructions.

### Skill sources and updates

| Local skill | Pinned upstream | Files to retain |
| --- | --- | --- |
| [Frontend design](.agents/skills/internal/ziptwig/website/frontend-design/SKILL.md) | [Anthropic Skills](https://github.com/anthropics/skills/tree/c82f95bc9d46711013adb11f692bcd915f559ce0/skills/frontend-design) | `SKILL.md`, `LICENSE.txt` |
| [Web design guidelines](.agents/skills/internal/ziptwig/website/web-design-guidelines/SKILL.md) | [Vercel Agent Skills](https://github.com/vercel-labs/agent-skills/tree/18e8440f8e9eebe072fe1617bf19af957e942a97/skills/web-design-guidelines) | `SKILL.md`, `references/command.md`, [guidelines license](https://github.com/vercel-labs/web-interface-guidelines/blob/434b7f91364665f2f733b310ec54809bf8f37937/LICENSE) |

For an update, review the upstream changes and license at a new commit. Replace the listed files together as regular files, check the bundled rules against the checksum in Vercel’s skill and update the links above. Recheck the UI before adopting new guidance. Don't add global hooks or symlinks.
