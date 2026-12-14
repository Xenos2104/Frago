import type { Context } from 'hono'
import type { Store } from '../db.ts'

export const configHandler = (store: Store) => (c: Context) =>
  c.json(store.getPublicConfig())
