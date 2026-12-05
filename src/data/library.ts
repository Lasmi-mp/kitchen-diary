import { useSyncExternalStore } from 'react'
import { readLocal, writeLocal } from '../storage'
import { CATEGORIES_KEY, openDatabase, type KitchenDB } from './db'

// The diary lives in IndexedDB (see db.ts). Stage 1 kept it in localStorage under LEGACY_KEY:
// initLibrary() moves that into the database once and keeps the raw text under BACKUP_KEY.
// Without IndexedDB the diary stays in localStorage under LEGACY_KEY as before.
const LEGACY_KEY = 'kd.library'
const BACKUP_KEY = 'kd.library.backup'

export const UNITS = [
  'g', 'kg', 'ml', 'l', 'tsp', 'tbsp', 'cup', 'pcs', 'clove', 'pinch', 'handful', 'taste',
] as const
export type Unit = (typeof UNITS)[number]

export interface Category {
  id: string
  name: string
}

export interface Ingredient {
  name: string
  /** null when the unit alone says it all ("to taste", "a handful") */
  amount: number | null
  unit: Unit
}

export interface Recipe {
  id: string
  title: string
  categoryId: string | null
  minutes: number | null
  servings: number | null
  ingredients: readonly Ingredient[]
  method: string
  /** When the recipe was first written down, ms. Keeps the contents in the order of writing. */
  created: number
  favorite: boolean
  /** 1–5, or null when not rated yet */
  difficulty: number | null
  /** 1–5, or null when not rated yet */
  taste: number | null
}

