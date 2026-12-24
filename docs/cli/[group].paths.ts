import catalog from '../../contract/cli.json'
import type { Definition, Option } from '../../src/adapters/cli/console/arguments'

const guide: Record<string, { title: string; intro: string }> = {
  _global: { title: 'Console and global options', intro: 'Discover commands, inspect usage or generate Bash, Fish and Zsh completion scripts.' },
  'api-key': { title: 'API keys', intro: 'Manage credentials stored in SQLite, PostgreSQL, SQL Server, MySQL or MariaDB. These commands do not change environment keys. See [key roles and rotation](/guide/security#use-scoped-api-keys).' },
  db: { title: 'Database maintenance', intro: 'These hidden commands initialize or migrate the ZipTwig schema. They do not provision a database service, import another shortener, or operate on D1. See [deployment and migrations](/deploy/).' },
  domain: { title: 'Domains', intro: 'Inspect short domains, configure fallback destinations and report on visits. Manage DNS, TLS and ingress independently.' },
  'env-var': { title: 'Environment inspection', intro: 'Inspect values recognized by the Shlink-compatible console. Use the [ZipTwig configuration reference](/deploy/configuration) to set up the server.' },
  integration: { title: 'Integrations', intro: 'Send a selected range of stored visits to Matomo. This is a manual transfer, not live tracking.' },
  'short-url': { title: 'Short URLs', intro: 'Manage short links in the selected database. When addressing an individual link, omit `--domain` for the default domain or supply its custom hostname and any non-default port.' },
  tag: { title: 'Tags', intro: 'Manage tags across the database or include tags when creating and editing an individual link.' },
  visit: { title: 'Visits', intro: 'Work with stored visit history. The `visit:orphan` and `visit:non-orphan` reports accept `--format=csv`, `paginated` (tables of up to 1,000 rows), or `full` (one table; the default). Prefer CSV or a paginated report for large datasets.' },
}

