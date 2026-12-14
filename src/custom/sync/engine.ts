import { pullChanges, pushChanges, type PushItem, type RemoteChange } from '../api/backend.js'
import * as db from '../../services/chat/db.js'
import { clearDraft } from '../../services/chat/drafts.js'
import { useChatStore } from '../../services/chat/store.js'
import { toSessionSummary, type Session, type SessionSummary } from '../../services/chat/types.js'
import { debug } from '../debug.js'
import { getDeviceId } from './device.js'
import { loadSyncState, saveSyncState, loadTombstones, saveTombstones } from './persistence.js'
import {
  isLocalTombstoneWinning,
  remoteTitle,
  shouldApplyRemoteDelete,
  shouldApplyRemoteSession,
  toRemoteSession,
} from './pull.js'
import { MAX_PUSH_ITEMS, nextRetryDelay } from './queue.js'
import { bindStoreChanges } from './store-bridge.js'
import type { KnownEntry, Tombstone } from './types.js'

type SentSession = {
  id: string
  updatedAt: number
  title: string
}

const sortSummaries = (sessions: SessionSummary[]): SessionSummary[] =>
  [...sessions].sort((a, b) => b.updatedAt - a.updatedAt)

const syncSummary = (session: Session): SessionSummary => toSessionSummary(session)

export class SyncEngine {
  private readonly deviceId = getDeviceId()
  private readonly known = new Map<string, KnownEntry>()
  private readonly tombstones = new Map<string, Tombstone>()
  private readonly dirty = new Set<string>()
  private readonly deferred = new Map<string, RemoteChange>()
  private cursor = 0
  private initialized = false
  private applying = false
  private forceFullPull = false
  private chain: Promise<void> = Promise.resolve()
  private reconcileTimer: number | undefined
  private flushTimer: number | undefined
  private pullQueued = false
  private flushPending = false
  private retryAttempt = 0
  private started = false
  private visibilityHandler: (() => void) | undefined
  private onlineHandler: (() => void) | undefined

  start(): void {
    if (this.started) {
      return
    }
    this.started = true

    const state = loadSyncState()
    this.cursor = state.cursor
    for (const [id, entry] of state.known) {
      this.known.set(id, entry)
    }
    for (const [id, tombstone] of loadTombstones()) {
      this.tombstones.set(id, tombstone)
    }

    bindStoreChanges({
      isSuppressed: () => this.applying,
      onChanged: () => this.handleStoreChange(),
      onDeleted: (ids) => this.handleDeleted(ids),
    })

    this.visibilityHandler = () => {
      if (document.visibilityState === 'visible') {
        this.schedulePull(0)
        this.scheduleReconcile(0)
        this.scheduleFlush(0)
      }
    }
    document.addEventListener('visibilitychange', this.visibilityHandler)

    this.onlineHandler = () => {
      this.retryAttempt = 0
      this.schedulePull(0)
      this.scheduleReconcile(0)
      this.scheduleFlush(0)
    }
    window.addEventListener('online', this.onlineHandler)

    window.setInterval(() => this.schedulePull(0), 30_000)

    if (useChatStore.getState().ready) {
      this.schedulePull(0)
    }
  }

  private handleStoreChange(): void {
    if (!useChatStore.getState().ready) {
      return
    }
    if (!this.initialized) {
      this.schedulePull(0)
    }
    this.scheduleReconcile(800)
  }

  private handleDeleted(ids: readonly string[]): void {
    if (!useChatStore.getState().ready) {
      return
    }
    let changed = false
    for (const id of ids) {
      if (this.tombstones.has(id)) {
        continue
      }
      const known = this.known.get(id)
      const updatedAt = Math.max(Date.now(), known ? known.updatedAt + 1 : 0)
      this.tombstones.set(id, { updatedAt })
      this.known.delete(id)
      this.dirty.delete(id)
      this.deferred.delete(id)
      changed = true
    }
    if (!changed) {
      return
    }
    this.persist()
    this.scheduleFlush(0)
  }

