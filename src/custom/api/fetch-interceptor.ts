import { API_ORIGIN } from '../../services/api/client.js'
import { loadConfig } from '../config.js'
import { debug } from '../debug.js'

const WRAPPED = Symbol.for('frago.fetch')
const API_ORIGIN_URL = new URL(API_ORIGIN).origin

type FetchInput = RequestInfo | URL
type FetchInit = RequestInit | undefined
type FetchFn = (input: FetchInput, init?: FetchInit) => Promise<Response>

const proxyUrl = (url: URL): URL => {
  const target = new URL(`/api/ds${url.pathname}${url.search}`, window.location.origin)
  return target
}

/** 托管模式由后端注入真实 Key，浏览器侧的旧 Key 不能透传过去 */
const stripAuth = (headers: Headers) => {
  headers.delete('authorization')
  headers.delete('x-api-key')
}

const readUrl = (input: FetchInput): URL | null => {
  try {
    const raw = input instanceof Request ? input.url : String(input)
    return new URL(raw, window.location.href)
  } catch {
    return null
  }
}

/**
 * 只改写发往 DeepSeek 的请求；其余请求、直连模式和响应流一律原样放行。
 * 不读取请求体、不消费响应体，保证 SSE 与 multipart 上传不受影响。
 */
export const installFetchInterceptor = () => {
  const current = globalThis.fetch
  if (Reflect.get(current, WRAPPED) === true) {
    return
  }
  // DOM 与 @types/node 的 fetch 重载不一致，这里统一成浏览器侧签名
  const original = current.bind(globalThis) as unknown as FetchFn

  const wrapped: FetchFn = async (input, init) => {
    const url = readUrl(input)
    if (!url || url.origin !== API_ORIGIN_URL) {
      return original(input, init)
    }
    const config = await loadConfig()
    if (!config.managedKey) {
      return original(input, init)
    }

    const target = proxyUrl(url)
    debug('fetch', url.href, '->', target.href)

    if (input instanceof Request) {
      const source = init ? new Request(input, init) : input
      const headers = new Headers(source.headers)
      stripAuth(headers)
      const cleaned = new Request(source, { headers })
      return original(new Request(target, cleaned))
    }

    const headers = new Headers(init?.headers)
    stripAuth(headers)
    return original(target, { ...init, headers })
  }

  Object.defineProperty(wrapped, WRAPPED, { value: true })
  globalThis.fetch = wrapped as unknown as typeof fetch
}
