import { STATUS_CODES } from 'node:http'
import { z } from 'zod'
import contract from '../../contract/open-api-spec.json'
import { groups } from '../.vitepress/groups'

const field = z.object({
  type: z.union([z.string(), z.array(z.string())]).optional(),
  enum: z.array(z.string()).optional(),
  items: z.object({ type: z.string().optional() }).optional(),
})
const object = z.object({
  properties: z.record(z.string(), field).optional(),
  required: z.array(z.string()).optional(),
})
const schema = object.extend({ allOf: z.array(object).optional() })
const payload = z.object({
  content: z.object({ 'application/json': z.object({ schema }).optional() }).optional(),
})
const operation = z.object({
  operationId: z.string(),
  tags: z.array(z.string()),
  summary: z.string(),
  security: z.array(z.unknown()).optional(),
  parameters: z.array(z.object({
    name: z.string(), in: z.string(), required: z.boolean().optional(), schema: field,
  })).optional(),
  requestBody: payload.optional(),
  responses: z.record(z.string(), payload),
})
type Operation = z.infer<typeof operation>
const routes = z.record(z.string(), z.record(z.string(), operation)).parse(contract.paths)
const descriptions: Record<string, string> = {
  links: 'Create, look up, filter, edit and delete short links with the ZipTwig API.',
  rules: 'Read or replace the ordered redirect rules for a short link.',
  tags: 'List, rename and delete tags, or compare their link and visit counts.',
  visits: 'Query visit totals, filter reports and delete visit history.',
  domains: 'List short domains and set fallback URLs for missing links and pages.',
  mercure: 'Request credentials for a private Mercure event stream.',
  health: 'Check whether ZipTwig and its database are ready to serve requests.',
  redirects: 'Check a destination, follow a short link or record a tracking pixel visit.',
}
const titles: Record<string, string> = {
  shortenUrl: 'Single-step shortening',
  getShortUrl: 'Get a short link',
  setDomainRedirects: 'Set fallback redirects',
  mercureInfo: 'Get a subscription token',
  health: 'Check readiness',
  shortUrl: 'Follow a short link',
  trackShortUrl: 'Request a tracking pixel',
}
const notes: Record<string, string> = {
  listShortUrls: 'Read `shortUrls.data` and `shortUrls.pagination`. See [filter examples](/guide/links#find-links-by-tag-domain-and-status).',
  createShortUrl: 'Set `customSlug` to choose the short code, or omit it to let ZipTwig generate one. No two links on the same domain can use the same short code. [Create your first link](/guide/getting-started#create-a-short-link).',
  shortenUrl: 'Prefer POST. This operation puts the key in the URL and creates a link. Send exactly one `apiKey`. The `txt` format returns plain text. Do not use this endpoint to check whether a destination already has a short link.',
  getShortUrl: 'Use the `shortCode` from creation, not the full URL. Pass `domain` only for a custom hostname.',
  deleteShortUrl: 'A [422 problem](/api/error/invalid-short-url-deletion) means the deletion threshold protects this link.',
  editShortUrl: 'Omitted fields stay unchanged. Providing `tags` replaces the list.',
  setShortUrlRedirectRules: 'Replaces every rule. An empty list or omitted `redirectRules` clears them. ZipTwig also accepts PATCH with the same body and response. See [rule syntax and priority](/guide/links#route-a-campaign-to-another-destination).',
  listTags: 'Read tag names from `tags.data`. For link and visit counts, use [tag statistics](#operation-tagsWithStats).',
  renameTag: 'Send `oldName` and `newName` together. A successful rename returns no body.',
  deleteTags: 'Repeat `tags[]` to select multiple names. This removes tags, not the links they label.',
  tagsWithStats: 'Each item in `tags.data` contains `tag`, `shortUrlsCount` and `visitsSummary`.',
  getGlobalVisits: 'Compare `visits.nonOrphanVisits` and `visits.orphanVisits`. Each provides `total`, `bots` and `nonBots`.',
  listDomains: 'Read `domains.data`. Use the hostname, not a full URL, for per-domain lookups.',
  getShortUrlVisits: 'Read `visits.data` and `visits.pagination`. Omit `excludeBots` to include bots. See [report examples](/guide/analytics).',
  deleteShortUrlVisits: 'Permanently removes the visit history of the selected link.',
  deleteOrphanVisits: 'Permanently removes visits not associated with a short link. A key configured without access to orphan visits deletes none and receives `deletedVisits: 0`.',
  setDomainRedirects: 'Send a hostname, not a URL, in `domain`. This does not provision DNS or TLS. A domain-scoped key cannot update another domain and receives a [404 problem](/api/error/domain-not-found).',
  mercureInfo: 'Read the subscriber credential from `token`, not the upstream schema’s `jwt`. A configured hub refuses restricted keys with a [403 problem](/api/error/forbidden). Without a hub, expect a [501 problem](/api/error/mercure-not-configured). See [live updates](/guide/analytics#subscribe-to-live-updates-with-mercure).',
  health: 'The service returns `application/health+json`, including `status`, `version`, `shlinkVersion` and `links`. A ready database and default domain yield `200` with `status: "pass"`; a failed check yields `503` with `status: "fail"`. The versioned health paths (`/rest/v1/health`, `/rest/v2/health` and `/rest/v3/health`) also work.',
  shortUrl: 'Read the `Location` header. The default redirect is `302`; `REDIRECT_STATUS_CODE` also accepts `301`, `307` and `308`. Use HEAD to check the destination without recording a visit. If no link or fallback destination applies, expect HTML with `404`, not an API problem document.',
  trackShortUrl: 'Returns `image/gif` even if no link matches the short code. HEAD returns no body and does not record a visit. Check the [visit report](/guide/analytics) to confirm that ZipTwig recorded a visit.',
}

