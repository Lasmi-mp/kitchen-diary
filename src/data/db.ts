import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type { Category, Recipe } from './library'

// The diary on this device (architecture §4.1). Only the stores in use today exist;
// images, drafts and settings arrive with later versions of the schema.
export const DB_NAME = 'kitchen-diary'
const DB_VERSION = 1

/** Key of the single `meta` record that holds the categories, in screen order. */
export const CATEGORIES_KEY = 'categories'

export interface CategoriesRecord {
  items: Category[]
}

export interface KitchenDiarySchema extends DBSchema {
  recipes: { key: string; value: Recipe }
  meta: { key: string; value: CategoriesRecord }
}

export type KitchenDB = IDBPDatabase<KitchenDiarySchema>

/** Rejects when IndexedDB is missing or cannot be opened (private modes, blocked storage). */
export async function openDatabase(): Promise<KitchenDB> {
  if (typeof indexedDB === 'undefined' || !indexedDB) throw new Error('IndexedDB is not available')
  return openDB<KitchenDiarySchema>(DB_NAME, DB_VERSION, {
    upgrade(database, oldVersion) {
      if (oldVersion < 1) {
        database.createObjectStore('recipes', { keyPath: 'id' })
        database.createObjectStore('meta')
      }
    },
  })
}
