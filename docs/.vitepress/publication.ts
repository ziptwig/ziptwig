import type { HeadConfig, UserConfig } from 'vitepress'
import { application } from '../../contract/cli.json'
import { articleMarkdown, type Reference } from './markdown'

function siteOrigin(value = 'https://ziptwig.github.io') {
  const url = URL.parse(value)
  if (!url || url.protocol !== 'https:' || !/^https:\/\/[^@/?#\\\s]+\/?$/i.test(value)) {
    throw new Error('ZIPTWIG_DOCS_ORIGIN must be an HTTPS origin without credentials, path, query or fragment.')
  }
  return url.origin
}

const origin = siteOrigin(Bun.env.ZIPTWIG_DOCS_ORIGIN || undefined)
const canonical = (page: string) => `${origin}/${page.replace(/(^|\/)index\.md$/, '$1').replace(/\.md$/, '')}`
const contracts = [
  ['open-api-spec.json', 'openapi.json'], ['cli.json', 'cli.json'],
  ['LICENSE', 'openapi-license.txt'], ['CLI-LICENSE', 'cli-license.txt'],
]

type Article = { title: string; description: string; markdown: string; sections: Reference[] }
const articles = new Map<string, Article>()
const catalog = '/.well-known/api-catalog'

function agentIndex(pages: string[]) {
  const lines = [
    '# ZipTwig', '',
    `> Self-hosted URL shortener targeting the Shlink ${application.version} HTTP API. This site documents ZipTwig. Send requests to your own installation.`, '',
    '## Start here', '',
  ]
  const start = ['guide/agents.md', 'guide/getting-started.md', 'guide/compatibility.md']
  for (const page of start) {
    const article = articles.get(page)
    if (!article) throw new Error(`Missing agent entry point: ${page}`)
    lines.push(`- [${article.title}](${origin}/${page}): ${article.description}`)
  }
  lines.push(`- [Agent skills](${origin}/.well-known/agent-skills/index.json): Download instructions and verify their SHA-256 digests.`)
  lines.push(`- [API catalog](${origin}${catalog}): Find the OpenAPI contract and the base URL instructions for your own installation.`)
  for (const [heading, prefix] of [['Guides', 'guide/'], ['Deployment', 'deploy/'], ['HTTP API', 'api/'], ['CLI', 'cli/'], ['API problems', 'api/error/']]) {
    lines.push('', `## ${heading}`, '')
    for (const page of pages) {
      if (page.slice(0, page.lastIndexOf('/') + 1) !== prefix || start.includes(page)) continue
      lines.push(`- [${articles.get(page)?.title}](${origin}/${page})`)
    }
  }
  return [...lines, '', `## Shlink ${application.version} upstream contracts`, '',
    `- [OpenAPI document](${origin}/openapi.json): Check ZipTwig compatibility before generating a client.`,
    `- [Command catalog](${origin}/cli.json): Does not include ZipTwig's native operations.`,
    '', '## Optional', '',
    `- [Project overview](${origin}/index.md)`,
    `- [Licenses](${origin}/licenses.md)`,
    `- [All pages in one file](${origin}/llms-full.txt)`, '',
  ].join('\n')
}

async function publishDiscovery(outDir: string) {
  await Bun.write(`${outDir}${catalog}`, JSON.stringify({
    linkset: [{
      anchor: `${origin}/api/#base-url`,
      'service-desc': [{
        href: `${origin}/openapi.json`, type: 'application/json',
        title: `Shlink ${application.version} OpenAPI contract for self-hosted ZipTwig`,
      }],
      'service-doc': [
        { href: `${origin}/api/`, type: 'text/html', title: 'ZipTwig HTTP API' },
        { href: `${origin}/guide/compatibility`, type: 'text/html', title: 'Differences from Shlink' },
      ],
    }],
  }, null, 2))

  const root = new URL('../../skills/', import.meta.url)
  const skills = []
  for (const path of [...new Bun.Glob('*/SKILL.md').scanSync(root.pathname)].sort()) {
    const bytes = await Bun.file(new URL(path, root)).bytes()
    const header = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(new TextDecoder().decode(bytes))
    if (!header) throw new Error(`Missing frontmatter in ${path}`)
    const { name, description } = Bun.YAML.parse(header[1]) as { name: string; description: string }
    if (`${name}/SKILL.md` !== path || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name) || name.length > 64 ||
        typeof description !== 'string' || !description.trim() || description.length > 1024) {
      throw new Error(`Invalid skill metadata in ${path}`)
    }
    const url = `/.well-known/agent-skills/${path}`
    await Bun.write(`${outDir}${url}`, bytes)
    skills.push({ name, description, type: 'skill-md', url, digest: `sha256:${Bun.SHA256.hash(bytes, 'hex')}` })
  }
  if (!skills.length) throw new Error('No public skills found')
  const index = '/.well-known/agent-skills/index.json'
  await Bun.write(`${outDir}${index}`, JSON.stringify({
    $schema: 'https://schemas.agentskills.io/discovery/0.2.0/schema.json', skills,
  }, null, 2))

  const publisher = `urn:air:${new URL(origin).hostname}`
  await Bun.write(`${outDir}/.well-known/ai-catalog.json`, JSON.stringify({
    specVersion: '1.0',
    host: { displayName: 'ZipTwig', documentationUrl: `${origin}/guide/agents` },
    entries: [
      {
        identifier: `${publisher}:docs`, displayName: 'ZipTwig documentation',
        type: 'text/plain', url: `${origin}/llms.txt`,
        representativeQueries: ['How do I host ZipTwig on my domain?', 'How do I migrate links from Shlink?'],
      },
      {
        identifier: `${publisher}:skills`, displayName: 'ZipTwig agent skills',
        type: 'application/json', url: `${origin}${index}`,
        representativeQueries: ['Which skill manages links over HTTP?', 'How can an agent run visit reports?'],
      },
      {
        identifier: `${publisher}:shlink-openapi`, displayName: `Shlink ${application.version} OpenAPI reference`,
        type: 'application/json', url: `${origin}/openapi.json`,
        description: 'Upstream contract for compatibility checks. Send requests to your own ZipTwig installation.',
        representativeQueries: ['What fields can I set on a short link?', 'How do I configure redirect rules?'],
      },
    ],
  }, null, 2))
}

