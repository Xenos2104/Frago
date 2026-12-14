import { SyncEngine } from './engine.js'

const STARTED = Symbol.for('frago.sync.started')

export const startSync = (): void => {
  if (Reflect.get(globalThis, STARTED) === true) {
    return
  }
  Object.defineProperty(globalThis, STARTED, { value: true })
  new SyncEngine().start()
}
