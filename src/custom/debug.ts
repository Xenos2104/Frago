/** 调试开关：localStorage['frago:debug']='1' 时输出，避免常驻日志 */
export const isDebug = (): boolean => {
  try {
    return localStorage.getItem('frago:debug') === '1'
  } catch {
    return false
  }
}

export const debug = (...args: unknown[]) => {
  if (!isDebug()) {
    return
  }
  // eslint-disable-next-line no-console
  console.info('[frago]', ...args)
}
