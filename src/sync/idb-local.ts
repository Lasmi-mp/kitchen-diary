import { CATEGORIES_KEY, type KitchenDB } from '../data/db'
import type { Recipe, StoredImage } from '../data/model'
import type {
  CategoriesRecord, CleanMark, ImageHead, LocalImage, LocalStore, RecipeHead, RecipeWrite, SettingsRecord, SyncState,
} from './local'

// The LocalStore over the app's IndexedDB (schema v2 in src/data/db.ts), following
// docs/sync-adapters.md. No schema change: the engine's bookkeeping lives in the `meta` store
// under its own keys, beside the app's `categories` record.
//
// Transactions only ever await IndexedDB requests (anything else would let the transaction
// auto-commit half-way). Blob ↔ bytes conversion happens before or after them.

/** `{ [recipeId]: { base, history } }`: one record, read and written in the same transaction as the recipes. */
export const SYNC_BOOK_KEY = 'sync.book'
/** The engine's SyncState. */
export const SYNC_STATE_KEY = 'sync.state'
/** The synced settings record `{ values, updated, dirty }`. */
export const SETTINGS_KEY = 'settings'

export interface IdbLocalHooks {
  /** Recipes whose stored record changed (written, or `dirty` cleared). */
  onRecipesChanged?(ids: string[]): void
  onCategoriesChanged?(): void
  onSettingsChanged?(): void
  /** Images written, deleted, or with `dirty` cleared. */
  onImagesChanged?(ids: string[]): void
  /** Everything was removed (account switch). */
  onCleared?(): void
}

interface Book {
  base: number | null
  history: number[]
}

type BookRecord = Record<string, Book>

const EMPTY_SYNC: SyncState = { ownerId: null, cursor: null, lastSyncedAt: null }

function asBook(raw: unknown): BookRecord {
  return raw && typeof raw === 'object' ? { ...(raw as BookRecord) } : {}
}

function asSyncState(raw: unknown): SyncState {
  if (!raw || typeof raw !== 'object') return { ...EMPTY_SYNC }
  const o = raw as Partial<SyncState>
  return {
    ownerId: typeof o.ownerId === 'string' ? o.ownerId : null,
    cursor: typeof o.cursor === 'string' ? o.cursor : null,
    lastSyncedAt: typeof o.lastSyncedAt === 'number' ? o.lastSyncedAt : null,
  }
}

function asCategories(raw: unknown): CategoriesRecord | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Partial<CategoriesRecord>
  if (!Array.isArray(o.items) || typeof o.updated !== 'number') return null
  return { items: o.items, updated: o.updated, dirty: o.dirty === true }
}

function asSettings(raw: unknown): SettingsRecord | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Partial<SettingsRecord>
  if (!o.values || typeof o.values !== 'object' || typeof o.updated !== 'number') return null
  return { values: o.values, updated: o.updated, dirty: o.dirty === true }
}

function headOf(r: Recipe, book: BookRecord): RecipeHead {
  const ids = new Set(r.imageIds)
  if (r.coverImageId) ids.add(r.coverImageId)
  const b = book[r.id]
  return {
    id: r.id, updated: r.updated, deleted: r.deleted, purged: r.purged, dirty: r.dirty,
    base: b ? b.base : null, history: b ? [...b.history] : [], imageIds: [...ids],
  }
}

async function blobToBytes(blob: Blob): Promise<Uint8Array> {
  return new Uint8Array(await blob.arrayBuffer())
}

