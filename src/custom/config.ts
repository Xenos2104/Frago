/** 服务端返回的运行配置；不包含任何密钥 */
export type FragoConfig = {
  managedKey: boolean
  syncEnabled: boolean
  version?: string
}

/** 没有后端时保持上游原本的直连行为 */
export const DIRECT_CONFIG: FragoConfig = { managedKey: false, syncEnabled: false }

const BOOT_FLAG = '__FRAGO_BOOT__'
const CONFIG_TIMEOUT_MS = 800

const isConfig = (value: unknown): value is FragoConfig => {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  const config = value as Record<string, unknown>
  return (
    typeof config.managedKey === 'boolean' &&
    typeof config.syncEnabled === 'boolean' &&
    (config.version === undefined || typeof config.version === 'string')
  )
}

/** 服务端在 index.html 中注入的运行配置，能赶在上游的 ensureApiKey 之前同步生效 */
export const readBootConfig = (): FragoConfig | null => {
  try {
    const value = Reflect.get(globalThis, BOOT_FLAG) as unknown
    return isConfig(value) ? value : null
  } catch {
    return null
  }
}

const fetchConfig = async (): Promise<FragoConfig> => {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), CONFIG_TIMEOUT_MS)
  try {
    const response = await fetch('/api/config', {
      headers: { Accept: 'application/json' },
      credentials: 'same-origin',
      cache: 'no-store',
      signal: controller.signal,
    })
    if (!response.ok) {
      return DIRECT_CONFIG
    }
    const value: unknown = await response.json()
    return isConfig(value) ? value : DIRECT_CONFIG
  } catch {
    // 没有后端、后端挂了或返回不合法配置时，退回直连模式
    return DIRECT_CONFIG
  } finally {
    clearTimeout(timer)
  }
}

let configPromise: Promise<FragoConfig> | undefined

/** 每个页面只探测一次，请求方共享同一个 Promise，首屏请求在拦截器里等待它 */
export const loadConfig = (): Promise<FragoConfig> => {
  const boot = readBootConfig()
  if (boot) {
    return Promise.resolve(boot)
  }
  configPromise ??= fetchConfig()
  return configPromise
}
