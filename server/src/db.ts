import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { ServerConfig } from './config.ts'

const TOMBSTONE_TTL_MS = 30 * 24 * 60 * 60 * 1000

export type PublicConfig = {
  managedKey: boolean
  syncEnabled: boolean
  version: string
}

export type SyncItem = {
  id: string
  updatedAt: number
  deleted: boolean
  payload?: unknown
}

export type SyncChange = {
  id: string
  updatedAt: number
  deleted: boolean
  deviceId: string
  receivedAt: number
  payload?: unknown
}

export type SyncResult = {
  accepted: number
  rejected: number
}

type SessionRow = {
  id: string
  updated_at: number
  deleted: number
  device_id: string
  received_at: number
  payload: string | null
}

type SettingRow = {
  value: string
}

type MaxRow = {
  max: number | null
}

export class Store {
  private readonly db: DatabaseSync
  private clock: number
  private readonly envApiKey: string | null
  private readonly syncEnabled: boolean
  private readonly version: string

  constructor(config: ServerConfig) {
    mkdirSync(config.dataDir, { recursive: true })
    this.db = new DatabaseSync(join(config.dataDir, 'frago.db'))
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;

      CREATE TABLE IF NOT EXISTS sessions (
        id          TEXT PRIMARY KEY,
        updated_at  INTEGER NOT NULL,
        deleted     INTEGER NOT NULL DEFAULT 0,
        payload     TEXT,
        device_id   TEXT NOT NULL,
        received_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_sessions_updated ON sessions(updated_at);
      CREATE INDEX IF NOT EXISTS idx_sessions_received ON sessions(received_at);

      CREATE TABLE IF NOT EXISTS settings (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS meta (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `)
    this.envApiKey = config.envApiKey
    this.syncEnabled = config.syncEnabled
    this.version = config.version
    const maxRow = this.db.prepare('SELECT MAX(received_at) AS max FROM sessions').get() as
      | MaxRow
      | undefined
    this.clock = Math.max(Date.now(), maxRow?.max ?? 0)
    this.cleanupTombstones()
  }

  close(): void {
    this.db.close()
  }

  hasApiKey(): boolean {
    return Boolean(this.getEffectiveApiKey())
  }

  private getEffectiveApiKey(): string | null {
    return this.envApiKey ?? this.getStoredApiKey()
  }

  private getStoredApiKey(): string | null {
    const row = this.db
      .prepare('SELECT value FROM settings WHERE key = ?')
      .get('deepseek_api_key') as SettingRow | undefined
    return typeof row?.value === 'string' && row.value.trim() ? row.value : null
  }

  /** 只通过管理接口写入；环境变量优先级更高，永远不会返回给前端 */
  setStoredApiKey(apiKey: string): void {
    this.db
      .prepare(
        `INSERT INTO settings (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`
      )
      .run('deepseek_api_key', apiKey)
  }

  getApiKeyForUpstream(): string | null {
    return this.getEffectiveApiKey()
  }

  getPublicConfig(): PublicConfig {
    return {
      managedKey: this.hasApiKey(),
      syncEnabled: this.syncEnabled,
      version: this.version,
    }
  }

  now(): number {
    return this.clock
  }

  /** 单进程内严格递增，避免同一毫秒内的多次写入让拉取游标漏数据 */
  private nextClock(): number {
    this.clock = Math.max(Date.now(), this.clock + 1)
    return this.clock
  }

  applySync(deviceId: string, items: readonly SyncItem[]): SyncResult {
    const upsert = this.db.prepare(`
      INSERT INTO sessions (id, updated_at, deleted, payload, device_id, received_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        updated_at = excluded.updated_at,
        deleted = excluded.deleted,
        payload = excluded.payload,
        device_id = excluded.device_id,
        received_at = excluded.received_at
      WHERE excluded.updated_at > sessions.updated_at
         OR (excluded.updated_at = sessions.updated_at AND excluded.device_id > sessions.device_id)
    `)

    let accepted = 0
    this.db.exec('BEGIN IMMEDIATE')
    try {
      for (const item of items) {
        const payload = item.deleted || item.payload === undefined ? null : JSON.stringify(item.payload)
        const result = upsert.run(
          item.id,
          item.updatedAt,
          item.deleted ? 1 : 0,
          payload,
          deviceId,
          this.nextClock()
        )
        if (Number(result.changes) > 0) {
          accepted += 1
        }
      }
      this.db.exec('COMMIT')
    } catch (error) {
      try {
        this.db.exec('ROLLBACK')
      } catch {
        // 事务可能已经由 SQLite 回滚
      }
      throw error
    }
    return { accepted, rejected: items.length - accepted }
  }

  getChangesSince(since: number): { now: number; items: SyncChange[] } {
    const rows = this.db
      .prepare(
        'SELECT id, updated_at, deleted, device_id, received_at, payload FROM sessions WHERE received_at > ? ORDER BY received_at ASC'
      )
      .all(since) as unknown as SessionRow[]
    const items = rows.map((row): SyncChange => {
      if (row.deleted) {
        return {
          id: row.id,
          updatedAt: row.updated_at,
          deleted: true,
          deviceId: row.device_id,
          receivedAt: row.received_at,
        }
      }
      let payload: unknown
      try {
        payload = JSON.parse(row.payload ?? 'null') as unknown
      } catch {
        payload = undefined
      }
      return {
        id: row.id,
        updatedAt: row.updated_at,
        deleted: false,
        deviceId: row.device_id,
        receivedAt: row.received_at,
        payload,
      }
    })
    return { now: this.clock, items }
  }

  cleanupTombstones(): void {
    this.db
      .prepare('DELETE FROM sessions WHERE deleted = 1 AND received_at < ?')
      .run(Date.now() - TOMBSTONE_TTL_MS)
  }
}
