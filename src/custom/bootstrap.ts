import { useSettings } from '../services/settings.js'
import { installFetchInterceptor } from './api/fetch-interceptor.js'
import { loadConfig, readBootConfig, type FragoConfig } from './config.js'
import { startSync } from './sync/index.js'

/** 仅用于让上游 UI 认为已有 Key，不会写入 localStorage */
export const MANAGED_KEY = '__frago_managed__'

const applyConfig = (config: FragoConfig) => {
  if (config.managedKey) {
    // 托管模式：Key 只在服务端，浏览器只保留这个内存态占位值
    useSettings.setState({ apiKey: MANAGED_KEY })
  }
  if (config.syncEnabled) {
    startSync()
  }
}

// 同步应用注入的配置，赶在 React 的 ensureApiKey 之前设置哨兵
const boot = readBootConfig()
if (boot) {
  applyConfig(boot)
}

// 先装拦截器；它的配置请求会复用下面同一个 Promise
installFetchInterceptor()

void loadConfig().then(applyConfig)