interface Library {
  recipes: readonly Recipe[]
  categories: readonly Category[]
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

const rating = (value: unknown): number | null =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 5 ? value : null

/** Brings a recipe read from storage (IndexedDB or the legacy localStorage record) up to the
    current model. Returns null for a record without an id: it cannot be shown or saved. */
export function normalizeRecipe(raw: unknown): Recipe | null {
  if (!isObject(raw) || typeof raw.id !== 'string' || !raw.id) return null
  return {
    ...(raw as unknown as Recipe),
    ingredients: Array.isArray(raw.ingredients) ? (raw.ingredients as Ingredient[]) : [],
    created: typeof raw.created === 'number' && Number.isFinite(raw.created) ? raw.created : 0,
    favorite: raw.favorite === true,
    difficulty: rating(raw.difficulty),
    taste: rating(raw.taste),
  }
}

function normalizeCategory(raw: unknown): Category | null {
  if (!isObject(raw) || typeof raw.id !== 'string' || !raw.id) return null
  return { ...(raw as unknown as Category), name: typeof raw.name === 'string' ? raw.name : '' }
}

const normalizeAll = <T>(items: readonly unknown[], normalize: (raw: unknown) => T | null): T[] =>
  items.map(normalize).filter((item): item is T => item !== null)

/** The stage 1 record, or null when it is missing or damaged. */
function parseLegacy(raw: string | null): { recipes: unknown[]; categories: unknown[] } | null {
  if (raw === null) return null
  try {
    const saved: unknown = JSON.parse(raw)
    if (isObject(saved) && Array.isArray(saved.recipes) && Array.isArray(saved.categories)) {
      return { recipes: saved.recipes, categories: saved.categories }
    }
  } catch {
    // Damaged text stays where it is; nothing is read from it.
  }
  return null
}

// Where changes go: nowhere before initLibrary() (tests, setLibrary), the database after it,
// or the legacy localStorage record when IndexedDB is unusable.
type Mode = { kind: 'memory' } | { kind: 'idb'; db: KitchenDB } | { kind: 'local' }

let library: Library = { recipes: [], categories: [] }
let mode: Mode = { kind: 'memory' }
let queue: Promise<void> = Promise.resolve()
const listeners = new Set<() => void>()

function notify(): void {
  listeners.forEach((listener) => listener())
}

interface Change {
  put?: Recipe
  remove?: string
  categories?: boolean
}

function commit(next: Library, change: Change | null): void {
  library = next
  if (change) persist(change)
  notify()
}

function persist(change: Change): void {
  if (mode.kind === 'local') {
    writeLocal(LEGACY_KEY, JSON.stringify(library))
    return
  }
  if (mode.kind !== 'idb') return
  const { db } = mode
  const categories = change.categories ? [...library.categories] : null
  queue = queue
    .then(async () => {
      const stores = categories ? (['recipes', 'meta'] as const) : (['recipes'] as const)
      const tx = db.transaction([...stores], 'readwrite')
      if (change.put) void tx.objectStore('recipes').put(change.put)
      if (change.remove !== undefined) void tx.objectStore('recipes').delete(change.remove)
      if (categories) void tx.objectStore('meta').put({ items: categories }, CATEGORIES_KEY)
      await tx.done
    })
    .catch((error: unknown) => console.error('Kitchen Diary: could not save a change', error))
}

/** Resolves once every change made so far has reached the database. */
export async function whenSaved(): Promise<void> {
  let current: Promise<void>
  do {
    current = queue
    await current
  } while (current !== queue)
}

/** Adds legacy records whose ids are not in the database yet; never overwrites one. */
async function migrate(db: KitchenDB, legacy: { recipes: unknown[]; categories: unknown[] }): Promise<void> {
  const tx = db.transaction(['recipes', 'meta'], 'readwrite')
  const recipes = tx.objectStore('recipes')
  const meta = tx.objectStore('meta')
  const [keys, stored] = await Promise.all([recipes.getAllKeys(), meta.get(CATEGORIES_KEY)])
  const known = new Set<string>(keys)
  // Stage 1 records carry no timestamp: number them so the order of writing survives the move.
  const incoming = normalizeAll(legacy.recipes, normalizeRecipe)
  const base = Date.now() - incoming.length
  incoming.forEach((recipe, index) => {
    if (known.has(recipe.id)) return
    known.add(recipe.id)
    void recipes.add(recipe.created ? recipe : { ...recipe, created: base + index })
  })
  const items = stored && Array.isArray(stored.items) ? [...stored.items] : []
  const ids = new Set(items.map((item) => (isObject(item) ? item.id : undefined)))
  const added = normalizeAll(legacy.categories, normalizeCategory).filter((item) => {
    if (ids.has(item.id)) return false
    ids.add(item.id)
    return true
  })
  if (added.length > 0) void meta.put({ ...stored, items: [...items, ...added] }, CATEGORIES_KEY)
  await tx.done
}

function toLibrary(legacy: { recipes: unknown[]; categories: unknown[] } | null): Library {
  if (!legacy) return { recipes: [], categories: [] }
  return { recipes: normalizeAll(legacy.recipes, normalizeRecipe), categories: normalizeAll(legacy.categories, normalizeCategory) }
}

async function readDatabase(db: KitchenDB): Promise<Library> {
  const [recipes, stored] = await Promise.all([db.getAll('recipes'), db.get('meta', CATEGORIES_KEY)])
  return {
    // The store hands records back by id; the diary reads in the order of writing.
    recipes: normalizeAll(recipes, normalizeRecipe).sort((a, b) => a.created - b.created),
    categories: stored && Array.isArray(stored.items) ? normalizeAll(stored.items, normalizeCategory) : [],
  }
}

/** Adds legacy records missing from `base` in memory only (used when the migration failed). */
function overlay(base: Library, legacy: { recipes: unknown[]; categories: unknown[] }): Library {
  const recipeIds = new Set(base.recipes.map((item) => item.id))
  const categoryIds = new Set(base.categories.map((item) => item.id))
  return {
    recipes: [...base.recipes, ...normalizeAll(legacy.recipes, normalizeRecipe).filter((item) => !recipeIds.has(item.id))],
    categories: [
      ...base.categories,
      ...normalizeAll(legacy.categories, normalizeCategory).filter((item) => !categoryIds.has(item.id)),
    ],
  }
}

function requestPersistentStorage(): void {
  try {
    if (typeof navigator === 'undefined') return
    void Promise.resolve(navigator.storage?.persist?.()).catch(() => {})
  } catch {
    // Not granted or not supported: the diary still works.
  }
}

/** Loads the diary from storage, moving the stage 1 localStorage record into IndexedDB.
    Never rejects. Calling it again reloads everything from storage. */
export async function initLibrary(): Promise<void> {
  try {
    await whenSaved()
    if (mode.kind === 'idb') mode.db.close()
    mode = { kind: 'memory' }

    const legacyRaw = readLocal(LEGACY_KEY)
    const legacy = parseLegacy(legacyRaw)

    let db: KitchenDB
    try {
      db = await openDatabase()
    } catch (error) {
      console.error('Kitchen Diary: IndexedDB is unavailable, keeping the diary in localStorage', error)
      library = toLibrary(legacy)
      mode = { kind: 'local' }
      notify()
      return
    }

    let migrated = legacy === null
    if (legacy && legacyRaw !== null) {
      try {
        await migrate(db, legacy)
        migrated = true
        // Only once the records are safely in the database: keep a copy, then retire the old key.
        if (writeLocal(BACKUP_KEY, legacyRaw)) writeLocal(LEGACY_KEY, null)
      } catch (error) {
        console.error('Kitchen Diary: could not move the diary from localStorage', error)
      }
    }

    let stored: Library
    try {
      stored = await readDatabase(db)
    } catch (error) {
      // An unreadable database: keep working from localStorage. Whatever gets written to the
      // legacy key there is merged into the database (without overwriting) on a later start.
      console.error('Kitchen Diary: could not read the database, keeping the diary in localStorage', error)
      db.close()
      library = toLibrary(parseLegacy(legacyRaw))
      mode = { kind: 'local' }
      if (legacyRaw !== null) writeLocal(LEGACY_KEY, legacyRaw)
      notify()
      return
    }
    library = migrated || !legacy ? stored : overlay(stored, legacy)
    mode = { kind: 'idb', db }
    notify()
    requestPersistentStorage()
  } catch (error) {
    console.error('Kitchen Diary: could not load the diary', error)
    notify()
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Re-renders the caller whenever the diary changes. */
export function useLibrary(): Library {
  return useSyncExternalStore(subscribe, () => library)
}

/** Replaces the diary in memory without touching storage (tests, future import). */
export function setLibrary(recipes: readonly Recipe[], categories: readonly Category[]): void {
  commit({ recipes, categories }, null)
}

export const allRecipes = (): readonly Recipe[] => library.recipes
export const allCategories = (): readonly Category[] => library.categories

export function findRecipe(id: string): Recipe | undefined {
  return library.recipes.find((recipe) => recipe.id === id)
}

export function categoryName(id: string | null): string {
  return library.categories.find((item) => item.id === id)?.name ?? ''
}

const fold = (text: string) => text.trim().toLocaleLowerCase()

export function newId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

/** Adds the recipe or replaces the one with the same id. `category` is a name typed by the user:
    an existing category is reused (case does not matter), a new name creates one. */
export function saveRecipe(recipe: Omit<Recipe, 'categoryId' | 'created'>, category: string): Recipe {
  let categories = library.categories
  let categoryId: string | null = null
  if (fold(category)) {
    const existing = categories.find((item) => fold(item.name) === fold(category))
    if (existing) {
      categoryId = existing.id
    } else {
      categoryId = newId()
      categories = [...categories, { id: categoryId, name: category.trim() }]
    }
  }
  const previous = findRecipe(recipe.id)
  const saved: Recipe = { ...recipe, categoryId, created: previous?.created || Date.now() }
  const exists = previous !== undefined
  const recipes = exists
    ? library.recipes.map((item) => (item.id === saved.id ? saved : item))
    : [...library.recipes, saved]
  commit({ recipes, categories }, { put: saved, categories: categories !== library.categories })
  return saved
}

export function deleteRecipe(id: string): void {
  if (!library.recipes.some((recipe) => recipe.id === id)) return
  commit({ ...library, recipes: library.recipes.filter((recipe) => recipe.id !== id) }, { remove: id })
}

/** Marks a recipe as favourite or rates it; an unknown id is ignored. Ratings outside 1–5 become null. */
export function patchRecipe(id: string, patch: Partial<Pick<Recipe, 'favorite' | 'difficulty' | 'taste'>>): void {
  const current = findRecipe(id)
  if (!current) return
  const next = normalizeRecipe({ ...current, ...patch })
  if (!next) return
  commit({ ...library, recipes: library.recipes.map((item) => (item.id === id ? next : item)) }, { put: next })
}

/** Title or any ingredient contains the query; an empty query matches everything. */
export function filterRecipes(query: string, categoryId: string | null): Recipe[] {
  const needle = fold(query)
  return library.recipes.filter((recipe) => {
    if (categoryId && recipe.categoryId !== categoryId) return false
    if (!needle) return true
    return fold(recipe.title).includes(needle) || recipe.ingredients.some((item) => fold(item.name).includes(needle))
  })
}

/** Categories whose name starts with the query: offered as a quick filter under the search box. */
export function suggestCategories(query: string): Category[] {
  const needle = fold(query)
  if (needle.length < 2) return []
  return library.categories.filter((category) => fold(category.name).startsWith(needle))
}
