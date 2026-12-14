import { readFileSync } from 'node:fs'
import { join, sep } from 'node:path'
import { serveStatic } from '@hono/node-server/serve-static'
import type { Context, MiddlewareHandler } from 'hono'
import type { Store } from './db.ts'

export const loadIndexTemplate = (webDir: string): string | null => {
  try {
    return readFileSync(join(webDir, 'index.html'), 'utf8')
  } catch {
    return null
  }
}

export const indexHandler =
  (template: string, store: Store) =>
  (c: Context): Response => {
    const boot = JSON.stringify(store.getPublicConfig()).replace(/</g, '\\u003c')
    const script = `<script>window.__FRAGO_BOOT__=${boot}</script>`
    const html = template.includes('</head>')
      ? template.replace('</head>', `${script}</head>`)
      : `${script}${template}`
    return c.html(html, 200, {
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    })
  }

export const staticAssets = (webDir: string): MiddlewareHandler =>
  serveStatic({
    root: webDir,
    onFound: (path, c) => {
      c.header('X-Content-Type-Options', 'nosniff')
      if (path.includes(`${sep}static${sep}`)) {
        c.header('Cache-Control', 'public, max-age=31536000, immutable')
      }
    },
  })