  private persist(): void {
    saveSyncState(this.cursor, this.known)
    saveTombstones(this.tombstones)
  }

  private enqueue(task: () => Promise<void>): void {
    this.chain = this.chain.then(task).catch((error: unknown) => {
      debug('sync task failed', error)
    })
  }

  private schedulePull(delay: number): void {
    if (this.pullQueued) {
      return
    }
    this.pullQueued = true
    const run = () => {
      this.enqueue(async () => {
        this.pullQueued = false
        await this.pullNow()
      })
    }
    if (delay > 0) {
      window.setTimeout(run, delay)
    } else {
      run()
    }
  }

  private scheduleReconcile(delay: number): void {
    if (this.reconcileTimer !== undefined) {
      window.clearTimeout(this.reconcileTimer)
    }
    this.reconcileTimer = window.setTimeout(() => {
      this.reconcileTimer = undefined
      this.enqueue(() => this.reconcileNow())
    }, delay)
  }

  private scheduleFlush(delay: number): void {
    this.flushPending = true
    if (this.flushTimer !== undefined) {
      window.clearTimeout(this.flushTimer)
    }
    this.flushTimer = window.setTimeout(() => {
      this.flushTimer = undefined
      this.enqueue(async () => {
        if (!this.flushPending) {
          return
        }
        this.flushPending = false
        await this.flushNow()
      })
    }, delay)
  }

  private async pullNow(): Promise<void> {
    if (!useChatStore.getState().ready) {
      return
    }
    try {
      const response = await pullChanges(this.forceFullPull ? 0 : this.cursor)
      for (const item of response.items) {
        await this.processRemoteItem(item)
      }
      let cursor = response.now
      for (const item of this.deferred.values()) {
        cursor = Math.min(cursor, item.receivedAt - 1)
      }
      this.cursor = cursor
      this.forceFullPull = false
      this.persist()
      this.initialized = true
      this.scheduleReconcile(0)
    } catch (error) {
      debug('sync pull failed', error)
      this.schedulePull(this.initialized ? 15_000 : 5_000)
    }
  }

  private async processRemoteItem(item: RemoteChange): Promise<void> {
    const id = item.id
    const state = useChatStore.getState()
    const summary = state.sessions.find((session) => session.id === id)

    const localTombstone = this.tombstones.get(id)
    if (localTombstone) {
      if (isLocalTombstoneWinning(localTombstone, item, this.deviceId)) {
        return
      }
      this.tombstones.delete(id)
      this.known.delete(id)
      saveTombstones(this.tombstones)
    }

    if (Object.hasOwn(state.streaming, id)) {
      this.deferred.set(id, item)
      return
    }
    this.deferred.delete(id)

    if (item.deleted) {
      if (!summary) {
        this.known.delete(id)
        this.dirty.delete(id)
        return
      }
      const known = this.known.get(id)
      const apply = shouldApplyRemoteDelete(
        { updatedAt: summary.updatedAt, title: summary.title },
        item,
        known,
        this.deviceId
      )
      if (!apply) {
        this.known.delete(id)
        return
      }
      await this.applyRemoteDelete(id)
      return
    }

    const title = remoteTitle(item)
    const session = toRemoteSession(item)
    if (!session || title === null) {
      debug('sync: skip invalid remote session', id)
      return
    }

    if (!summary) {
      await this.applyRemoteSession(item, session)
      return
    }

    const known = this.known.get(id)
    if (
      known &&
      summary.updatedAt === known.updatedAt &&
      summary.title === known.title &&
      known.updatedAt === item.updatedAt &&
      known.title === title &&
      known.deviceId === item.deviceId
    ) {
      return
    }

    const apply = shouldApplyRemoteSession(
      { updatedAt: summary.updatedAt, title: summary.title },
      item,
      title,
      known,
      this.deviceId
    )
    if (!apply) {
      this.known.set(id, {
        updatedAt: item.updatedAt,
        title,
        deviceId: item.deviceId,
      })
      return
    }
    await this.applyRemoteSession(item, session)
  }