const notes: Record<string, string> = {
  _complete: 'The generated shell scripts call this hidden command. Use `completion` to set up completion instead of calling `_complete` directly.',
  completion: 'Follow the [Docker or standalone shell setup](/cli/#enable-shell-completion) so the generated script can call `ziptwig` on the host. Pass `bash`, `fish` or `zsh` explicitly.',
  help: 'Use `--format=json`, `xml`, `md` or `rst` for a structured or document format. The default `txt` is for interactive reading.',
  list: 'Use `list short-url` to see one group. The default text listing hides internal commands; both JSON forms include them. `--short --format=json` leaves each command’s `usage` array empty and omits its help and definitions. See [command discovery](/cli/) for which output to pipe from Docker.',
  'api-key:initial': 'Creates the first managed key if no managed key exists. Prefer `api-key:generate` for interactive setup: passing a secret as a positional argument can expose it in shell history or the process list.',
  'api-key:generate': 'Copy the secret from the command output into a secret manager; listing keys does not reveal the secret. Specify `--name` to identify the key later. `--domain-only` accepts a non-default domain. Use ISO 8601 dates with an explicit offset.',
  'api-key:disable': 'Supply the managed key name, not the credential itself. An interactive run can prompt for the name.',
  'api-key:delete': 'Deletion revokes the key but does not delete its links. Reusing the deleted name does not give a new key access to its links.',
  'api-key:rename': 'Renaming changes the display name but preserves the secret and ownership of existing links.',
  'db:create': 'Creates or initializes schema objects inside the selected ZipTwig database. For a database server, provision the database itself first.',
  'db:migrate': 'Use a migration role and follow the Docker or standalone instructions for [PostgreSQL](/deploy/#postgresql-migrations), [SQL Server](/deploy/#sql-server-migrations) or [MySQL and MariaDB](/deploy/#mysql-and-mariadb-migrations). SQLite also applies its migrations when opened.',
  'domain:redirects': 'This is an interactive editor. For automation, use the [domain redirect API](/api/domains#operation-setDomainRedirects). Supply the actual hostname and any non-default port, not `DEFAULT` or a URL.',
  'env-var:read': 'The recognized names and defaults follow the pinned Shlink console, not all ZipTwig runtime settings. The command can print secrets. Do not copy its output into logs or support requests.',
  'integration:matomo:send-visits': 'Set the [Matomo CLI variables](/deploy/configuration#maintenance-commands). Review the date range and Matomo destination before confirming the transfer. Repeating an overlapping range sends the same visits again. Check the printed summary for failures.',
  'short-url:delete': 'Deletion removes the link and its history. At or above the configured visit threshold, the CLI requires interactive confirmation. A non-interactive run leaves a protected link in place unless you pass `--ignore-threshold`.',
  'short-url:delete-expired': '`--dry-run` counts matches across all domains without deleting anything. `--evaluate-max-visits` also selects links that have reached their visit limit. This bulk command does not use the single-link deletion threshold. `--force` and `--no-interaction` skip the confirmation, not the deletion.',
  'short-url:import': [
    'Supported sources are `bitly`, `yourls`, `csv`, `shlink` and `kutt`. The importer asks for source-specific settings. Use a separate target database: a later error can leave earlier imports in place. Use HTTPS for remote sources; plain HTTP is accepted only on loopback.',
    'For CSV, include a `Long URL` column and identify each link with `Short code` or `Short URL`. `Title`, `Domain` and `Tags` are optional. Separate tags with `|`. Choose comma or semicolon at the prompt. CSV imports do not include visit history.',
    'For YOURLS, install the [Shlink import plugin](https://getshlink.org/documentation/advanced/import-short-urls/#yourls) on the source first. The standard YOURLS API does not expose the actions needed by the importer. The supplied username and password are sent in the query string; protect access logs.',
    'For Shlink, add `shlink --extended` after `short-url:import` for extra prompts about fallback redirects, API keys and link ownership. For keys, enter a SQLite snapshot path or `@/path/to/file` containing a read-only database connection URL. In Docker, the file must be readable inside the container. This ZipTwig-only flag is not part of the pinned catalog below. See [Migrate from Shlink](/guide/migration) for both commands and what transfers.',
  ].join('\n\n'),
  'short-url:create': 'Use `--find-if-exists` only if you are willing to reuse an existing link without changing it. The catalog’s `--no-forward-query` and `--no-no-forward-query` flags do not set query forwarding. Use the [create API](/api/links#operation-createShortUrl) to set `forwardQuery`.',
  'short-url:edit': 'Repeat `--tag` to replace the entire tag list. To remove all tags or set `forwardQuery`, use the [edit API](/api/links#operation-editShortUrl). For a destination-only edit, put `--auto-resolve-titles=false` before the command to prevent an implicit title lookup from updating the title and clearing omitted limits.',
  'short-url:manage-rules': 'Use the interactive editor to add, remove or reorder rules. For scripted changes, the [redirect-rule API](/api/rules#operation-setShortUrlRedirectRules) replaces the entire rule list.',
  'short-url:resolve': 'Reads the stored destination without following the short link or recording a visit. To test a conditional redirect, make an HTTP `HEAD` request with the relevant headers and query parameters.',
  'short-url:visits': 'Use `--format=csv` for a file export or `--format=paginated` for tables of up to 1,000 rows. The default `full` renders a single table.',
  'short-url:visits-delete': 'Permanently deletes the selected link’s visit history, not the link itself.',
  'visit:download-db': 'Downloads or refreshes the local GeoLite2 City database. See [the GeoLite settings](/deploy/configuration#maintenance-commands). This command does not change visit records.',
  'visit:locate': 'Updates stored locations. `--retry` includes visits whose previous lookup yielded no location; add `--all` to also recalculate existing locations. Output may include stored IP addresses.',
  'visit:orphan-delete': 'Permanently deletes all orphan visit records for the selected database.',
}

// JSON inference inserts optional keys in the union of command option maps.
const commands = catalog.commands as unknown as Definition[]
const globalCommand = commands.find(command => command.name === 'tag:list')
if (!globalCommand) throw new Error('Missing global option definitions in the CLI catalog')
const globalOptions = globalCommand.definition.options
const plain = (value: string) => value.replace(/<\/?(?:info|comment|error|question)>|<\/>/g, '')
const code = (value: string) => `\`${value}\``
const cell = (value: string) => plain(value).replaceAll('|', '\\|').replace(/\s*\n\s*/g, ' ')
const shownDefault = (value: unknown) => value == null ? 'None' : code(JSON.stringify(value))

function table(columns: string[], rows: string[][]) {
  return [columns, columns.map(() => '---'), ...rows].map(row => `| ${row.map(cell).join(' | ')} |`).join('\n')
}

