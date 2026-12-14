import { normalizeSession } from '../../services/chat/branches.js'
import type { Session } from '../../services/chat/types.js'
import type { RemoteChange } from '../api/backend.js'
import type { KnownEntry, Tombstone } from './types.js'

export type LocalMeta = {
  updatedAt: number
  title: string
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export const remoteTitle = (item: RemoteChange): string | null => {
  if (item.deleted) {
    return null
  }
  return isRecord(item.payload) && typeof item.payload.title === 'string'
    ? item.payload.title
    : null
}

/** 只接受基本结构完整的会话，嵌套消息保持原样，兼容上游后续新增字段 */
export const toRemoteSession = (item: RemoteChange): Session | null => {
  if (item.deleted) {
    return null
  }
  const payload = item.payload
  if (!isRecord(payload) || payload.id !== item.id) {
    return null
  }
  if (
    typeof payload.title !== 'string' ||
    typeof payload.createdAt !== 'number' ||
    typeof payload.updatedAt !== 'number' ||
    !Array.isArray(payload.messages)
  ) {
    return null
  }
  const messagesValid = payload.messages.every(
    (message) =>
      isRecord(message) &&
      typeof message.id === 'string' &&
      (message.role === 'user' || message.role === 'assistant')
  )
  if (!messagesValid) {
    return null
  }
  const session = { ...(payload as unknown as Session), updatedAt: item.updatedAt }
  return normalizeSession(session)
}

const isClean = (local: LocalMeta, known: KnownEntry | undefined): boolean =>
  known !== undefined && known.updatedAt === local.updatedAt && known.title === local.title

/** 与本地版本比较后决定远端会话是否覆盖本地 */
export const shouldApplyRemoteSession = (
  local: LocalMeta,
  remote: RemoteChange,
  remoteTitleValue: string,
  known: KnownEntry | undefined,
  localDeviceId: string
): boolean => {
  if (remote.updatedAt !== local.updatedAt) {
    return remote.updatedAt > local.updatedAt
  }
  if (isClean(local, known)) {
    return true
  }
  // 同一设备在相同 updatedAt 下改了标题：本地尚未推送，保留本地
  if (
    remoteTitleValue !== local.title &&
    known?.deviceId === localDeviceId &&
    known.updatedAt === local.updatedAt
  ) {
    return false
  }
  return remote.deviceId > localDeviceId
}

export const shouldApplyRemoteDelete = (
  local: LocalMeta,
  remote: RemoteChange,
  known: KnownEntry | undefined,
  localDeviceId: string
): boolean => {
  if (remote.updatedAt !== local.updatedAt) {
    return remote.updatedAt > local.updatedAt
  }
  if (isClean(local, known)) {
    return true
  }
  return remote.deviceId > localDeviceId
}

/** 本地待推送的墓碑与远端旧版本相遇时，墓碑是否仍然占优 */
export const isLocalTombstoneWinning = (
  tombstone: Tombstone,
  remote: RemoteChange,
  localDeviceId: string
): boolean =>
  tombstone.updatedAt > remote.updatedAt ||
  (tombstone.updatedAt === remote.updatedAt && localDeviceId > remote.deviceId)