  private async applyRemoteSession(item: RemoteChange, session: Session): Promise<void> {
    await db.saveSession(session)
    this.known.set(session.id, {
      updatedAt: item.updatedAt,
      title: session.title,
      deviceId: item.deviceId,
    })
    this.dirty.delete(session.id)
    this.deferred.delete(session.id)
    this.applying = true
    try {
      useChatStore.setState((state) => {
        const summary = syncSummary(session)
        const exists = state.sessions.some((entry) => entry.id === session.id)
        const sessions = exists
          ? sortSummaries(state.sessions.map((entry) => (entry.id === session.id ? summary : entry)))
          : sortSummaries([...state.sessions, summary])
        const sessionCache =
          Object.hasOwn(state.sessionCache, session.id) || state.activeId === session.id
          ? { ...state.sessionCache, [session.id]: session }
          : state.sessionCache
        return { sessions, sessionCache }
      })
    } finally {
      this.applying = false
    }
  }

  private async applyRemoteDelete(id: string): Promise<void> {
    await db.deleteSession(id)
    clearDraft(id)
    this.known.delete(id)
    this.dirty.delete(id)
    this.deferred.delete(id)
    this.tombstones.delete(id)
    this.applying = true
    try {
      useChatStore.setState((state) => ({
        sessions: state.sessions.filter((session) => session.id !== id),
        sessionCache: Object.fromEntries(
          Object.entries(state.sessionCache).filter(([key]) => key !== id)
        ),
        sessionLoadErrors: Object.fromEntries(
          Object.entries(state.sessionLoadErrors).filter(([key]) => key !== id)
        ),
        sessionSaveErrors: Object.fromEntries(
          Object.entries(state.sessionSaveErrors).filter(([key]) => key !== id)
        ),
        activeId: state.activeId === id ? null : state.activeId,
      }))
    } finally {
      this.applying = false
    }
  }

  private async bumpSession(id: string, updatedAt: number): Promise<void> {
    const state = useChatStore.getState()
    if (!state.sessions.some((session) => session.id === id)) {
      return
    }
    const cached = Object.hasOwn(state.sessionCache, id) ? state.sessionCache[id] : undefined
    const current = cached ?? (await db.loadSession(id))
    if (!current) {
      return
    }
    const updated: Session = { ...current, updatedAt }
    await db.saveSession(updated)
    this.applying = true
    try {
      useChatStore.setState((latest) => {
        if (!latest.sessions.some((session) => session.id === id)) {
          return latest
        }
        const sessions = sortSummaries(
          latest.sessions.map((session) =>
            session.id === id ? syncSummary(updated) : session
          )
        )
        const sessionCache = Object.hasOwn(latest.sessionCache, id)
          ? { ...latest.sessionCache, [id]: updated }
          : latest.sessionCache
        return { sessions, sessionCache }
      })
    } finally {
      this.applying = false
    }
    this.dirty.add(id)
  }

  private async reconcileNow(): Promise<void> {
    if (!this.initialized) {
      return
    }
    let state = useChatStore.getState()
    if (!state.ready) {
      return
    }
    if (state.importingHistory) {
      this.scheduleReconcile(500)
      return
    }

    let processedDeferred = false
    for (const [id, item] of [...this.deferred]) {
      if (Object.hasOwn(useChatStore.getState().streaming, id)) {
        continue
      }
      this.deferred.delete(id)
      await this.processRemoteItem(item)
      processedDeferred = true
    }
    if (processedDeferred) {
      this.persist()
      this.schedulePull(0)
    }

    state = useChatStore.getState()
    if (state.importingHistory) {
      this.scheduleReconcile(500)
      return
    }

    const localIds = new Set<string>()
    for (const summary of state.sessions) {
      localIds.add(summary.id)
      if (Object.hasOwn(state.streaming, summary.id)) {
        continue
      }
      if (this.deferred.has(summary.id)) {
        continue
      }
      const known = this.known.get(summary.id)
      if (!known || summary.updatedAt > known.updatedAt) {
        this.dirty.add(summary.id)
        continue
      }
      if (summary.updatedAt < known.updatedAt) {
        continue
      }
      if (summary.title !== known.title) {
        await this.bumpSession(summary.id, Math.max(Date.now(), summary.updatedAt + 1))
        continue
      }
      this.dirty.delete(summary.id)
    }
    for (const id of [...this.dirty]) {
      if (!localIds.has(id)) {
        this.dirty.delete(id)
      }
    }

    if (this.dirty.size > 0 || this.tombstones.size > 0) {
      this.scheduleFlush(0)
    }
  }

