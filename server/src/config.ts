import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

export type ServerConfig = {
  port: number
  hostname: string
  dataDir: string
  webDir: string
  upstreamOrigin: string
  adminToken: string | null
  envApiKey: string | null
  syncEnabled: boolean
  version: string
}

const readVersion = (): string => {
  try {
    const raw = readFileSync(new URL('../package.json', import.meta.url), 'utf8')
    const pkg = JSON.parse(raw) as { version?: unknown }
    return typeof pkg.version === 'string' ? pkg.version : '0.0.0'
  } catch {
    return '0.0.0'
  }
}

const parsePort = (raw: string | undefined, fallback: number): number => {
  if (!raw) {
    return fallback
  }
  const port = Number(raw)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid PORT: ${raw}`)
  }
  return port
}

const parseUpstream = (raw: string | undefined): string => {
  if (!raw) {
    return 'https://api.deepseek.com'
  }
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error(`Invalid FRAGO_UPSTREAM: ${raw}`)
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error(`Unsupported FRAGO_UPSTREAM protocol: ${url.protocol}`)
  }
  return url.origin
}

export const loadServerConfig = (): ServerConfig => {
  const rawWebDir = process.env.FRAGO_WEB_DIR?.trim()
  const rawDataDir = process.env.FRAGO_DATA_DIR?.trim()
  const envApiKey = process.env.DEEPSEEK_API_KEY?.trim() || null
  const adminToken = process.env.FRAGO_ADMIN_TOKEN?.trim() || null
  const syncEnv = process.env.FRAGO_SYNC_ENABLED?.trim().toLowerCase()

  return {
    port: parsePort(process.env.PORT?.trim(), 8787),
    hostname: process.env.HOST?.trim() || '0.0.0.0',
    dataDir: resolve(rawDataDir || 'data'),
    // 本地从 server/src 出发；镜像里用 FRAGO_WEB_DIR 显式指向构建产物
    webDir: rawWebDir ? resolve(rawWebDir) : resolve(import.meta.dirname, '../../dist'),
    upstreamOrigin: parseUpstream(process.env.FRAGO_UPSTREAM?.trim()),
    adminToken,
    envApiKey,
    syncEnabled: !(syncEnv === 'false' || syncEnv === '0'),
    version: readVersion(),
  }
}
