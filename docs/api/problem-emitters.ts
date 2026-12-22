import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { babelParse } from 'vue/compiler-sfc'
import { problemType } from '../../src/runtime/identity'

const source = fileURLToPath(new URL('../../src/adapters/http/', import.meta.url))

type Node = Record<string, unknown> & { type: string }
function isNode(value: unknown): value is Node {
  return value !== null && typeof value === 'object' && 'type' in value && typeof value.type === 'string'
}

function named(value: unknown, name: string) {
  return isNode(value) && value.type === 'Identifier' && value.name === name
}

function* files(directory: string): Generator<string> {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) yield* files(path)
    else if (entry.name.endsWith('.ts')) yield path
  }
}

function walk(value: unknown, visit: (node: Node, parent?: Node, container?: Node) => void, parent?: Node, container?: Node) {
  if (Array.isArray(value)) {
    for (const child of value) walk(child, visit, parent, container)
  } else if (isNode(value)) {
    visit(value, parent, container)
    for (const key in value) walk(value[key], visit, value, parent)
  }
}

export function emittedProblems() {
  const problems = new Map<string, { type: string; slug: string; title: string; statuses: Set<number> }>()
  for (const path of files(source)) {
    const code = babelParse(readFileSync(path, 'utf8'), { sourceType: 'module', plugins: ['typescript'] })
    walk(code, ({ type, callee, arguments: args }, parent, container) => {
      if (type !== 'CallExpression' || !Array.isArray(args)) return
      let [status, slug, title] = args
      if (named(callee, 'problemType')) {
        slug = args[0]
        // The helper forwards its slug argument; its callers are inventoried below.
        if (path === join(source, 'shared/context.ts') && named(slug, 'slug')) return
        const properties = container?.properties
        if (parent?.type !== 'ObjectProperty' || !named(parent.key, 'type') || container?.type !== 'ObjectExpression' || !Array.isArray(properties)) {
          throw new Error(`Cannot locate the problem response in ${path}`)
        }
        const field = (name: string) => properties.find((property: unknown) =>
          isNode(property) && property.type === 'ObjectProperty' && named(property.key, name),
        )?.value
        status = field('status')
        title = field('title')
      } else if (!named(callee, 'problem')) return

      if (slug?.type !== 'StringLiteral' || typeof slug.value !== 'string' ||
          title?.type !== 'StringLiteral' || typeof title.value !== 'string' ||
          status?.type !== 'NumericLiteral' || typeof status.value !== 'number') {
        throw new Error(`Expected a literal problem slug, status and title in ${path}`)
      }
      const existing = problems.get(slug.value)
      if (existing) {
        if (existing.title !== title.value) throw new Error(`Conflicting titles for ${slug.value} in ${path}`)
        existing.statuses.add(status.value)
      } else {
        problems.set(slug.value, { type: problemType(slug.value), slug: slug.value, title: title.value, statuses: new Set([status.value]) })
      }
    })
  }
  return [...problems.values()].sort((a, b) => a.slug.localeCompare(b.slug))
}
