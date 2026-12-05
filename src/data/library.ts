import { useSyncExternalStore } from 'react'
import { EMPTY_DOC } from '../domain/doc'
import { readLocal, writeLocal } from '../storage'
import { CATEGORIES_KEY, UpgradeFailedError, openDatabase, type KitchenDB } from './db'
import { SCHEMA_VERSION, TRASH_DAYS, type Category, type Draft, type Recipe } from './model'
import { normalizeAll, normalizeCategoriesRecord, normalizeCategory, normalizeRecipe, type CategoriesRecord } from './normalize'

// The model lives in model.ts; re-exported so that screens import everything from one place.
export * from './model'
export { ingredientKey, ingredientKeys, normalizeCategory, normalizeRecipe } from './normalize'

// The diary lives in IndexedDB (see db.ts). Stage 1 kept it in localStorage under LEGACY_KEY:
// initLibrary() moves that into the database once and keeps the raw text under BACKUP_KEY.
// Without IndexedDB the diary stays in localStorage under LEGACY_KEY (now in the v2 model).
const LEGACY_KEY = 'kd.library'
const BACKUP_KEY = 'kd.library.backup'
/** Drafts in localStorage mode: one key per recipe. */
const DRAFT_PREFIX = 'kd.draft.'

const DAY = 24 * 60 * 60 * 1000

export interface Library {
  /** Live recipes only (not in the trash), in the order of writing. */
  recipes: readonly Recipe[]
  categories: readonly Category[]
}

/** What the editor hands to saveRecipe(): the fields a person writes. Everything else
    (created, updated, flags, derived fields) is kept from the stored recipe or filled in. */
export type RecipeInput = Pick<Recipe, 'id' | 'title'> &
  Partial<
    Omit<Recipe, 'id' | 'title' | 'schemaVersion' | 'created' | 'updated' | 'deleted' | 'purged' | 'dirty' | 'plainText' | 'ingredientKeys'>
  >

/** `updated` for a change to an existing record: never older than the version it was based on,
    even on a device whose clock is behind. */
function nextUpdated(previous: Recipe | undefined, now: number = Date.now()): number {
  return previous ? Math.max(now, previous.updated + 1) : now
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
const isLive = (recipe: Recipe) => !recipe.deleted && !recipe.purged
const isTrashed = (recipe: Recipe) => recipe.deleted && !recipe.purged

interface LegacyRecord {
  recipes: unknown[]
  categories: unknown[]
  categoriesUpdated?: unknown
  categoriesDirty?: unknown
}

/** The localStorage record, or null when it is missing or damaged. */
function parseLegacy(raw: string | null): LegacyRecord | null {
  if (raw === null) return null
  try {
    const saved: unknown = JSON.parse(raw)
    if (isObject(saved) && Array.isArray(saved.recipes) && Array.isArray(saved.categories)) {
      return {
        recipes: saved.recipes,
        categories: saved.categories,
        categoriesUpdated: saved.categoriesUpdated,
        categoriesDirty: saved.categoriesDirty,
      }
    }
  } catch {
    // Damaged text stays where it is; nothing is read from it.
  }
  return null
}

// Where changes go: nowhere before initLibrary() (tests, setLibrary), the database after it,
// the legacy localStorage record when IndexedDB is unusable, or nowhere at all ("unavailable")
// while the database exists but cannot be used: then every write fails visibly instead of
// starting a second diary next to the real one.
type Mode = { kind: 'memory' } | { kind: 'idb'; db: KitchenDB } | { kind: 'local' } | { kind: 'unavailable' }

/** ready: the diary can be read and written. blocked: another tab holds an older version of the
    database open. broken: the database exists but could not be opened or read. closed: another
    tab upgraded the database, this tab has to reload before writing again. */
export type StorageStatus = 'ready' | 'blocked' | 'broken' | 'closed'

/** How long initLibrary() waits for a blocked database before showing the notice. */
export const BLOCKED_AFTER_MS = 4000

/** Every record, tombstones included, in the order of writing. */
let records: readonly Recipe[] = []
let categories: readonly Category[] = []
let categoriesMeta = { updated: 0, dirty: false }
let snapshot: Library = { recipes: [], categories: [] }
let trash: readonly Recipe[] = []
let status: StorageStatus = 'ready'
let mode: Mode = { kind: 'memory' }
let queue: Promise<void> = Promise.resolve()
let generation = 0
let reloadPage: () => void = () => location.reload()
const memoryDrafts = new Map<string, Draft>()
const listeners = new Set<() => void>()

function publish(): void {
  snapshot = { recipes: records.filter(isLive), categories }
  // Most recently deleted first.
  trash = records.filter(isTrashed).sort((a, b) => b.updated - a.updated)
  listeners.forEach((listener) => listener())
}

interface Change {
  put?: readonly Recipe[]
  categories?: boolean
  /** Ids whose images and draft are erased together with the recipe. */
  purged?: readonly string[]
}

/** Runs storage work strictly one after another. The returned promise rejects when the task does;
    the queue itself goes on. */
function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task)
  queue = run.then(
    () => {},
    () => {},
  )
  return run
}

