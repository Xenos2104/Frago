export type RemoteChange = {
  id: string
  updatedAt: number
  deleted: boolean
  deviceId: string
  receivedAt: number
  payload?: unknown
}

export type PullResponse = {
  now: number
  items: RemoteChange[]
}

export type PushItem = {
  id: string
  updatedAt: number
  deleted: boolean
  payload?: unknown
}

export type PushResponse = {
  now: number
  accepted: number
  rejected: number
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isRemoteChange = (value: unknown): value is RemoteChange => {
  if (!isRecord(value)) {
    return false
  }
  return (
    typeof value.id === 'string' &&
    typeof value.updatedAt === 'number' &&
    Number.isFinite(value.updatedAt) &&
    typeof value.deleted === 'boolean' &&
    typeof value.deviceId === 'string' &&
    typeof value.receivedAt === 'number' &&
    Number.isFinite(value.receivedAt)
  )
}

const isPullResponse = (value: unknown): value is PullResponse => {
  if (!isRecord(value) || !Array.isArray(value.items) || typeof value.now !== 'number') {
    return false
  }
  return value.items.every(isRemoteChange)
}

const isPushResponse = (value: unknown): value is PushResponse => {
  if (!isRecord(value)) {
    return false
  }
  return (
    typeof value.now === 'number' &&
    typeof value.accepted === 'number' &&
    typeof value.rejected === 'number'
  )
}

export const pullChanges = async (since: number): Promise<PullResponse> => {
  const response = await fetch(`/api/sync?since=${encodeURIComponent(String(since))}`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    credentials: 'same-origin',
    cache: 'no-store',
  })
  if (!response.ok) {
    throw new Error(`sync pull failed (${response.status})`)
  }
  const body: unknown = await response.json()
  if (!isPullResponse(body)) {
    throw new Error('invalid sync pull response')
  }
  return body
}

export const pushChanges = async (
  deviceId: string,
  items: readonly PushItem[]
): Promise<PushResponse> => {
  const response = await fetch('/api/sync', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    cache: 'no-store',
    body: JSON.stringify({ deviceId, items }),
  })
  if (!response.ok) {
    throw new Error(`sync push failed (${response.status})`)
  }
  const body: unknown = await response.json()
  if (!isPushResponse(body)) {
    throw new Error('invalid sync push response')
  }
  return body
}
