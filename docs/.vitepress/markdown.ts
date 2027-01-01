import { NodeHtmlMarkdown } from 'node-html-markdown'
import { parse } from 'node-html-parser'

const converter = new NodeHtmlMarkdown({ bulletMarker: '-', ignore: ['button', 'svg'] }, {
  summary: { prefix: '**', postfix: '**', surroundingNewlines: 2 },
})
converter.tableCellTranslators.set('code', converter.translators.get('code'))
converter.tableCellTranslators.set('br', { content: ' ' })

// The default list translator adds Markdown hard breaks, even inside shell commands.
const listItem = converter.translators.get('li')
if (typeof listItem === 'function') converter.translators.set('li', context => {
  const item = listItem(context)
  if (!context.node.querySelector('pre')) return item
  return { ...item, postprocess: ({ content }) => content.trim() }
})

export function articleMarkdown(content: string, url: string) {
  const article = parse(content, { blockTextElements: { script: true, style: true } }).querySelector('main')
  if (!article) throw new Error(`Missing article at ${url}`)
  for (const element of article.querySelectorAll('span.lang, svg')) element.remove()
  for (const anchor of article.querySelectorAll('.header-anchor')) {
    const heading = anchor.parentNode
    anchor.remove()
    heading?.set_content(heading.innerHTML.trim())
  }
  for (const link of article.querySelectorAll('a[href]')) {
    const href = link.getAttribute('href')
    if (href) link.setAttribute('href', new URL(href, url).href)
  }
  for (const group of article.querySelectorAll('.vp-code-group')) {
    const labels = group.querySelectorAll('label')
    const blocks = group.querySelectorAll('pre')
    if (labels.length !== blocks.length) throw new Error(`Unmatched code tabs at ${url}`)
    group.querySelector('.tabs')?.remove()
    blocks.forEach((block, index) => {
      block.insertAdjacentHTML('beforebegin', `<p><strong>${Bun.escapeHTML(labels[index].text)}</strong></p>`)
    })
  }
  // VitePress stores the language on the wrapper rather than the code element.
  for (const wrapper of article.querySelectorAll('div[class*="language-"]')) {
    const language = wrapper.classNames.split(' ').find(name => name.startsWith('language-'))
    if (language) wrapper.querySelector('pre > code')?.setAttribute('class', language)
  }
  for (const br of article.querySelectorAll('h1 br')) br.replaceWith(' ')
  for (const link of article.querySelectorAll('.actions a + a')) link.insertAdjacentHTML('beforebegin', ' · ')
  for (const span of article.querySelectorAll('.topics li span')) span.insertAdjacentHTML('beforebegin', ' ')
  return converter.translate(article.innerHTML)
}
