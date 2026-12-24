import type { HeadConfig, UserConfig } from 'vitepress'
import { application } from '../../contract/cli.json'
import { articleMarkdown } from './markdown'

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

type Article = { title: string; description: string; markdown: string }
const articles = new Map<string, Article>()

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
      ['meta', { property: 'og:url', content: url }],
      ['script', { type: 'application/ld+json' }, JSON.stringify(data).replaceAll('<', '\\u003c')],
    ]
    frontmatter.head = [...(frontmatter.head ?? []), ...head]
  },
  transformHtml(_, _file, { page, pageData, description, content }) {
    if (page !== '404.md') articles.set(page, {
      title: pageData.title, description, markdown: articleMarkdown(content, canonical(page)),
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
    await Bun.write(`${outDir}/llms.txt`, agentIndex(pages))
    await Bun.write(`${outDir}/llms-full.txt`, full.join('\n---\n\n'))
    await Bun.write(`${outDir}/robots.txt`, `User-agent: *\nAllow: /\n\nSitemap: ${origin}/sitemap.xml\n`)
    for (const [source, target] of contracts) {
      await Bun.write(`${outDir}/${target}`, Bun.file(new URL(`../../contract/${source}`, import.meta.url)))
    }
  },
} satisfies UserConfig
