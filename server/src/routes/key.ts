import { timingSafeEqual } from 'node:crypto'
import { getConnInfo } from '@hono/node-server/conninfo'
import type { Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { ServerConfig } from '../config.ts'
import type { Store } from '../db.ts'

const MAX_KEY_BODY = 4 * 1024
const MAX_API_KEY_LENGTH = 512

export const keyBodyLimit = bodyLimit({
  maxSize: MAX_KEY_BODY,
  onError: (c) => c.json({ error: 'Payload Too Large' }, 413),
})

const sameToken = (provided: string, expected: string): boolean => {
  const a = Buffer.from(provided)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

const isLoopback = (address: string | undefined): boolean =>
  address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1'

const isAdmin = (c: Context, config: ServerConfig): boolean => {
  if (config.adminToken) {
    const header = c.req.header('authorization') ?? ''
    if (!header.startsWith('Bearer ')) {
      return false
    }
    return sameToken(header.slice('Bearer '.length).trim(), config.adminToken)
  }
  // 未配置管理令牌时只允许本机管理，部署到公网后这一点很重要
  return isLoopback(getConnInfo(c).remote.address)
}

export const putKeyHandler =
  (store: Store, config: ServerConfig) =>
  async (c: Context): Promise<Response> => {
    if (!isAdmin(c, config)) {
      return c.json({ error: 'Unauthorized' }, 401)
    }

    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: 'Invalid JSON' }, 400)
    }
    if (typeof body !== 'object' || body === null) {
      return c.json({ error: 'Invalid body' }, 400)
    }
    const apiKey = (body as { apiKey?: unknown }).apiKey
    if (typeof apiKey !== 'string') {
      return c.json({ error: 'apiKey is required' }, 400)
    }
    const key = apiKey.trim()
    if (!key || key.length > MAX_API_KEY_LENGTH || /\s/.test(key)) {
      return c.json({ error: 'Invalid apiKey' }, 400)
    }
    store.setStoredApiKey(key)
    return c.json({ ok: true })
  }
