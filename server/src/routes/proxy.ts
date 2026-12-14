import type { Context } from 'hono'
import type { ServerConfig } from '../config.ts'
import type { Store } from '../db.ts'

const HOP_BY_HOP = [
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]
const STRIP_REQUEST = [
  'host',
  'cookie',
  'authorization',
  'x-api-key',
  'accept-encoding',
  'x-forwarded-for',
  'x-forwarded-proto',
  'x-forwarded-host',
  'x-real-ip',
  'forwarded',
]
const DEFAULT_TIMEOUT_MS = 120_000
const STREAMING_MESSAGES_PATH = '/anthropic/v1/messages'

const jsonError = (c: Context, status: number, message: string, type: string) =>
  c.json({ error: { message, type } }, status as 400)

export const proxyHandler =
  (store: Store, config: ServerConfig) =>
  async (c: Context): Promise<Response> => {
    const key = store.getApiKeyForUpstream()
    if (!key) {
      return jsonError(c, 503, 'API key is not configured on the server', 'frago_config')
    }

    const incoming = new URL(c.req.url)
    const suffix = incoming.pathname.slice('/api/ds'.length) || '/'
    const target = new URL(`${suffix}${incoming.search}`, config.upstreamOrigin)

    const headers = new Headers(c.req.raw.headers)
    for (const name of [...HOP_BY_HOP, ...STRIP_REQUEST]) {
      headers.delete(name)
    }
    headers.set('authorization', `Bearer ${key}`)
    headers.set('x-api-key', key)

    const method = c.req.method
    const body = method === 'GET' || method === 'HEAD' ? undefined : c.req.raw.body

    const timeout =
      suffix === STREAMING_MESSAGES_PATH ? 0 : DEFAULT_TIMEOUT_MS
    const signals = [c.req.raw.signal]
    if (timeout > 0) {
      signals.push(AbortSignal.timeout(timeout))
    }
    const signal = signals.length === 1 ? signals[0] : AbortSignal.any(signals)

    const init: RequestInit & { duplex?: 'half' } = { method, headers, signal }
    if (body) {
      init.body = body
      init.duplex = 'half'
    }

    try {
      const upstream = await fetch(target, init)
      const responseHeaders = new Headers(upstream.headers)
      for (const name of HOP_BY_HOP) {
        responseHeaders.delete(name)
      }
      // fetch 会自动解压响应，长度与编码都不再可信
      responseHeaders.delete('content-encoding')
      responseHeaders.delete('content-length')
      responseHeaders.set('x-accel-buffering', 'no')
      return new Response(upstream.body, {
        status: upstream.status,
        statusText: upstream.statusText,
        headers: responseHeaders,
      })
    } catch (error) {
      if (c.req.raw.signal.aborted) {
        return new Response(null, { status: 499 })
      }
      if (error instanceof DOMException && error.name === 'TimeoutError') {
        return jsonError(c, 504, 'Upstream request timed out', 'frago_proxy_timeout')
      }
      return jsonError(c, 502, 'Upstream request failed', 'frago_proxy_error')
    }
  }
