import { openDB, type DBSchema, type IDBPDatabase, type IDBPTransaction, type StoreNames } from 'idb'
import { isLocalDevHost } from '../domain/local-host'
import type { Draft, Recipe, StoredImage } from './model'
import { normalizeCategoriesRecord, normalizeRecipe, type CategoriesRecord } from './normalize'
import { FIRST_RUN_KEY } from './settings-values'

// The diary on this device (architecture §4.1).
//   v1 (stage 1): recipes, meta{categories}
//   v2: recipes and categories in the v2 model, plus images (store only) and drafts.
export const DB_NAME = 'kitchen-diary'
export const DB_VERSION = 2

/** Key of the single `meta` record that holds the categories, in screen order. */
export const CATEGORIES_KEY = 'categories'
export { DEVICE_PREFIX, FIRST_RUN_KEY, SETTINGS_KEY } from './settings-values'

export type { CategoriesRecord }

export interface KitchenDiarySchema extends DBSchema {
  recipes: { key: string; value: Recipe }
  /** Out-of-line keys: `categories` now; `settings`, `syncState` and others later. */
  meta: { key: string; value: unknown }
  images: { key: string; value: StoredImage; indexes: { recipeId: string } }
  drafts: { key: string; value: Draft }
}

export type KitchenDB = IDBPDatabase<KitchenDiarySchema>
type UpgradeTransaction = IDBPTransaction<KitchenDiarySchema, StoreNames<KitchenDiarySchema>[], 'versionchange'>

/** Rewrites every v1 record in the v2 shape, inside the upgrade transaction: either the whole
    database moves to v2 or (on any failure) the upgrade is rolled back and v1 stays as it was.
    A record that cannot be understood is left untouched rather than dropped. */
async function upgradeRecordsToV2(tx: UpgradeTransaction): Promise<void> {
  const now = Date.now()
  const recipes = tx.objectStore('recipes')
  let cursor = await recipes.openCursor()
  while (cursor) {
    const next = normalizeRecipe(cursor.value, now)
    if (next && next.id === cursor.key) await cursor.update(next)
    cursor = await cursor.continue()
  }
  const meta = tx.objectStore('meta')
  const categories = normalizeCategoriesRecord(await meta.get(CATEGORIES_KEY), now)
  if (categories) await meta.put(categories, CATEGORIES_KEY)
}

/** The v1 → v2 upgrade failed and was rolled back: the diary is in the database, but unreadable now. */
export class UpgradeFailedError extends Error {
  constructor(cause: unknown) {
    super('Kitchen Diary: the database upgrade failed', { cause })
    this.name = 'UpgradeFailedError'
  }
}

export interface OpenHandlers {
  /** Our open waits for another tab that holds an older version open. */
  blocked?(): void
  /** Another tab wants a newer version: the connection has been closed, writes must stop. */
  closed?(reason: 'blocking' | 'terminated'): void
}

const DEVICE_PATTERN = /^[A-Za-z0-9_-]{1,40}$/

/**
 * The database of this device. On the developer's own machine only, `?device=<name>` opens a
 * separate database, so two tabs can play two devices of one person (testing sync, `?emu=`).
 * On any other host the parameter is ignored: a crafted link can never hide somebody's diary.
 */
export function databaseName(loc: { hostname: string; search: string } | undefined = globalThis.location): string {
  if (!loc || !isLocalDevHost(loc.hostname)) return DB_NAME
  const device = new URLSearchParams(loc.search).get('device')
  return device !== null && DEVICE_PATTERN.test(device) ? `${DB_NAME}-device-${device}` : DB_NAME
}

/** Rejects when IndexedDB is missing or cannot be opened (private modes, blocked storage);
    with UpgradeFailedError when an existing v1 database could not be moved to v2. */
export async function openDatabase(handlers: OpenHandlers = {}): Promise<KitchenDB> {
  if (typeof indexedDB === 'undefined' || !indexedDB) throw new Error('IndexedDB is not available')
  let upgradingFrom = 0
  let opened: KitchenDB | undefined
  try {
    opened = await openDB<KitchenDiarySchema>(databaseName(), DB_VERSION, {
      upgrade(database, oldVersion, _newVersion, tx) {
        upgradingFrom = oldVersion
        if (oldVersion < 1) {
          database.createObjectStore('recipes', { keyPath: 'id' })
          const meta = database.createObjectStore('meta')
          // A brand-new diary: the library creates the starting categories once (and removes this).
          meta.put(true, FIRST_RUN_KEY).catch(() => {})
        }
        if (oldVersion < 2) {
          const images = database.createObjectStore('images', { keyPath: 'id' })
          images.createIndex('recipeId', 'recipeId')
          database.createObjectStore('drafts', { keyPath: 'recipeId' })
        }
        if (oldVersion === 1) {
          // A failed request aborts the transaction, so openDB rejects and the old data stays intact.
          // openDB itself reports the failure; the transaction's own promise must not go unhandled.
          tx.done.catch(() => {})
          upgradeRecordsToV2(tx).catch((error: unknown) => {
            console.error('Kitchen Diary: could not move the diary to the v2 model', error)
            try {
              tx.abort()
            } catch {
              // Already finished or aborted.
            }
          })
        }
      },
      blocked() {
        handlers.blocked?.()
      },
      // A newer version is waiting (another tab was updated): let it through and stop writing here.
      blocking() {
        opened?.close()
        handlers.closed?.('blocking')
      },
      terminated() {
        handlers.closed?.('terminated')
      },
    })
  } catch (error) {
    if (upgradingFrom >= 1) throw new UpgradeFailedError(error)
    throw error
  }
  return opened
}