// ZipTwig responses not listed explicitly for these operations in the pinned schema.
const additionalStatuses: Record<string, number[]> = {
  shortenUrl: [400],
  setDomainRedirects: [404],
  mercureInfo: [403],
  shortUrl: [301, 307, 308, 404],
}

const robots = [
  '## Read robots.txt {#operation-robots}',
  '<p class="endpoint" translate="no"><strong>GET</strong> <code>/robots.txt</code></p>',
  '**Access:** Public',
  'Returns `200` and `text/plain` with crawl directives for the configured user agents. Include `BASE_PATH` before `/robots.txt` when the service is mounted under a path.',
  'Directives reflect the [crawler settings](/deploy/configuration#short-codes-and-redirects). They are not access controls.',
].join('\n\n')

function fields(input?: z.infer<typeof schema>) {
  const parts = input?.allOf ?? [input]
  const required = parts.flatMap(part => part?.required ?? [])
  return parts.flatMap(part =>
    Object.entries(part?.properties ?? {}).map(([name, value]) => ({
      name, schema: value, required: required.includes(name), in: 'JSON',
    })),
  )
}

function values(schema: z.infer<typeof field>) {
  if (schema.enum) return schema.enum.map(value => `\`${value}\``).join(', ')
  if (schema.items) return `array of ${schema.items.type}s`
  return Array.isArray(schema.type) ? schema.type.join(' or ') : schema.type
}

function section(method: string, route: string, operation: Operation) {
  const { operationId: id, responses } = operation
  const auth = operation.security ? '`X-Api-Key` header' : id === 'shortenUrl' ? '`apiKey` query parameter' : 'Public'
  const parameters = [
    ...(operation.parameters ?? []).filter(p => p.name !== 'version'),
    ...fields(operation.requestBody?.content?.['application/json']?.schema),
  ]
  const lines = [
    `## ${titles[id] ?? operation.summary} {#operation-${id}}`,
    `<p class="endpoint" translate="no"><strong>${method.toUpperCase()}</strong> <code>${route.replace('{version}', '3')}</code></p>`,
    `**Access:** ${auth}`,
  ]
  if (notes[id]) lines.push(notes[id])
  if (method === 'get' && operation.security && id !== 'mercureInfo') {
    const path = route.replace('{version}', '3').replace('{shortCode}', 'article')
      .replace('{domain}', 'DEFAULT').replace('{tag}', 'docs')
    const query = parameters.some(p => p.name === 'itemsPerPage') ? '?itemsPerPage=20' : ''
    lines.push('```sh\n' + `curl "$DEFAULT_ORIGIN${path}${query}" \\\n  -H "X-Api-Key: $API_KEY"` + '\n```')
  }
  if (id === 'health') lines.push('```sh\ncurl -i "$DEFAULT_ORIGIN/rest/health"\n```')
  if (id === 'shortUrl') lines.push('```sh\ncurl -I "$DEFAULT_ORIGIN/article"\n```')
  if (parameters.length) {
    lines.push([
      '| Parameter | Value |', '| --- | --- |',
      ...parameters.map(p => `| \`${p.name}\`<br><small>${p.in} · ${p.required ? 'required' : 'optional'}</small> | ${values(p.schema)} |`),
    ].join('\n'))
  }
  const codes = new Set(Object.keys(responses).filter(status => status !== 'default').map(Number))
  for (const status of additionalStatuses[id] ?? []) codes.add(status)
  if (operation.security || id === 'shortenUrl') codes.add(401)
  if (operation.requestBody) {
    codes.add(400)
    codes.add(413)
  }
  if (parameters.some(p => p.in === 'query' && p.name === 'page')) codes.add(400)
  lines.push(`**HTTP statuses:** ${[...codes].sort((a, b) => a - b).map(code => `\`${code}\` ${STATUS_CODES[code]}`).join(', ')}`)
  const output = fields(responses['200']?.content?.['application/json']?.schema)
  if (output.length) {
    const names = output.map(({ name }) => id === 'mercureInfo' && name === 'jwt' ? 'token' : name)
    lines.push(`**Response fields:** ${names.map(name => `\`${name}\``).join(', ')}`)
  }
  return lines.join('\n\n')
}

export default {
  paths() {
    const pages = new Map(groups.map(({ tag, title, path }) => [tag, [
      `---\ndescription: ${descriptions[path]}\n---`,
      `# ${title}`,
      descriptions[path],
      'Examples use the [local setup](/guide/getting-started). See [base URLs and authentication](/api/#base-url) for other deployments.',
    ]]))
    for (const [route, methods] of Object.entries(routes)) {
      for (const [method, operation] of Object.entries(methods)) {
        const page = pages.get(operation.tags[0])
        if (!page) throw new Error(`Missing reference section for ${operation.operationId}`)
        page.push(section(method, route, operation))
      }
    }
    pages.get('URL Shortener')?.push(robots)
    return groups.map(({ tag, path }) => ({ params: { group: path }, content: pages.get(tag)?.join('\n\n') }))
  },
}
