import type { Context } from 'hono'
import { serve } from '@hono/node-server'
import { Hono } from 'hono'
import { loadServerConfig } from './config.ts'
import { Store } from './db.ts'
import { configHandler } from './routes/config.ts'
import { keyBodyLimit, putKeyHandler } from './routes/key.ts'
import { proxyHandler } from './routes/proxy.ts'
import { getSyncHandler, postSyncHandler, syncBodyLimit } from './routes/sync.ts'
import { indexHandler, loadIndexTemplate, staticAssets } from './static.ts'

const config = loadServerConfig()
const store = new Store(config)
const app = new Hono()

app.get('/healthz', (c) => c.json({ ok: true }))
app.get('/api/config', configHandler(store))
app.put('/api/key', keyBodyLimit, putKeyHandler(store, config))
app.get('/api/sync', getSyncHandler(store))
app.post('/api/sync', syncBodyLimit, postSyncHandler(store))
const proxy = proxyHandler(store, config)
app.all('/api/ds', proxy)
app.all('/api/ds/*', proxy)
app.all('/api/*', (c) => c.json({ error: 'Not Found' }, 404))

const indexTemplate = loadIndexTemplate(config.webDir)
if (!indexTemplate) {
  console.warn(
    `[frago] web build not found at ${config.webDir}; build chat-demo or set FRAGO_WEB_DIR`
  )
}
const renderIndex = indexTemplate ? indexHandler(indexTemplate, store) : null
const serveIndex = (c: Context) => {
  if (!renderIndex) {
    return c.text('Frago web build not found. Run the frontend build first.', 503)
  }
  return renderIndex(c)
}

app.get('/', serveIndex)
app.get('/index.html', serveIndex)
app.use('*', staticAssets(config.webDir))
app.get('*', (c) => {
  // 缺失的静态文件应该 404，只有无扩展名的前端路由才回退到 index.html
  if (/\.[A-Za-z0-9]+$/.test(c.req.path)) {
    return c.text('Not Found', 404)
  }
  return serveIndex(c)
})
app.notFound((c) => c.text('Not Found', 404))
app.onError((error, c) => {
  console.error('[frago] request failed', error)
  return c.json({ error: { message: 'Internal Server Error', type: 'frago_internal' } }, 500)
})

const server = serve(
  {
    fetch: app.fetch,
    port: config.port,
    hostname: config.hostname,
  },
  () => {
    console.log(`[frago] listening on http://${config.hostname}:${config.port}`)
    console.log(`[frago] web=${config.webDir} data=${config.dataDir}`)
    if (!store.hasApiKey()) {
      console.log('[frago] no API key configured; managed mode is off (direct mode)')
    }
  }
)

const shutdown = (signal: string) => {
  console.log(`[frago] ${signal} received, shutting down`)
  server.close(() => {
    store.close()
    process.exit(0)
  })
  setTimeout(() => process.exit(1), 10_000).unref()
}

process.once('SIGINT', () => shutdown('SIGINT'))
process.once('SIGTERM', () => shutdown('SIGTERM'))