export function createIdbLocalStore(db: KitchenDB, hooks: IdbLocalHooks = {}): LocalStore {
  // Hooks are UI code: a throwing one must not turn a committed write into a failed call.
  const call = (fn: (() => void) | undefined) => {
    try {
      fn?.()
    } catch {
      // ignored on purpose
    }
  }

  return {
    async listRecipeHeads() {
      const tx = db.transaction(['recipes', 'meta'])
      const [recipes, book] = await Promise.all([tx.objectStore('recipes').getAll(), tx.objectStore('meta').get(SYNC_BOOK_KEY)])
      await tx.done
      const b = asBook(book)
      return recipes.map((r) => headOf(r, b))
    },

    async getRecipe(id) {
      return (await db.get('recipes', id)) ?? null
    },

    async putRecipes(writes: RecipeWrite[]) {
      if (!writes.length) return true
      const tx = db.transaction(['recipes', 'meta'], 'readwrite')
      const recipes = tx.objectStore('recipes')
      const meta = tx.objectStore('meta')
      const [current, rawBook] = await Promise.all([
        Promise.all(writes.map((w) => recipes.get(w.record.id))),
        meta.get(SYNC_BOOK_KEY),
      ])
      const ok = writes.every((w, i) => (current[i] ? current[i].updated : null) === w.ifUpdated)
      if (!ok) {
        // Nothing was written: let the (read-only in effect) transaction finish and report the refusal.
        await tx.done
        return false
      }
      const book = asBook(rawBook)
      for (const w of writes) book[w.record.id] = { base: w.base, history: [...w.history] }
      await Promise.all([...writes.map((w) => recipes.put(w.record)), meta.put(book, SYNC_BOOK_KEY)])
      await tx.done
      call(() => hooks.onRecipesChanged?.(writes.map((w) => w.record.id)))
      return true
    },

    async listImageHeads() {
      const all = await db.getAll('images')
      return all.map((i): ImageHead => ({ id: i.id, recipeId: i.recipeId, dirty: i.dirty }))
    },

    async getImage(id) {
      const stored = await db.get('images', id)
      if (!stored) return null
      // Outside any transaction: reading a Blob is not an IndexedDB request.
      return {
        id: stored.id, recipeId: stored.recipeId, bytes: await blobToBytes(stored.blob), mime: stored.mime,
        width: stored.width, height: stored.height, updated: stored.updated, dirty: stored.dirty,
      }
    },

    async putImage(image: LocalImage) {
      const record: StoredImage = {
        id: image.id, recipeId: image.recipeId, blob: new Blob([image.bytes.slice()], { type: image.mime }),
        mime: image.mime, width: image.width, height: image.height, updated: image.updated, dirty: image.dirty,
      }
      await db.put('images', record)
      call(() => hooks.onImagesChanged?.([image.id]))
    },

    async deleteImages(ids) {
      if (!ids.length) return
      const tx = db.transaction('images', 'readwrite')
      const store = tx.objectStore('images')
      const existing = await Promise.all(ids.map((id) => store.getKey(id)))
      const gone = ids.filter((_, i) => existing[i] !== undefined)
      await Promise.all(gone.map((id) => store.delete(id)))
      await tx.done
      if (gone.length) call(() => hooks.onImagesChanged?.(gone))
    },

    async getCategories() {
      return asCategories(await db.get('meta', CATEGORIES_KEY))
    },

    async putCategories(record, ifUpdated) {
      const tx = db.transaction('meta', 'readwrite')
      const meta = tx.objectStore('meta')
      const cur = asCategories(await meta.get(CATEGORIES_KEY))
      if ((cur ? cur.updated : null) !== ifUpdated) {
        await tx.done
        return false
      }
      await meta.put(record, CATEGORIES_KEY)
      await tx.done
      call(() => hooks.onCategoriesChanged?.())
      return true
    },

    async getSettings() {
      return asSettings(await db.get('meta', SETTINGS_KEY))
    },

    async putSettings(record, ifUpdated) {
      const tx = db.transaction('meta', 'readwrite')
      const meta = tx.objectStore('meta')
      const cur = asSettings(await meta.get(SETTINGS_KEY))
      if ((cur ? cur.updated : null) !== ifUpdated) {
        await tx.done
        return false
      }
      await meta.put(record, SETTINGS_KEY)
      await tx.done
      call(() => hooks.onSettingsChanged?.())
      return true
    },

    async markClean(marks: CleanMark[]) {
      if (!marks.length) return
      const tx = db.transaction(['recipes', 'images', 'meta'], 'readwrite')
      const recipes = tx.objectStore('recipes')
      const images = tx.objectStore('images')
      const meta = tx.objectStore('meta')
      const changedRecipes: string[] = []
      const changedImages: string[] = []
      let categoriesChanged = false
      let settingsChanged = false
      let book: BookRecord | null = null
      for (const m of marks) {
        if (m.kind === 'recipe') {
          const r = await recipes.get(m.id)
          if (!r) continue
          book ??= asBook(await meta.get(SYNC_BOOK_KEY))
          // The cloud holds this version now, even if the record was edited during the upload.
          book[m.id] = { base: m.updated, history: [...(m.history ?? [])] }
          if (r.updated === m.updated && r.dirty) {
            await recipes.put({ ...r, dirty: false })
            changedRecipes.push(m.id)
          }
        } else if (m.kind === 'image') {
          const i = await images.get(m.id)
          if (i && i.updated === m.updated && i.dirty) {
            await images.put({ ...i, dirty: false })
            changedImages.push(m.id)
          }
        } else {
          const key = m.kind === 'categories' ? CATEGORIES_KEY : SETTINGS_KEY
          const raw = await meta.get(key)
          const rec = m.kind === 'categories' ? asCategories(raw) : asSettings(raw)
          if (rec && rec.updated === m.updated && rec.dirty) {
            await meta.put({ ...(raw as object), dirty: false }, key)
            if (m.kind === 'categories') categoriesChanged = true
            else settingsChanged = true
          }
        }
      }
      if (book) await meta.put(book, SYNC_BOOK_KEY)
      await tx.done
      if (changedRecipes.length) call(() => hooks.onRecipesChanged?.(changedRecipes))
      if (changedImages.length) call(() => hooks.onImagesChanged?.(changedImages))
      if (categoriesChanged) call(() => hooks.onCategoriesChanged?.())
      if (settingsChanged) call(() => hooks.onSettingsChanged?.())
    },

    async countDrafts() {
      return db.count('drafts')
    },

    async getSyncState() {
      return asSyncState(await db.get('meta', SYNC_STATE_KEY))
    },

    async setSyncState(state) {
      await db.put('meta', { ownerId: state.ownerId, cursor: state.cursor, lastSyncedAt: state.lastSyncedAt }, SYNC_STATE_KEY)
    },

    async clearAll() {
      // Every meta key goes: today `meta` holds only synced data and sync bookkeeping (device-only
      // UI preferences live in localStorage), so nothing there may survive an account switch.
      const tx = db.transaction(['recipes', 'images', 'drafts', 'meta'], 'readwrite')
      await Promise.all([
        tx.objectStore('recipes').clear(),
        tx.objectStore('images').clear(),
        tx.objectStore('drafts').clear(),
        tx.objectStore('meta').clear(),
      ])
      await tx.done
      call(() => hooks.onCleared?.())
    },
  }
}
