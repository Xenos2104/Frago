const DEVICE_KEY = 'frago:device'
const MAX_DEVICE_ID_LENGTH = 128

const createDeviceId = (): string =>
  typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`

export const getDeviceId = (): string => {
  try {
    const saved = localStorage.getItem(DEVICE_KEY)
    if (saved && saved.length <= MAX_DEVICE_ID_LENGTH) {
      return saved
    }
  } catch {
    // 存储不可用时使用本次会话内的临时 ID
  }
  const id = createDeviceId()
  try {
    localStorage.setItem(DEVICE_KEY, id)
  } catch {
    // 存储不可用时每次打开页面会得到新 ID，但同步仍可工作
  }
  return id
}
