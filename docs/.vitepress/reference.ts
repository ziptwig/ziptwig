import api from '../api/[group].paths'
import problems from '../api/problem-pages'
import cli from '../cli/[group].paths'

// VitePress local search reads physical Markdown, not dynamic route content.
export async function referenceSources() {
  const pages = new Map([
    ...api.paths().map(({ params, content }) => [`api/${params.group}.md`, content] as const),
    ...cli.paths().map(({ params, content }) => [`cli/${params.group}.md`, content] as const),
    ...problems.paths().map(({ params, content }) => [`api/error/${params.slug}.md`, content] as const),
  ])
  const directory = new URL('../generated/', import.meta.url)
  const rewrites: Record<string, string> = {}
  for (const [page, content] of pages) {
    if (!content) throw new Error(`Missing reference content for ${page}`)
    rewrites[`generated/${page}`] = page
    const file = Bun.file(new URL(page, directory))
    if (!await file.exists() || await file.text() !== content) await Bun.write(file, content)
  }
  // Ignore obsolete pages left by previous builds without deleting local files.
  const srcExclude = []
  for (const page of new Bun.Glob('**/*.md').scanSync(directory.pathname)) {
    const source = `generated/${page}`
    if (!Object.hasOwn(rewrites, source)) srcExclude.push(source)
  }
  return { rewrites, srcExclude }
}
