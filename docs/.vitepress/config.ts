import { Heart, Split } from '@lucide/vue'
import { h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { defineConfig } from 'vitepress'
import { groups } from './groups'
import { publication } from './publication'
import { referenceSources } from './reference'

const icon = await renderToString(h('svg', { xmlns: 'http://www.w3.org/2000/svg', viewBox: '0 0 34 34' }, [
  h('rect', { width: 34, height: 34, rx: 9, fill: '#ff7445' }),
  h(Split, { x: 5, y: 5, color: '#112544', strokeWidth: 2.5 }),
]))
const mark = `data:image/svg+xml,${encodeURIComponent(icon)}`
const heart = await renderToString(h(Heart, { size: 15, fill: 'currentColor', 'aria-hidden': 'true' }))

export default defineConfig({
  title: 'ZipTwig',
  description: 'Host short links on your own domain with ZipTwig. Learn how to run the server, manage links and check compatibility with the Shlink 5.2.1 HTTP API.',
  lang: 'en-US',
  cleanUrls: true,
  ...await referenceSources(),
  ...publication,
  vite: { optimizeDeps: { include: ['@lucide/vue'] } },
  head: [
    ['link', { rel: 'icon', href: '/favicon.ico', sizes: '16x16 32x32 48x48' }],
    ['link', { rel: 'icon', href: '/favicon-32.png', type: 'image/png', sizes: '32x32' }],
    ['link', { rel: 'icon', href: mark, type: 'image/svg+xml', sizes: 'any' }],
    ['link', { rel: 'apple-touch-icon', href: '/apple-touch-icon.png', sizes: '180x180' }],
    ['meta', { name: 'theme-color', media: '(prefers-color-scheme: light)', content: '#f9fbff' }],
    ['meta', { name: 'theme-color', media: '(prefers-color-scheme: dark)', content: '#0e1b31' }],
    ['meta', { property: 'og:site_name', content: 'ZipTwig' }],
    ['meta', { property: 'og:type', content: 'website' }],
  ],
  themeConfig: {
    logo: { src: mark, alt: '', width: 34, height: 34 },
    search: { provider: 'local' },
    nav: [
      { text: 'Guide', link: '/guide/getting-started', activeMatch: '^/guide/(?!compatibility)' },
      { text: 'Deployment', link: '/deploy/', activeMatch: '^/deploy/' },
      { text: 'API reference', link: '/api/', activeMatch: '^/api/' },
      { text: 'Compatibility', link: '/guide/compatibility' },
    ],
    sidebar: [
      { text: 'Guide', items: [
        { text: 'Getting started', link: '/guide/getting-started' },
        { text: 'Use an AI agent', link: '/guide/agents' },
        { text: 'Links and rules', link: '/guide/links' },
        { text: 'Analytics', link: '/guide/analytics' },
        { text: 'Security and privacy', link: '/guide/security' },
        { text: 'Migrate from Shlink', link: '/guide/migration' },
        { text: 'CLI reference', link: '/cli/' },
        { text: 'Shlink compatibility', link: '/guide/compatibility' },
        { text: 'Redirect performance', link: '/guide/performance' },
        { text: 'Troubleshooting', link: '/guide/troubleshooting' },
      ] },
      { text: 'Deployment', items: [
        { text: 'Choose a deployment', link: '/deploy/' },
        { text: 'Configuration', link: '/deploy/configuration' },
        { text: 'Docker and Podman', link: '/deploy/containers' },
        { text: 'Cloud platforms', link: '/deploy/cloud' },
      ] },
      { text: 'API reference', items: [
        { text: 'Overview', link: '/api/' },
        { text: 'Problem types', link: '/api/error/' },
        ...groups.map(({ title, path }) => ({ text: title, link: `/api/${path}` })),
      ] },
    ],
    socialLinks: [{ icon: 'github', link: 'https://github.com/ziptwig', ariaLabel: 'ZipTwig on GitHub' }],
    footer: {
      copyright: `<a href="/licenses#ziptwig"><strong>© ${new Date().getUTCFullYear()} ZipTwig</strong></a>. Created by <a href="https://github.com/rafalopilowski1">Rafał Opiłowski</a> ${heart}`,
    },
  },
})