function legacyText(): string {
  return JSON.stringify({
    recipes: records,
    categories,
    categoriesUpdated: categoriesMeta.updated,
    categoriesDirty: categoriesMeta.dirty,
  })
}

/** Writes a change. null: already safely written (or nothing to write to); otherwise a promise that
    rejects when the write failed. `onFail` runs before the rejection is seen by anyone. */
function persist(change: Change, onFail: () => void): Promise<void> | null {
  if (mode.kind === 'memory') {
    change.purged?.forEach((id) => memoryDrafts.delete(id))
    return null
  }
  if (mode.kind === 'unavailable') {
    onFail()
    return Promise.reject(new Error('Kitchen Diary: storage is unavailable'))
  }
  if (mode.kind === 'local') {
    if (!writeLocal(LEGACY_KEY, legacyText())) {
      console.error('Kitchen Diary: localStorage refused the change')
      onFail()
      return Promise.reject(new Error('Kitchen Diary: localStorage refused the change'))
    }
    change.purged?.forEach((id) => writeLocal(DRAFT_PREFIX + id, null))
    return null
  }
  const { db } = mode
  const put = change.put ?? []
  const purged = change.purged ?? []
  const cats: CategoriesRecord | null = change.categories ? { items: [...categories], ...categoriesMeta } : null
  return enqueue(async () => {
    try {
      const stores: ('recipes' | 'meta' | 'images' | 'drafts')[] = ['recipes']
      if (cats) stores.push('meta')
      if (purged.length > 0) stores.push('images', 'drafts')
      const tx = db.transaction(stores, 'readwrite')
      const done = tx.done
      const work = (async () => {
        const ops: Promise<unknown>[] = put.map((recipe) => tx.objectStore('recipes').put(recipe))
        if (cats) ops.push(tx.objectStore('meta').put(cats, CATEGORIES_KEY))
        for (const id of purged) {
          ops.push(tx.objectStore('drafts').delete(id))
          const images = tx.objectStore('images')
          const keys = await images.index('recipeId').getAllKeys(id)
          keys.forEach((key) => ops.push(images.delete(key)))
        }
        await Promise.all(ops)
      })()
      await Promise.all([work, done])
    } catch (error) {
      console.error('Kitchen Diary: could not save a change', error)
      onFail()
      throw error
    }
  })
}

/** Applies a change in memory at once and writes it. When the write fails, the change is rolled
    back in memory (unless something newer replaced it meanwhile), so the screen never shows what
    is not stored. `before` is the state of the categories before the change. */
function commit(
  next: readonly Recipe[],
  change: Change | null,
  before: { categories: readonly Category[]; meta: typeof categoriesMeta } = { categories, meta: categoriesMeta },
): Promise<void> | null {
  const previous = new Map(records.map((item) => [item.id, item]))
  records = next
  publish()
  if (!change) return null
  const written = new Set<Recipe>(change.put ?? [])
  const changedCategories = change.categories ? categories : null
  return persist(change, () => {
    records = records.flatMap((item) => {
      if (!written.has(item)) return [item]
      const old = previous.get(item.id)
      return old ? [old] : []
    })
    if (changedCategories && categories === changedCategories) {
      categories = before.categories
      categoriesMeta = before.meta
    }
    publish()
  })
}

/** For changes whose failure the caller does not wait for: already logged and rolled back. */
function quietly(written: Promise<void> | null): void {
  written?.catch(() => {})
}

