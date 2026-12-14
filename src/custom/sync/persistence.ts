import type { KnownEntry, Tombstone } from './types.js'

const STATE_KEY = 'frago:sync-state'
const TOMBSTONES_KEY = 'frago:sync-tombstones'

export type SyncState = {
  cursor: number
  known: Map<string, KnownEntry>
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isKnownEntry = (value: unknown): value is KnownEntry =>
  isRecord(value) &&
  typeof value.updatedAt === 'number' &&
  Number.isFinite(value.updatedAt) &&
  typeof value.title === 'string' &&
  typeof value.deviceId === 'string'

export const loadSyncState = (): SyncState => {
  const empty: SyncState = { cursor: 0, known: new Map() }
  try {
    const raw = localStorage.getItem(STATE_KEY)
    if (!raw) {
      return empty
    }
    const parsed: unknown = JSON.parse(raw)
    if (!isRecord(parsed)) {
      return empty
    }
    const cursor =
      typeof parsed.cursor === 'number' && Number.isFinite(parsed.cursor) && parsed.cursor >= 0
        ? parsed.cursor
        : 0
    const known = new Map<string, KnownEntry>()
    if (isRecord(parsed.known)) {
      for (const [id, value] of Object.entries(parsed.known)) {
        if (isKnownEntry(value)) {
          known.set(id, value)
        }
      }
    }
    // 已知集合为空却带着游标，说明本地状态不完整，重新做一次全量拉取
    return { cursor: known.size === 0 ? 0 : cursor, known }
  } catch {
    return empty
  }
}

export const saveSyncState = (cursor: number, known: ReadonlyMap<string, KnownEntry>): void => {
  try {
    const entries: Record<string, KnownEntry> = {}
    for (const [id, entry] of known) {
      entries[id] = entry
    }
    localStorage.setItem(STATE_KEY, JSON.stringify({ cursor, known: entries }))
  } catch {
    // 同步状态只是优化，写不进去时下次从服务端重新同步
  }
}

export const loadTombstones = (): Map<string, Tombstone> => {
  const tombstones = new Map<string, Tombstone>()
  try {
    const raw = localStorage.getItem(TOMBSTONES_KEY)
    if (!raw) {
      return tombstones
    }
    const parsed: unknown = JSON.parse(raw)
    if (!isRecord(parsed)) {
      return tombstones
    }
    for (const [id, value] of Object.entries(parsed)) {
      if (
        isRecord(value) &&
        typeof value.updatedAt === 'number' &&
        Number.isFinite(value.updatedAt)
      ) {
        tombstones.set(id, { updatedAt: value.updatedAt })
      }
    }
  } catch {
    // 解析失败时没有待推送的删除
  }
  return tombstones
}

export const saveTombstones = (tombstones: ReadonlyMap<string, Tombstone>): void => {
  try {
    if (tombstones.size === 0) {
      localStorage.removeItem(TOMBSTONES_KEY)
      return
    }
    const entries: Record<string, Tombstone> = {}
    for (const [id, entry] of tombstones) {
      entries[id] = entry
    }
    localStorage.setItem(TOMBSTONES_KEY, JSON.stringify(entries))
  } catch {
    // 存储不可用时只保留内存态
  }
}