export const publication = {
  sitemap: { hostname: origin },
  transformPageData({ relativePath, frontmatter, title, description }) {
    if (relativePath === '404.md') return
    const url = canonical(relativePath)
    const data = {
      '@context': 'https://schema.org',
      '@type': relativePath === 'index.md' ? 'WebSite' : 'TechArticle',
      name: title, description, url, inLanguage: 'en-US',
      about: { '@type': 'SoftwareApplication', name: 'ZipTwig', applicationCategory: 'DeveloperApplication' },
    }
    const head: HeadConfig[] = [
      ['link', { rel: 'canonical', href: url }],
      ['link', { rel: 'alternate', type: 'text/markdown', href: `${origin}/${relativePath}` }],
      ['link', { rel: 'describedby', href: `${origin}/llms.txt` }],
      ['link', { rel: 'ai-catalog', href: `${origin}/.well-known/ai-catalog.json` }],
      ['link', { rel: 'api-catalog', href: `${origin}${catalog}` }],
      ['meta', { property: 'og:url', content: url }],
      ['script', { type: 'application/ld+json' }, JSON.stringify(data).replaceAll('<', '\\u003c')],
    ]
    frontmatter.head = [...(frontmatter.head ?? []), ...head]
  },
  transformHtml(_, _file, { page, pageData, description, content }) {
    if (page !== '404.md') articles.set(page, {
      title: pageData.title, description, ...articleMarkdown(content, canonical(page)),
    })
  },
  async buildEnd({ outDir }) {
    const pages = [...articles.keys()].sort()
    const full = []
    for (const page of pages) {
      const article = articles.get(page)!
      const text = `${article.markdown}\n\n[Source](${canonical(page)})\n`
      await Bun.write(`${outDir}/${page}`, text)
      full.push(text)
    }
    for (const kind of ['api', 'cli']) {
      const sections = pages.filter(page => page.startsWith(`${kind}/`)).flatMap(page => articles.get(page)!.sections)
      if (!sections.length) throw new Error(`Missing ${kind} reference sections`)
      await Bun.write(`${outDir}/${kind}-reference.json`, JSON.stringify(sections))
    }
    await Bun.write(`${outDir}/llms.txt`, agentIndex(pages))
    await Bun.write(`${outDir}/llms-full.txt`, full.join('\n---\n\n'))
    await publishDiscovery(outDir)
    await Bun.write(`${outDir}/robots.txt`, `User-agent: *\nContent-Signal: search=yes, ai-input=yes, ai-train=yes\nAllow: /\n\nSitemap: ${origin}/sitemap.xml\n`)
    for (const [source, target] of contracts) {
      await Bun.write(`${outDir}/${target}`, Bun.file(new URL(`../../contract/${source}`, import.meta.url)))
    }
  },
} satisfies UserConfig