/** Replaces one record (or appends it) and stores it. */
function store(recipe: Recipe, extra: Omit<Change, 'put'> = {}, before?: Parameters<typeof commit>[2]): Promise<void> | null {
  const exists = records.some((item) => item.id === recipe.id)
  const next = exists ? records.map((item) => (item.id === recipe.id ? recipe : item)) : [...records, recipe]
  return commit(next, { ...extra, put: [recipe] }, before)
}

/** Resolves once every change made so far has reached the database (or failed). */
export async function whenSaved(): Promise<void> {
  let current: Promise<void>
  do {
    current = queue
    await current
  } while (current !== queue)
}

const hasNumber = (value: unknown, key: string) => isObject(value) && typeof value[key] === 'number'

/** Adds legacy records whose ids are not in the database yet. For an id that is there already,
    the copy with the newer `updated` wins (stage 1 records have no `updated`: the database wins). */
async function migrateLegacy(db: KitchenDB, legacy: LegacyRecord): Promise<void> {
  const now = Date.now()
  const tx = db.transaction(['recipes', 'meta'], 'readwrite')
  const recipes = tx.objectStore('recipes')
  const meta = tx.objectStore('meta')
  const [existing, rawStored] = await Promise.all([recipes.getAll(), meta.get(CATEGORIES_KEY)])
  const known = new Map<string, Recipe | null>(
    existing.map((raw) => [isObject(raw) && typeof raw.id === 'string' ? raw.id : '', normalizeRecipe(raw, now)]),
  )
  // Stage 1 records carry no timestamp: number them so the order of writing survives the move.
  const base = now - legacy.recipes.length
  const ops: Promise<unknown>[] = []
  legacy.recipes.forEach((raw, index) => {
    const recipe = normalizeRecipe(raw, now)
    if (!recipe) return
    if (known.has(recipe.id)) {
      const stored = known.get(recipe.id)
      if (!hasNumber(raw, 'updated') || !stored || stored.updated >= recipe.updated) return
      known.set(recipe.id, recipe)
      ops.push(recipes.put(recipe))
      return
    }
    const created = recipe.created || base + index
    const added = { ...recipe, created, updated: recipe.created ? recipe.updated : created }
    known.set(recipe.id, added)
    ops.push(recipes.put(added))
  })
  const stored = normalizeCategoriesRecord(rawStored, now)
  const items = stored ? [...stored.items] : []
  const ids = new Set(items.map((item) => item.id))
  const addedCategories = normalizeAll(legacy.categories, normalizeCategory).filter((item) => {
    if (ids.has(item.id)) return false
    ids.add(item.id)
    return true
  })
  if (addedCategories.length > 0) {
    const record: CategoriesRecord = { items: [...items, ...addedCategories], updated: now, dirty: true }
    ops.push(meta.put(record, CATEGORIES_KEY))
  }
  await Promise.all([...ops, tx.done])
}

/** Keeps a copy of the legacy text without ever overwriting an older copy:
    kd.library.backup, then kd.library.backup.2, .3 … An identical copy is not written twice. */
function keepBackup(raw: string): boolean {
  for (let n = 1; n <= 50; n += 1) {
    const key = n === 1 ? BACKUP_KEY : `${BACKUP_KEY}.${n}`
    const existing = readLocal(key)
    if (existing === raw) return true
    if (existing === null) return writeLocal(key, raw)
  }
  return false
}

interface Loaded {
  records: Recipe[]
  categories: Category[]
  categoriesMeta: { updated: number; dirty: boolean }
}

const byCreated = (a: Recipe, b: Recipe) => a.created - b.created

function fromLegacy(legacy: LegacyRecord | null): Loaded {
  if (!legacy) return { records: [], categories: [], categoriesMeta: { updated: 0, dirty: false } }
  const now = Date.now()
  const updated = typeof legacy.categoriesUpdated === 'number' ? legacy.categoriesUpdated : now
  return {
    records: normalizeAll(legacy.recipes, (raw) => normalizeRecipe(raw, now)),
    categories: normalizeAll(legacy.categories, normalizeCategory),
    categoriesMeta: { updated, dirty: typeof legacy.categoriesUpdated === 'number' ? legacy.categoriesDirty === true : true },
  }
}