// Describe the installed commands in the present tense without editing the upstream catalog.
const fieldHelp: Record<string, Record<string, string>> = {
  completion: { shell: 'Shell type, such as bash. Defaults to $SHELL.' },
  'api-key:generate': { '--name': 'Unique name for this API key.' },
  'domain:list': { '--show-redirects': 'Show the “not found” redirects for each domain.' },
  'integration:matomo:send-visits': {
    '--since': 'Send visits from this date onward, inclusive.',
    '--until': 'Send visits up to and including this date.',
  },
  'short-url:create': {
    '--domain': 'Domain for this short URL.',
    '--custom-slug': 'Use this slug instead of a generated short code.',
    '--short-code-length': 'Length of the generated short code. Ignored with --custom-slug.',
    '--find-if-exists': 'Return a matching link if one exists instead of creating a new one.',
  },
  'short-url:list': { '--show-domain': 'Show each domain. DEFAULT denotes the default domain.' },
  'short-url:visits-delete': { 'short-code': 'Short code of the link whose visits you want to delete.' },
  'visit:locate': {
    '--retry': 'Retry visits for which the previous location lookup found no match.',
    '--all': 'With --retry, look up all visits, including those with a known location.',
  },
}
const linkSettings: Record<string, string> = {
  '--valid-since': 'Start of the validity period. Earlier requests return not found.',
  '--valid-until': 'End of the validity period. Later requests return not found.',
  '--max-visits': 'Maximum number of visits for this link.',
  '--crawlable': 'Include this short URL in robots.txt as an Allow entry.',
}

function optionRow(option: Option, command: string) {
  const settings = command === 'short-url:create' || command === 'short-url:edit' ? linkSettings : undefined
  return [
    [option.shortcut, option.name].filter(Boolean).map(code).join(', '),
    fieldHelp[command]?.[option.name] ?? settings?.[option.name] ?? option.description,
    shownDefault(option.default),
    option.is_multiple ? 'Yes' : 'No',
  ]
}

const optionColumns = ['Option', 'Description', 'Default', 'Repeatable']

function usageBlock(label: string, prefix: string, usage: string[]) {
  const lines = usage.map(args => `${prefix} ${args}`)
  return ['```text [' + label + ']', ...lines, '```'].join('\n')
}

export default {
  paths() {
    return catalog.namespaces.map(namespace => {
      const page = guide[namespace.id]
      if (!page) throw new Error(`Missing CLI page for ${namespace.id}`)
      const sections = [
        `---\ntitle: ${page.title} CLI\ndescription: ${JSON.stringify(page.intro.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replaceAll('`', ''))}\n---`,
        `# ${page.title}`,
        page.intro,
        'The Docker examples use a running container named `ziptwig`. Use `docker exec -it` for interactive prompts and omit `-it` in scripts or when redirecting output.',
        '[Run the CLI against the intended database](/cli/#choose-the-database-first) and consult the [global options](/cli/console#global-options) for flags shared by commands.',
      ]
      if (namespace.id === '_global') sections.push(
        '## Global options',
        table(optionColumns, Object.values(globalOptions).map(option => optionRow(option, '_global'))),
        '`--version` reports the pinned Shlink console version. The readiness response reports ZipTwig’s own application version. Do not treat `--no-interaction` as a dry run.',
      )
      for (const command of commands) {
        if (!namespace.commands.includes(command.name)) continue
        const anchor = command.name.replaceAll(':', '-').replace(/^_/, '')
        const description = command.name === 'db:create' ? 'Initialize the database schema.'
          : command.name === 'db:migrate' ? 'Apply database schema migrations.' : command.description
        sections.push(`## ${code(command.name)} {#command-${anchor}}`, plain(description).trim())
        if (command.hidden) sections.push('Hidden from the default text listing. Included in JSON listings.')
        const interactive = ['short-url:import', 'short-url:manage-rules', 'domain:redirects'].includes(command.name)
        sections.push(
          '::: code-group',
          usageBlock('Docker', `docker exec ${interactive ? '-it ' : ''}ziptwig /usr/local/bin/ziptwig`, command.usage),
          usageBlock('Standalone', './ziptwig', command.usage),
          ':::',
        )
        if (notes[command.name]) sections.push(notes[command.name])
        const args = Object.values(command.definition.arguments)
        if (args.length) sections.push(table(['Argument', 'Description', 'Required in usage', 'Default'], args.map(arg => [
          code(arg.name), fieldHelp[command.name]?.[arg.name] ?? arg.description, arg.is_required ? 'Yes' : 'No', shownDefault(arg.default),
        ])))
        const options = Object.entries(command.definition.options).filter(([name]) => !Object.hasOwn(globalOptions, name))
        if (options.length) sections.push(table(optionColumns, options.map(([, option]) => optionRow(option, command.name))))
      }
      return { params: { group: namespace.id === '_global' ? 'console' : namespace.id }, content: sections.join('\n\n') }
    })
  },
}
