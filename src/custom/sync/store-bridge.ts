import { useChatStore } from '../../services/chat/store.js'

export type StoreBridgeHandlers = {
  isSuppressed: () => boolean
  onChanged: () => void
  onDeleted: (ids: string[]) => void
}

/** 只监听 store 的状态变化；会话的增删改查仍由上游函数完成 */
export const bindStoreChanges = (handlers: StoreBridgeHandlers): (() => void) =>
  useChatStore.subscribe((state, previous) => {
    if (handlers.isSuppressed()) {
      return
    }
    if (state.sessions !== previous.sessions) {
      const currentIds = new Set(state.sessions.map((session) => session.id))
      const removed = previous.sessions
        .map((session) => session.id)
        .filter((id) => !currentIds.has(id))
      if (removed.length > 0) {
        handlers.onDeleted(removed)
      }
    }
    if (
      state.sessions !== previous.sessions ||
      state.streaming !== previous.streaming ||
      state.importingHistory !== previous.importingHistory ||
      state.ready !== previous.ready
    ) {
      handlers.onChanged()
    }
  })