async function readDatabase(db: KitchenDB): Promise<Loaded> {
  const [recipes, rawCategories] = await Promise.all([db.getAll('recipes'), db.get('meta', CATEGORIES_KEY)])
  const stored = normalizeCategoriesRecord(rawCategories)
  return {
    // The store hands records back by id; the diary reads in the order of writing.
    records: normalizeAll(recipes, (raw) => normalizeRecipe(raw)).sort(byCreated),
    categories: stored ? stored.items : [],
    categoriesMeta: stored ? { updated: stored.updated, dirty: stored.dirty } : { updated: 0, dirty: false },
  }
}

/** Adds legacy records missing from `base` in memory only (used when the migration failed). */
function overlay(base: Loaded, legacy: LegacyRecord): Loaded {
  const extra = fromLegacy(legacy)
  const recipeIds = new Set(base.records.map((item) => item.id))
  const categoryIds = new Set(base.categories.map((item) => item.id))
  return {
    records: [...base.records, ...extra.records.filter((item) => !recipeIds.has(item.id))],
    categories: [...base.categories, ...extra.categories.filter((item) => !categoryIds.has(item.id))],
    categoriesMeta: base.categoriesMeta,
  }
}

function load(loaded: Loaded): void {
  records = loaded.records
  categories = loaded.categories
  categoriesMeta = loaded.categoriesMeta
}

function requestPersistentStorage(): void {
  try {
    if (typeof navigator === 'undefined') return
    void Promise.resolve(navigator.storage?.persist?.()).catch(() => {})
  } catch {
    // Not granted or not supported: the diary still works.
  }
}

/** The database exists but cannot be used now: show nothing as if it were the diary, write nowhere. */
function becomeUnavailable(next: Exclude<StorageStatus, 'ready'>): void {
  if (mode.kind === 'idb') mode.db.close()
  mode = { kind: 'unavailable' }
  load({ records: [], categories: [], categoriesMeta: { updated: 0, dirty: false } })
  status = next
  publish()
}

/** Another tab upgraded (or the browser closed) the database: this tab must reload before writing.
    A visible tab reloads at once; a hidden one when it is shown again. */
function onClosed(gen: number): void {
  if (gen !== generation) return
  mode = { kind: 'unavailable' }
  status = 'closed'
  publish()
  const reload = reloadPage
  if (typeof document === 'undefined' || document.visibilityState === 'visible') {
    reload()
    return
  }
  const onVisible = () => {
    if (document.visibilityState !== 'visible') return
    document.removeEventListener('visibilitychange', onVisible)
    if (gen === generation) reload()
  }
  document.addEventListener('visibilitychange', onVisible)
}

/** Opening failed. Without any sign of a diary in IndexedDB the diary lives in localStorage as in
    stage 1; when the database exists (an upgrade failed, or the diary was moved there before),
    falling back would show an empty or stale diary as if it were the real one. */
function onOpenFailed(error: unknown, legacy: LegacyRecord | null): void {
  console.error('Kitchen Diary: could not open the database', error)
  if (error instanceof UpgradeFailedError || readLocal(BACKUP_KEY) !== null) {
    becomeUnavailable('broken')
    return
  }
  load(fromLegacy(legacy))
  mode = { kind: 'local' }
  status = 'ready'
  // Stage 1 records are read in the v2 model; the record is rewritten in it on the next change.
  quietly(purgeExpiredInternal(Date.now()))
  publish()
}

async function onOpened(gen: number, db: KitchenDB, legacy: LegacyRecord | null, legacyRaw: string | null): Promise<void> {
  if (gen !== generation) {
    db.close()
    return
  }
  let migrated = legacy === null
  if (legacy && legacyRaw !== null) {
    try {
      await migrateLegacy(db, legacy)
      migrated = true
      // Only once the records are safely in the database: keep a copy, then retire the old key.
      if (keepBackup(legacyRaw)) writeLocal(LEGACY_KEY, null)
    } catch (error) {
      console.error('Kitchen Diary: could not move the diary from localStorage', error)
    }
  }

  let stored: Loaded
  try {
    stored = await readDatabase(db)
  } catch (error) {
    console.error('Kitchen Diary: could not read the database', error)
    if (legacyRaw === null) {
      becomeUnavailable('broken')
      db.close()
      return
    }
    // The legacy record is still the diary's own copy: keep working from it. Whatever gets
    // written there is merged into the database on a later start.
    db.close()
    load(fromLegacy(parseLegacy(legacyRaw)))
    mode = { kind: 'local' }
    status = 'ready'
    writeLocal(LEGACY_KEY, legacyRaw)
    publish()
    return
  }
  if (gen !== generation) {
    db.close()
    return
  }
  load(migrated || !legacy ? stored : overlay(stored, legacy))
  mode = { kind: 'idb', db }
  status = 'ready'
  quietly(purgeExpiredInternal(Date.now()))
  publish()
  requestPersistentStorage()
}

