/** 单次请求的批量上限，避免长会话队列一次塞满服务端 */
export const MAX_PUSH_ITEMS = 50

const MAX_RETRY_DELAY_MS = 30_000

/** 失败后指数退避，封顶 30 秒；持续断网时保持重试而不是丢弃本地变更 */
export const nextRetryDelay = (attempt: number): number =>
  Math.min(MAX_RETRY_DELAY_MS, 1000 * 2 ** attempt)
