import localSearchIndex from '@localSearchIndex'
import MiniSearch from 'minisearch'

// Match VitePress's local index format without loading the interactive search dialog.
let index: MiniSearch | undefined

export async function search(query: string) {
  index ??= MiniSearch.loadJSON((await localSearchIndex.root()).default, {
    fields: ['title', 'titles', 'text'], storeFields: ['title', 'titles'],
    searchOptions: { prefix: true, boost: { title: 4, text: 2, titles: 1 } },
  })
  return index.search(query).slice(0, 5).map(({ id, title, titles }) => ({
    title: [...titles, title].join(' › '), url: new URL(id, location.origin).href,
  }))
}