export interface InitOptions {
  /** How long to wait for a database blocked by another tab before showing the notice. */
  blockedAfterMs?: number
  /** How to reload the page after another tab upgraded the database (tests replace it). */
  reload?: () => void
}

/** Loads the diary from storage, moving the stage 1 localStorage record into IndexedDB and
    emptying the trash of recipes deleted more than TRASH_DAYS ago. Never rejects, and never waits
    longer than `blockedAfterMs` for a blocked database: it then resolves with status "blocked"
    and finishes loading by itself once the other tab lets go.
    Calling it again reloads everything from storage. */
export async function initLibrary(options: InitOptions = {}): Promise<void> {
  const gen = ++generation
  reloadPage = options.reload ?? (() => location.reload())
  try {
    await whenSaved()
    if (mode.kind === 'idb') mode.db.close()
    mode = { kind: 'memory' }

    const legacyRaw = readLocal(LEGACY_KEY)
    const legacy = parseLegacy(legacyRaw)

    const opening = openDatabase({ closed: () => onClosed(gen) })
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<'blocked'>((resolve) => {
      timer = setTimeout(() => resolve('blocked'), options.blockedAfterMs ?? BLOCKED_AFTER_MS)
    })
    const outcome = await Promise.race([
      opening.then(
        (db) => ({ db }),
        (error: unknown) => ({ error }),
      ),
      timeout,
    ])
    clearTimeout(timer)

    if (outcome === 'blocked') {
      becomeUnavailable('blocked')
      void opening.then(
        (db) => onOpened(gen, db, legacy, legacyRaw),
        (error: unknown) => {
          if (gen === generation) onOpenFailed(error, legacy)
        },
      )
      return
    }
    if ('error' in outcome) {
      onOpenFailed(outcome.error, legacy)
      return
    }
    await onOpened(gen, outcome.db, legacy, legacyRaw)
  } catch (error) {
    console.error('Kitchen Diary: could not load the diary', error)
    publish()
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Re-renders the caller whenever the diary changes. Recipes in the trash are not included. */
export function useLibrary(): Library {
  return useSyncExternalStore(subscribe, () => snapshot)
}

/** Recipes in the trash (deleted, not yet purged), most recently deleted first. */
export function useTrash(): readonly Recipe[] {
  return useSyncExternalStore(subscribe, () => trash)
}

export const getStorageStatus = (): StorageStatus => status

/** Whether the diary can be used; anything but "ready" needs the person to act (see StorageStatus). */
export function useStorageStatus(): StorageStatus {
  return useSyncExternalStore(subscribe, getStorageStatus)
}

/** Replaces the diary in memory without touching storage (tests, future import).
    Drafts kept in memory are forgotten too. */
export function setLibrary(recipes: readonly Recipe[], nextCategories: readonly Category[]): void {
  categories = nextCategories
  memoryDrafts.clear()
  commit(recipes, null)
}

export const allRecipes = (): readonly Recipe[] => snapshot.recipes
export const trashedRecipes = (): readonly Recipe[] => trash
export const allCategories = (): readonly Category[] => categories

/** A live recipe (not in the trash). */
export function findRecipe(id: string): Recipe | undefined {
  return snapshot.recipes.find((recipe) => recipe.id === id)
}

export function categoryName(id: string | null | undefined): string {
  return categories.find((item) => item.id === id)?.name ?? ''
}

const fold = (text: string) => text.trim().toLocaleLowerCase()

export function newId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

/** The id of the category with this name (case does not matter); a new name creates one.
    Returns null for an empty name. */
function categoryFor(name: string): string | null {
  if (!fold(name)) return null
  const existing = categories.find((item) => fold(item.name) === fold(name))
  if (existing) return existing.id
  const id = newId()
  categories = [...categories, { id, name: name.trim(), emoji: '' }]
  categoriesMeta = { updated: Date.now(), dirty: true }
  return id
}

export interface WriteResult {
  /** The recipe as it is now in memory. */
  recipe: Recipe
  /** null: already written; otherwise resolves once stored, rejects when storing failed
      (the change is then rolled back in memory). */
  written: Promise<void> | null
}

/** Adds the recipe or replaces the one with the same id; fields not given keep their stored values.
    `category`, when given, is a name typed by the user for the FIRST category of the recipe: an
    existing category is reused (case does not matter), a new name creates one, an empty name
    removes the first category. The recipe's other categories are kept. */
export function writeRecipe(input: RecipeInput, category?: string): WriteResult {
  const now = Date.now()
  const previous = records.find((item) => item.id === input.id && !item.purged)
  const before = { categories, meta: categoriesMeta }
  let categoryIds = input.categoryIds ?? previous?.categoryIds ?? []
  if (category !== undefined) {
    const first = categoryFor(category)
    const rest = categoryIds.slice(1).filter((id) => id !== first)
    categoryIds = first ? [first, ...rest] : rest
  }
  const merged = {
    ...(previous ?? {}),
    ...input,
    content: input.content ?? previous?.content ?? EMPTY_DOC,
    categoryIds,
    schemaVersion: SCHEMA_VERSION,
    created: previous?.created || now,
    updated: nextUpdated(previous, now),
    deleted: previous?.deleted ?? false,
    purged: false,
    dirty: true,
  }
  // normalizeRecipe recomputes plainText and ingredientKeys and fills in missing fields.
  const recipe = normalizeRecipe(merged, now) as Recipe
  const written = store(recipe, { categories: categories !== before.categories }, before)
  return { recipe, written }
}

/** writeRecipe() for callers that do not wait for the write (a failure is logged and rolled back). */
export function saveRecipe(input: RecipeInput, category?: string): Recipe {
  const { recipe, written } = writeRecipe(input, category)
  quietly(written)
  return recipe
}

/** Marks a recipe as favourite or rates it; an unknown id is ignored. Ratings outside 1–5 become null. */
export function patchRecipe(id: string, patch: Partial<Pick<Recipe, 'favorite' | 'difficulty' | 'taste'>>): void {
  const current = findRecipe(id)
  if (!current) return
  const next = normalizeRecipe({ ...current, ...patch, updated: nextUpdated(current), dirty: true })
  if (next) quietly(store(next))
}

/** Moves a recipe to the trash: nothing is erased for TRASH_DAYS days. */
export function deleteRecipe(id: string): void {
  const current = findRecipe(id)
  if (!current) return
  quietly(store({ ...current, deleted: true, updated: nextUpdated(current), dirty: true }))
}

/** Takes a recipe out of the trash. */
export function restoreRecipe(id: string): void {
  const current = trash.find((item) => item.id === id)
  if (!current) return
  quietly(store({ ...current, deleted: false, updated: nextUpdated(current), dirty: true }))
}

function tombstone(recipe: Recipe, now: number): Recipe {
  return {
    id: recipe.id,
    schemaVersion: SCHEMA_VERSION,
    title: recipe.title,
    categoryIds: [],
    tags: [],
    ingredients: [],
    ingredientKeys: [],
    content: EMPTY_DOC,
    plainText: '',
    servings: null,
    minutes: null,
    difficulty: null,
    taste: null,
    favorite: false,
    coverImageId: null,
    coverThumb: null,
    imageIds: [],
    appearance: null,
    source: { kind: 'own' },
    created: recipe.created,
    updated: nextUpdated(recipe, now),
    deleted: true,
    purged: true,
    dirty: true,
  }
}

function purge(ids: readonly string[], now: number): Promise<void> | null {
  if (ids.length === 0) return null
  const wanted = new Set(ids)
  const put: Recipe[] = []
  const next = records.map((item) => {
    if (!wanted.has(item.id) || item.purged) return item
    const stone = tombstone(item, now)
    put.push(stone)
    return stone
  })
  if (put.length === 0) return null
  return commit(next, { put, purged: put.map((item) => item.id) })
}

/** Deletes a recipe forever: only a tombstone {id, title, updated, deleted, purged} stays, so that
    another device does not bring it back. Its images and draft are erased. Only a recipe that is
    in the trash can be purged: nothing is erased without passing through the trash. */
export function purgeRecipe(id: string): void {
  if (!trash.some((item) => item.id === id)) return
  quietly(purge([id], Date.now()))
}

function expiredIds(now: number): string[] {
  const limit = now - TRASH_DAYS * DAY
  return records.filter((item) => isTrashed(item) && item.updated < limit).map((item) => item.id)
}

function purgeExpiredInternal(now: number): Promise<void> | null {
  return purge(expiredIds(now), now)
}

/** Purges recipes that have been in the trash for more than TRASH_DAYS. Returns how many. */
export function purgeExpired(now: number = Date.now()): number {
  const expired = expiredIds(now)
  quietly(purge(expired, now))
  return expired.length
}

/** Whole days until a recipe in the trash is purged (0 on the last day). */
export function trashDaysLeft(recipe: Recipe, now: number = Date.now()): number {
  return Math.max(0, Math.ceil((recipe.updated + TRASH_DAYS * DAY - now) / DAY))
}

function parseDraft(value: unknown, recipeId: string): Draft | undefined {
  if (!isObject(value) || value.recipeId !== recipeId || typeof value.savedAt !== 'number') return undefined
  return { recipeId, content: value.content, savedAt: value.savedAt }
}

/** Keeps the editor's unsaved state for a recipe (DRAFT_NEW for a recipe never saved).
    Resolves true once kept, false when it could not be kept. Never rejects. */
export async function saveDraft(recipeId: string, content: unknown): Promise<boolean> {
  const draft: Draft = { recipeId, content, savedAt: Date.now() }
  if (mode.kind === 'memory') {
    memoryDrafts.set(recipeId, draft)
    return true
  }
  if (mode.kind === 'unavailable') return false
  if (mode.kind === 'local') {
    try {
      return writeLocal(DRAFT_PREFIX + recipeId, JSON.stringify(draft))
    } catch (error) {
      console.error('Kitchen Diary: could not keep the draft', error)
      return false
    }
  }
  const { db } = mode
  return enqueue(() => db.put('drafts', draft)).then(
    () => true,
    (error: unknown) => {
      console.error('Kitchen Diary: could not keep the draft', error)
      return false
    },
  )
}

/** The draft kept for a recipe, if any. Never rejects. */
export async function readDraft(recipeId: string): Promise<Draft | undefined> {
  if (mode.kind === 'memory') return memoryDrafts.get(recipeId)
  if (mode.kind === 'unavailable') return undefined
  if (mode.kind === 'local') {
    const raw = readLocal(DRAFT_PREFIX + recipeId)
    if (raw === null) return undefined
    try {
      return parseDraft(JSON.parse(raw), recipeId)
    } catch {
      return undefined
    }
  }
  const { db } = mode
  return enqueue(() => db.get('drafts', recipeId)).then(
    (value) => parseDraft(value, recipeId),
    () => undefined,
  )
}

/** Forgets the draft of a recipe. Never rejects. */
export async function clearDraft(recipeId: string): Promise<void> {
  if (mode.kind === 'memory') {
    memoryDrafts.delete(recipeId)
  } else if (mode.kind === 'local') {
    writeLocal(DRAFT_PREFIX + recipeId, null)
  } else if (mode.kind === 'idb') {
    const { db } = mode
    await enqueue(() => db.delete('drafts', recipeId)).catch((error: unknown) => {
      console.error('Kitchen Diary: could not forget the draft', error)
    })
  }
}

/** Title or any ingredient contains the query; an empty query matches everything. Live recipes only. */
export function filterRecipes(query: string, categoryId: string | null): Recipe[] {
  const needle = fold(query)
  return snapshot.recipes.filter((recipe) => {
    if (categoryId && !recipe.categoryIds.includes(categoryId)) return false
    if (!needle) return true
    return fold(recipe.title).includes(needle) || recipe.ingredients.some((item) => fold(item.name).includes(needle))
  })
}

/** Categories whose name starts with the query: offered as a quick filter under the search box. */
export function suggestCategories(query: string): Category[] {
  const needle = fold(query)
  if (needle.length < 2) return []
  return categories.filter((category) => fold(category.name).startsWith(needle))
}
