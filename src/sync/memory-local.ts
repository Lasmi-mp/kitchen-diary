import type { Recipe } from '../data/model'
import type {
  CategoriesRecord, CleanMark, ImageHead, LocalImage, LocalStore, RecipeHead, RecipeWrite,
  SettingsRecord, SyncState,
} from './local'

// An in-memory LocalStore for tests and for the emulation. It follows the contract in local.ts
// exactly (copies in and out, atomic conditional batches, bookkeeping kept beside the record),
// so engine tests mean something for the real adapter too.

export interface MemoryLocal extends LocalStore {
  /**
   * The app's own write path (an edit by the person): stores the record as given and keeps the
   * sync bookkeeping untouched, like the real database adapter must.
   */
  appPut(record: Recipe): void
  /** The app saves an editor draft (only counted here). */
  appPutDraft(recipeId: string): void
  /** Direct access for tests: copies of everything stored. */
  allRecipes(): Recipe[]
  allImages(): LocalImage[]
}

interface Bookkeeping {
  base: number | null
  history: readonly number[]
}

function clone<T>(v: T): T {
  return structuredClone(v)
}

const EMPTY_SYNC: SyncState = { ownerId: null, cursor: null, lastSyncedAt: null }
const NO_BOOKKEEPING: Bookkeeping = { base: null, history: [] }

export function createMemoryLocal(): MemoryLocal {
  let recipes = new Map<string, Recipe>()
  // Kept apart from the record on purpose: it is sync bookkeeping, not part of the recipe.
  let books = new Map<string, Bookkeeping>()
  let images = new Map<string, LocalImage>()
  let drafts = new Set<string>()
  let categories: CategoriesRecord | null = null
  let settings: SettingsRecord | null = null
  let sync: SyncState = { ...EMPTY_SYNC }

  function head(r: Recipe): RecipeHead {
    const ids = new Set(r.imageIds)
    if (r.coverImageId) ids.add(r.coverImageId)
    const b = books.get(r.id) ?? NO_BOOKKEEPING
    return {
      id: r.id, updated: r.updated, deleted: r.deleted, purged: r.purged, dirty: r.dirty,
      base: b.base, history: [...b.history], imageIds: [...ids],
    }
  }

  return {
    async listRecipeHeads() {
      return [...recipes.values()].map(head)
    },
    async getRecipe(id) {
      const r = recipes.get(id)
      return r ? clone(r) : null
    },
    async putRecipes(writes: RecipeWrite[]) {
      // Check everything first: all or nothing, like one IndexedDB transaction.
      for (const w of writes) {
        const cur = recipes.get(w.record.id)
        if ((cur ? cur.updated : null) !== w.ifUpdated) return false
      }
      for (const w of writes) {
        recipes.set(w.record.id, clone(w.record))
        books.set(w.record.id, { base: w.base, history: [...w.history] })
      }
      return true
    },
    async listImageHeads() {
      return [...images.values()].map((i): ImageHead => ({ id: i.id, recipeId: i.recipeId, dirty: i.dirty }))
    },
    async getImage(id) {
      const i = images.get(id)
      return i ? clone(i) : null
    },
    async putImage(image) {
      images.set(image.id, clone(image))
    },
    async deleteImages(ids) {
      for (const id of ids) images.delete(id)
    },
    async getCategories() {
      return categories ? clone(categories) : null
    },
    async putCategories(record, ifUpdated) {
      if ((categories ? categories.updated : null) !== ifUpdated) return false
      categories = clone(record)
      return true
    },
    async getSettings() {
      return settings ? clone(settings) : null
    },
    async putSettings(record, ifUpdated) {
      if ((settings ? settings.updated : null) !== ifUpdated) return false
      settings = clone(record)
      return true
    },
    async markClean(marks: CleanMark[]) {
      for (const m of marks) {
        if (m.kind === 'recipe') {
          const r = recipes.get(m.id)
          if (!r) continue
          books.set(m.id, { base: m.updated, history: [...(m.history ?? [])] })
          if (r.updated === m.updated) r.dirty = false
        } else if (m.kind === 'image') {
          const i = images.get(m.id)
          if (i && i.updated === m.updated) i.dirty = false
        } else if (m.kind === 'categories') {
          if (categories && categories.updated === m.updated) categories.dirty = false
        } else if (settings && settings.updated === m.updated) {
          settings.dirty = false
        }
      }
    },
    async countDrafts() {
      return drafts.size
    },
    async getSyncState() {
      return { ...sync }
    },
    async setSyncState(state) {
      sync = { ...state }
    },
    async clearAll() {
      recipes = new Map()
      books = new Map()
      images = new Map()
      drafts = new Set()
      categories = null
      settings = null
      sync = { ...EMPTY_SYNC }
    },
    appPut(record) {
      recipes.set(record.id, clone(record))
      if (!books.has(record.id)) books.set(record.id, NO_BOOKKEEPING)
    },
    appPutDraft(recipeId) {
      drafts.add(recipeId)
    },
    allRecipes: () => [...recipes.values()].map(clone),
    allImages: () => [...images.values()].map(clone),
  }
}
