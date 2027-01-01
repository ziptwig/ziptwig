import type { Reference } from '../markdown'
import { search } from './search'

const inputSchema = {
  type: 'object', additionalProperties: false, required: ['query'],
  properties: { query: { type: 'string', minLength: 1, maxLength: 160, pattern: '\\S' } },
}
const outputSchema = {
  type: 'object', required: ['results'],
  properties: {
    results: {
      type: 'array', maxItems: 5,
      items: {
        type: 'object', required: ['title', 'url'],
        properties: { title: { type: 'string' }, url: { type: 'string' }, markdown: { type: 'string' } },
      },
    },
  },
}

async function lookup(kind: 'cli' | 'api', query: string, signal?: AbortSignal) {
  const response = await fetch(`/${kind}-reference.json`, { signal, credentials: 'omit', redirect: 'error' })
  if (!response.ok) throw new Error(`Could not load the ${kind.toUpperCase()} reference`)
  const sections: Reference[] = await response.json()
  const match = sections.find(section => section.title === query)
  return match ? [match] : []
}

const tools = [
  ['search_docs', 'Search ZipTwig documentation', 'Find up to five ZipTwig documentation sections by keyword, for example customSlug.'],
  ['lookup_cli', 'Look up a ZipTwig command', 'Read usage and options by exact CLI name, for example short-url:create. Does not run the command.'],
  ['lookup_api', 'Look up a ZipTwig operation', 'Read the HTTP reference by exact OpenAPI operation ID, for example createShortUrl. Does not send an API request.'],
] as const

// Chrome's modelContext uses flat metadata. The ToolManager draft groups it under naturalLanguageProperties.
type Registry = { registerTool(tool: object): void | Promise<void> }

export async function registerTools() {
  const { toolManager }: Window & { toolManager?: Registry } = window
  const doc: Document & { modelContext?: Registry } = document
  const nav: Navigator & { modelContext?: Registry } = navigator
  const context = doc.modelContext ?? nav.modelContext
  if (!toolManager?.registerTool && !context?.registerTool) return

  for (const [name, title, description] of tools) {
    const properties = { title, description, inputSchema, outputSchema }
    const execute = async (input: { query?: unknown }, options?: { signal?: AbortSignal }) => {
      if (typeof input?.query !== 'string' || !input.query.trim() || input.query.length > 160 || Object.keys(input).length !== 1) {
        throw new TypeError('Supply only a nonblank query of at most 160 characters.')
      }
      const query = input.query.trim()
      const results = name === 'search_docs'
        ? await search(query)
        : await lookup(name === 'lookup_api' ? 'api' : 'cli', query, options?.signal)
      return { results }
    }
    if (toolManager?.registerTool) {
      await toolManager.registerTool({ name, execute, naturalLanguageProperties: { ...properties, annotations: { effectHint: 'none' } } })
    } else {
      await context?.registerTool({ name, execute, ...properties, annotations: { readOnlyHint: true } })
    }
  }
}
