import type { Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { Store, SyncItem } from '../db.ts'

const MAX_SYNC_BODY = 20 * 1024 * 1024
const MAX_ITEMS_PER_REQUEST = 1000
const MAX_ID_LENGTH = 128
const MAX_DEVICE_ID_LENGTH = 128

export const syncBodyLimit = bodyLimit({
  maxSize: MAX_SYNC_BODY,
  onError: (c) => c.json({ error: 'Payload Too Large' }, 413),
})

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const parseItem = (value: unknown): SyncItem | null => {
  if (!isRecord(value)) {
    return null
  }
  const { id, updatedAt, deleted, payload } = value
  if (typeof id !== 'string' || id.length === 0 || id.length > MAX_ID_LENGTH) {
    return null
  }
  if (
    typeof updatedAt !== 'number' ||
    !Number.isInteger(updatedAt) ||
    updatedAt < 0
  ) {
    return null
  }
  if (typeof deleted !== 'boolean') {
    return null
  }
  if (deleted) {
    return { id, updatedAt, deleted: true }
  }
  // 会话内容保持不透明（上游字段随时可能增加），只要求它属于同一个会话
  if (!isRecord(payload) || payload.id !== id) {
    return null
  }
  return { id, updatedAt, deleted: false, payload }
}

type ParsedSyncBody = {
  deviceId: string
  items: SyncItem[]
  invalid: number
}

const parseSyncBody = (value: unknown): ParsedSyncBody | null => {
  if (!isRecord(value)) {
    return null
  }
  const rawDeviceId = value.deviceId
  if (typeof rawDeviceId !== 'string') {
    return null
  }
  const deviceId = rawDeviceId.trim()
  if (!deviceId || deviceId.length > MAX_DEVICE_ID_LENGTH) {
    return null
  }
  const rawItems = value.items
  if (!Array.isArray(rawItems) || rawItems.length > MAX_ITEMS_PER_REQUEST) {
    return null
  }
  const items: SyncItem[] = []
  let invalid = 0
  for (const rawItem of rawItems) {
    const item = parseItem(rawItem)
    if (item) {
      items.push(item)
    } else {
      invalid += 1
    }
  }
  return { deviceId, items, invalid }
}

export const getSyncHandler =
  (store: Store) =>
  (c: Context): Response => {
    const rawSince = c.req.query('since')
    const since = rawSince === undefined || rawSince === '' ? 0 : Number(rawSince)
    if (!Number.isFinite(since) || since < 0) {
      return c.json({ error: 'Invalid since' }, 400)
    }
    return c.json(store.getChangesSince(since))
  }

export const postSyncHandler =
  (store: Store) =>
  async (c: Context): Promise<Response> => {
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: 'Invalid JSON' }, 400)
    }
    const parsed = parseSyncBody(body)
    if (!parsed) {
      return c.json({ error: 'Invalid sync body' }, 400)
    }
    const result = store.applySync(parsed.deviceId, parsed.items)
    return c.json({
      now: store.now(),
      accepted: result.accepted,
      rejected: result.rejected + parsed.invalid,
    })
  }