  private async readStableSession(id: string): Promise<Session | null> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const state = useChatStore.getState()
      const summary = state.sessions.find((session) => session.id === id)
      if (!summary) {
        return null
      }
      const cached = Object.hasOwn(state.sessionCache, id) ? state.sessionCache[id] : undefined
      const session = cached ?? (await db.loadSession(id))
      if (!session) {
        return null
      }
      const after = useChatStore.getState()
      const afterSummary = after.sessions.find((entry) => entry.id === id)
      if (!afterSummary) {
        return null
      }
      if (afterSummary.updatedAt === session.updatedAt && afterSummary.title === session.title) {
        return session
      }
    }
    debug('sync: session kept changing, retry later', id)
    return null
  }

  private async flushNow(): Promise<void> {
    if (!this.initialized || !useChatStore.getState().ready) {
      return
    }

    const items: PushItem[] = []
    const sentSessions: SentSession[] = []
    const sentTombstones: Array<{ id: string; updatedAt: number }> = []

    for (const [id, tombstone] of this.tombstones) {
      if (items.length >= MAX_PUSH_ITEMS) {
        break
      }
      items.push({ id, updatedAt: tombstone.updatedAt, deleted: true })
      sentTombstones.push({ id, updatedAt: tombstone.updatedAt })
    }

    for (const id of [...this.dirty]) {
      if (items.length >= MAX_PUSH_ITEMS) {
        break
      }
      const state = useChatStore.getState()
      if (Object.hasOwn(state.streaming, id) || this.deferred.has(id)) {
        continue
      }
      const summary = state.sessions.find((session) => session.id === id)
      if (!summary) {
        this.dirty.delete(id)
        continue
      }
      const known = this.known.get(id)
      if (known && summary.updatedAt === known.updatedAt && summary.title !== known.title) {
        this.scheduleReconcile(0)
        continue
      }
      const session = await this.readStableSession(id)
      if (!session) {
        continue
      }
      items.push({ id, updatedAt: session.updatedAt, deleted: false, payload: session })
      sentSessions.push({ id, updatedAt: session.updatedAt, title: session.title })
    }

    if (items.length === 0) {
      return
    }

    let response
    try {
      response = await pushChanges(this.deviceId, items)
    } catch (error) {
      debug('sync push failed', error)
      const attempt = this.retryAttempt
      this.retryAttempt += 1
      this.scheduleFlush(nextRetryDelay(attempt))
      return
    }

    this.retryAttempt = 0
    for (const sent of sentTombstones) {
      const current = this.tombstones.get(sent.id)
      if (current && current.updatedAt === sent.updatedAt) {
        this.tombstones.delete(sent.id)
      }
    }

    const afterPush = useChatStore.getState()
    for (const sent of sentSessions) {
      const currentSummary = afterPush.sessions.find((session) => session.id === sent.id)
      if (!currentSummary) {
        this.known.delete(sent.id)
        this.dirty.delete(sent.id)
        continue
      }
      this.known.set(sent.id, {
        updatedAt: sent.updatedAt,
        title: sent.title,
        deviceId: this.deviceId,
      })
      if (currentSummary.updatedAt === sent.updatedAt && currentSummary.title === sent.title) {
        this.dirty.delete(sent.id)
      }
    }

    if (response.rejected > 0) {
      this.forceFullPull = true
    }
    this.persist()
    this.schedulePull(0)
    this.scheduleReconcile(0)
    if (this.dirty.size > 0 || this.tombstones.size > 0) {
      this.scheduleFlush(0)
    }
  }
}
