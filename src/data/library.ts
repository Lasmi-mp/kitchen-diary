import { useSyncExternalStore } from 'react'
import { EMPTY_DOC } from '../domain/doc'
import { readLocal, writeLocal } from '../storage'
import { CATEGORIES_KEY, UpgradeFailedError, openDatabase, type KitchenDB } from './db'
import { defaultCategories } from './default-categories'
import { ImageError, MAX_IMAGES_PER_RECIPE, processImage, type ImageCodec } from './image-process'
import { getImage, imagesSize as storedImagesSize, putImage } from './image-store'
import { setImageGetter } from './image-url'
import { SCHEMA_VERSION, TRASH_DAYS, type Category, type Draft, type Recipe, type StoredImage } from './model'
import { normalizeAll, normalizeCategoriesRecord, normalizeCategory, normalizeRecipe, type CategoriesRecord } from './normalize'
import { imageRefsIn, recipeImageIds, referencedImageIds } from './recipe-images'
import {
  DEVICE_PREFIX,
  DEVICE_SETTINGS,
  FIRST_RUN_KEY,
  SETTINGS_KEY,
  normalizeDeviceValues,
  normalizeSettingValue,
  normalizeSettingsRecord,
  type SettingsRecord,
} from './settings-values'

// The model lives in model.ts; re-exported so that screens import everything from one place.
export * from './model'
export { ingredientKey, ingredientKeys, normalizeCategory, normalizeRecipe, normalizeTags, MAX_TAGS, MAX_TAG_LENGTH } from './normalize'
export { imageIdsInDoc } from './recipe-images'
export type { Fridge } from './settings-values'

// The diary lives in IndexedDB (see db.ts). Stage 1 kept it in localStorage under LEGACY_KEY:
// initLibrary() moves that into the database once and keeps the raw text under BACKUP_KEY.
// Without IndexedDB the diary stays in localStorage under LEGACY_KEY (now in the v2 model).
const LEGACY_KEY = 'kd.library'
const BACKUP_KEY = 'kd.library.backup'
/** Drafts in localStorage mode: one key per recipe. */
const DRAFT_PREFIX = 'kd.draft.'
/** Settings in localStorage mode (the `settings` and `device` records of the database). */
const LOCAL_SETTINGS_KEY = 'kd.settings'
const LOCAL_DEVICE_KEY = 'kd.device'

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
let settingsRecord: SettingsRecord = { values: {}, updated: 0, dirty: false }
let deviceValues: Record<string, unknown> = {}
const memoryDrafts = new Map<string, Draft>()
const listeners = new Set<() => void>()
const localChangeListeners = new Set<() => void>()

/** After a durable write the app itself made (not after reloadLibrary()). */
function changed(): void {
  localChangeListeners.forEach((listener) => {
    try {
      listener()
    } catch (error) {
      console.error('Kitchen Diary: a change listener failed', error)
    }
  })
}

/** Calls `listener` after every durable write the app itself makes: recipes, pictures,
    categories, settings, drafts, imports. Not for reloadLibrary(). Returns the unsubscribe. */
export function onLocalChange(listener: () => void): () => void {
  localChangeListeners.add(listener)
  return () => localChangeListeners.delete(listener)
}

/** The open database, or null in the memory, localStorage and unavailable modes. */
export function getDatabase(): KitchenDB | null {
  return mode.kind === 'idb' ? mode.db : null
}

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
  /** How many recipe changes this is for the backup reminder (recipeChangesSinceBackup). */
  counts?: number
  /** Set by commit(): the device record to write in the same transaction. */
  device?: Record<string, unknown>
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
    if (change.device) writeLocal(LOCAL_DEVICE_KEY, JSON.stringify({ values: change.device }))
    changed()
    return null
  }
  const { db } = mode
  const put = change.put ?? []
  const purged = change.purged ?? []
  const cats: CategoriesRecord | null = change.categories ? { items: [...categories], ...categoriesMeta } : null
  const device = change.device ? { values: change.device } : null
  // A purged recipe's pictures go, except those another kept recipe still shows (a conflict copy
  // may share them) or another draft refers to.
  const keep = purged.length > 0 ? keptImageIds() : new Set<string>()
  return enqueue(async () => {
    try {
      const stores: ('recipes' | 'meta' | 'images' | 'drafts')[] = ['recipes']
      if (cats || device) stores.push('meta')
      if (purged.length > 0) stores.push('images', 'drafts')
      const tx = db.transaction(stores, 'readwrite')
      const done = tx.done
      // Requests issued before a later one fails (a DataCloneError is thrown synchronously) fail
      // with AbortError: handled here so they never surface as unhandled rejections.
      const ops: Promise<unknown>[] = []
      const issue = (request: Promise<unknown>) => {
        request.catch(() => {})
        ops.push(request)
      }
      const work = (async () => {
        put.forEach((recipe) => issue(tx.objectStore('recipes').put(recipe)))
        if (cats) issue(tx.objectStore('meta').put(cats, CATEGORIES_KEY))
        if (device) {
          for (const [key, value] of Object.entries(device.values)) issue(tx.objectStore('meta').put(value, DEVICE_PREFIX + key))
        }
        if (purged.length > 0) {
          const gone = new Set(purged)
          const drafts = await tx.objectStore('drafts').getAll()
          for (const draft of drafts) if (!gone.has(draft.recipeId)) imageRefsIn(draft.content, keep)
          for (const id of purged) {
            issue(tx.objectStore('drafts').delete(id))
            const images = tx.objectStore('images')
            const keys = await images.index('recipeId').getAllKeys(id)
            keys.filter((key) => !keep.has(key)).forEach((key) => issue(images.delete(key)))
          }
        }
        await Promise.all(ops)
      })().catch((error: unknown) => {
        // Nothing of a half-issued change may be committed.
        try {
          tx.abort()
        } catch {
          // Already finished or aborted.
        }
        throw error
      })
      done.catch(() => {})
      await Promise.all([work, done])
      changed()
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
  const deviceBefore = deviceValues
  if (change?.counts) {
    const count = typeof deviceValues.recipeChangesSinceBackup === 'number' ? deviceValues.recipeChangesSinceBackup : 0
    deviceValues = { ...deviceValues, recipeChangesSinceBackup: count + change.counts }
    change = { ...change, device: deviceValues }
  }
  const deviceAfter = deviceValues
  publish()
  if (!change) return null
  const written = new Set<Recipe>(change.put ?? [])
  const changedCategories = change.categories ? categories : null
  return persist(change, () => {
    if (deviceValues === deviceAfter) deviceValues = deviceBefore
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
  /** No categories record has ever been written. */
  noCategoriesRecord?: boolean
  settings?: SettingsRecord
  device?: Record<string, unknown>
  /** The database was created by this version and has not been set up yet (see db.ts). */
  firstRun?: boolean
}

const EMPTY_SETTINGS: SettingsRecord = { values: {}, updated: 0, dirty: false }

function readLocalJson(key: string): unknown {
  const raw = readLocal(key)
  if (raw === null) return undefined
  try {
    return JSON.parse(raw) as unknown
  } catch {
    return undefined
  }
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

async function readDeviceValues(db: KitchenDB): Promise<Record<string, unknown>> {
  const keys = [...DEVICE_SETTINGS]
  const found = await Promise.all(keys.map((key) => db.get('meta', DEVICE_PREFIX + key)))
  const raw: Record<string, unknown> = {}
  keys.forEach((key, index) => {
    if (found[index] !== undefined) raw[key] = found[index]
  })
  return normalizeDeviceValues(raw)
}

async function readDatabase(db: KitchenDB): Promise<Loaded> {
  const [recipes, rawCategories, rawSettings, rawDevice, firstRun] = await Promise.all([
    db.getAll('recipes'),
    db.get('meta', CATEGORIES_KEY),
    db.get('meta', SETTINGS_KEY),
    readDeviceValues(db),
    db.get('meta', FIRST_RUN_KEY),
  ])
  const stored = normalizeCategoriesRecord(rawCategories)
  return {
    // The store hands records back by id; the diary reads in the order of writing.
    records: normalizeAll(recipes, (raw) => normalizeRecipe(raw)).sort(byCreated),
    categories: stored ? stored.items : [],
    categoriesMeta: stored ? { updated: stored.updated, dirty: stored.dirty } : { updated: 0, dirty: false },
    noCategoriesRecord: rawCategories === undefined,
    settings: normalizeSettingsRecord(rawSettings),
    device: rawDevice,
    firstRun: firstRun === true,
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
  settingsRecord = loaded.settings ?? EMPTY_SETTINGS
  deviceValues = loaded.device ?? {}
}

/** The settings of the localStorage mode. */
function localSettings(): Pick<Loaded, 'settings' | 'device'> {
  return {
    settings: normalizeSettingsRecord(readLocalJson(LOCAL_SETTINGS_KEY)),
    device: (() => {
      const raw = readLocalJson(LOCAL_DEVICE_KEY)
      return isObject(raw) && isObject(raw.values) ? normalizeDeviceValues(raw.values) : {}
    })(),
  }
}

/** The starting categories, stored so that the person's own ones from the cloud always win. */
function startingCategories(): { items: Category[]; updated: number; dirty: boolean } {
  return { items: defaultCategories(), updated: 0, dirty: false }
}

/** First start of a brand-new database: the starting categories, once; the marker goes in the
    same transaction, so they are never created twice (nor after the person deleted them all). */
async function setUpFirstRun(db: KitchenDB, loaded: Loaded, withDefaults: boolean): Promise<Loaded> {
  const due = withDefaults && loaded.noCategoriesRecord === true && loaded.records.length === 0
  const tx = db.transaction('meta', 'readwrite')
  const record = due ? startingCategories() : null
  await Promise.all([
    record ? tx.store.put(record, CATEGORIES_KEY) : null,
    tx.store.delete(FIRST_RUN_KEY),
    tx.done,
  ])
  if (!record) return loaded
  return { ...loaded, categories: record.items, categoriesMeta: { updated: 0, dirty: false }, noCategoriesRecord: false }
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
  setImageGetter(null)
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
function onOpenFailed(error: unknown, legacy: LegacyRecord | null, withDefaults: boolean): void {
  console.error('Kitchen Diary: could not open the database', error)
  if (error instanceof UpgradeFailedError || readLocal(BACKUP_KEY) !== null) {
    becomeUnavailable('broken')
    return
  }
  load({ ...fromLegacy(legacy), ...localSettings() })
  mode = { kind: 'local' }
  status = 'ready'
  setImageGetter(null)
  if (!legacy && withDefaults && readLocal(LEGACY_KEY) === null) {
    // A first start without IndexedDB: the starting categories, written at once so that they
    // are never created again.
    const record = startingCategories()
    categories = record.items
    categoriesMeta = { updated: record.updated, dirty: record.dirty }
    writeLocal(LEGACY_KEY, legacyText())
  }
  // Stage 1 records are read in the v2 model; the record is rewritten in it on the next change.
  quietly(purgeExpiredInternal(Date.now()))
  publish()
}

async function onOpened(
  gen: number,
  db: KitchenDB,
  legacy: LegacyRecord | null,
  legacyRaw: string | null,
  withDefaults: boolean,
): Promise<void> {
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
    load({ ...fromLegacy(parseLegacy(legacyRaw)), ...localSettings() })
    mode = { kind: 'local' }
    status = 'ready'
    setImageGetter(null)
    writeLocal(LEGACY_KEY, legacyRaw)
    publish()
    return
  }
  if (stored.firstRun) {
    try {
      // A stage 1 diary moved in from localStorage is not a first start.
      stored = await setUpFirstRun(db, stored, withDefaults && legacy === null)
    } catch (error) {
      console.error('Kitchen Diary: could not set up the starting categories', error)
    }
  }
  if (gen !== generation) {
    db.close()
    return
  }
  load(migrated || !legacy ? stored : { ...overlay(stored, legacy), settings: stored.settings, device: stored.device })
  mode = { kind: 'idb', db }
  status = 'ready'
  setImageGetter(async (id) => (await getImage(db, id))?.blob ?? null)
  quietly(purgeExpiredInternal(Date.now()))
  publish()
  requestPersistentStorage()
}

export interface InitOptions {
  /** How long to wait for a database blocked by another tab before showing the notice. */
  blockedAfterMs?: number
  /** How to reload the page after another tab upgraded the database (tests replace it). */
  reload?: () => void
  /** Create the starting categories on the very first start (default true; tests turn it off). */
  defaultCategories?: boolean
}

/** Loads the diary from storage, moving the stage 1 localStorage record into IndexedDB and
    emptying the trash of recipes deleted more than TRASH_DAYS ago. Never rejects, and never waits
    longer than `blockedAfterMs` for a blocked database: it then resolves with status "blocked"
    and finishes loading by itself once the other tab lets go.
    Calling it again reloads everything from storage. */
export async function initLibrary(options: InitOptions = {}): Promise<void> {
  const gen = ++generation
  reloadPage = options.reload ?? (() => location.reload())
  const withDefaults = options.defaultCategories ?? true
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
        (db) => onOpened(gen, db, legacy, legacyRaw, withDefaults),
        (error: unknown) => {
          if (gen === generation) onOpenFailed(error, legacy, withDefaults)
        },
      )
      return
    }
    if ('error' in outcome) {
      onOpenFailed(outcome.error, legacy, withDefaults)
      return
    }
    await onOpened(gen, outcome.db, legacy, legacyRaw, withDefaults)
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
  const content = input.content ?? previous?.content ?? EMPTY_DOC
  const coverImageId = input.coverImageId !== undefined ? input.coverImageId : (previous?.coverImageId ?? null)
  const coverThumb = input.coverThumb !== undefined ? input.coverThumb : (previous?.coverThumb ?? null)
  const merged = {
    ...(previous ?? {}),
    ...input,
    content,
    // Derived, whatever the input says: the pictures in the text plus the cover.
    imageIds: recipeImageIds(content, coverImageId),
    coverImageId,
    coverThumb: coverImageId ? coverThumb : null,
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
  const written = store(recipe, { categories: categories !== before.categories, counts: 1 }, before)
  // Pictures dropped from the recipe go once the new version is safely stored (never before:
  // a failed write rolls back to the version that still shows them).
  const collect = () => quietly(collectUnusedImages(recipe.id).then(() => undefined))
  if (written) written.then(collect, () => {})
  else collect()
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
  if (next) quietly(store(next, { counts: 1 }))
}

/** Moves a recipe to the trash: nothing is erased for TRASH_DAYS days. */
export function deleteRecipe(id: string): void {
  const current = findRecipe(id)
  if (!current) return
  quietly(store({ ...current, deleted: true, updated: nextUpdated(current), dirty: true }, { counts: 1 }))
}

/** Takes a recipe out of the trash. */
export function restoreRecipe(id: string): void {
  const current = trash.find((item) => item.id === id)
  if (!current) return
  quietly(store({ ...current, deleted: false, updated: nextUpdated(current), dirty: true }, { counts: 1 }))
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
      const ok = writeLocal(DRAFT_PREFIX + recipeId, JSON.stringify(draft))
      if (ok) changed()
      return ok
    } catch (error) {
      console.error('Kitchen Diary: could not keep the draft', error)
      return false
    }
  }
  const { db } = mode
  return enqueue(() => db.put('drafts', draft)).then(
    () => {
      changed()
      return true
    },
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
    if (writeLocal(DRAFT_PREFIX + recipeId, null)) changed()
  } else if (mode.kind === 'idb') {
    const { db } = mode
    await enqueue(() => db.delete('drafts', recipeId)).then(changed, (error: unknown) => {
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

// ---------------------------------------------------------------------------------- categories

/** A category name as stored: single spaces, no spaces at the ends. */
const categoryText = (name: string) => name.replace(/\s+/g, ' ').trim()

/** Writes the categories record (and, when given, the recipes that changed with it). */
function commitCategories(next: readonly Category[], put: readonly Recipe[] = []): Promise<void> | null {
  const before = { categories, meta: categoriesMeta }
  categories = next
  categoriesMeta = { updated: Math.max(Date.now(), categoriesMeta.updated + 1), dirty: true }
  const changed = new Map(put.map((item) => [item.id, item]))
  const nextRecords = put.length > 0 ? records.map((item) => changed.get(item.id) ?? item) : records
  return commit(nextRecords, { put, categories: true, counts: put.length }, before)
}

/** Adds a category. A name that exists already (case does not matter) returns that category
    unchanged. Throws for an empty name. */
export function addCategory(input: { name: string; emoji?: string; color?: string }): Category {
  const name = categoryText(input.name)
  if (!name) throw new Error('Kitchen Diary: a category needs a name')
  const existing = categories.find((item) => fold(item.name) === fold(name))
  if (existing) return existing
  const category: Category = { id: newId(), name, emoji: input.emoji?.trim() ?? '' }
  if (input.color) category.color = input.color
  quietly(commitCategories([...categories, category]))
  return category
}

/** Renames a category or changes its emoji or colour. Returns the new version, or null for an
    unknown id, an empty name or a name another category already has. */
export function updateCategory(id: string, patch: { name?: string; emoji?: string; color?: string | null }): Category | null {
  const current = categories.find((item) => item.id === id)
  if (!current) return null
  const next: Category = { ...current }
  if (patch.name !== undefined) {
    const name = categoryText(patch.name)
    if (!name || categories.some((item) => item.id !== id && fold(item.name) === fold(name))) return null
    next.name = name
  }
  if (patch.emoji !== undefined) next.emoji = patch.emoji.trim()
  if (patch.color === null || patch.color === '') delete next.color
  else if (patch.color !== undefined) next.color = patch.color
  quietly(commitCategories(categories.map((item) => (item.id === id ? next : item))))
  return next
}

/** Puts the categories in this order. Unknown ids are ignored; categories left out keep their
    relative order after the listed ones. Returns false when nothing changed. */
export function reorderCategories(ids: readonly string[]): boolean {
  const byId = new Map(categories.map((item) => [item.id, item]))
  const listed = [...new Set(ids)].filter((id) => byId.has(id)).map((id) => byId.get(id)!)
  const listedIds = new Set(listed.map((item) => item.id))
  const next = [...listed, ...categories.filter((item) => !listedIds.has(item.id))]
  if (next.every((item, index) => item === categories[index])) return false
  quietly(commitCategories(next))
  return true
}

/** Moves one category to `toIndex` (clamped to the list). */
export function moveCategory(id: string, toIndex: number): boolean {
  const from = categories.findIndex((item) => item.id === id)
  if (from < 0) return false
  const ids = categories.map((item) => item.id)
  ids.splice(from, 1)
  ids.splice(Math.max(0, Math.min(ids.length, Math.trunc(toIndex))), 0, id)
  return reorderCategories(ids)
}

/** Deletes a category. Its recipes stay (in the trash too); they just lose this category, each
    as a change of its own (new `updated`, dirty). */
export function deleteCategory(id: string): boolean {
  if (!categories.some((item) => item.id === id)) return false
  const put = records
    .filter((item) => !item.purged && item.categoryIds.includes(id))
    .map((item) => ({
      ...item,
      categoryIds: item.categoryIds.filter((other) => other !== id),
      updated: nextUpdated(item),
      dirty: true,
    }))
  quietly(commitCategories(categories.filter((item) => item.id !== id), put))
  return true
}

// ------------------------------------------------------------------------------------ pictures

export type AddImageResult = { id: string } | { error: 'limit' | 'not-image' | 'too-large' | 'failed' }

/** Pictures that a kept (not purged) recipe still refers to, trash included. */
function keptImageIds(): Set<string> {
  const out = new Set<string>()
  for (const recipe of records) if (!recipe.purged) referencedImageIds(recipe).forEach((id) => out.add(id))
  return out
}

async function countImagesOf(db: KitchenDB, recipeId: string): Promise<number> {
  return (await db.getAllKeysFromIndex('images', 'recipeId', recipeId)).length
}

/** Prepares and stores a picture for a recipe (saved or not yet: the editor gives its id).
    At most MAX_IMAGES_PER_RECIPE per recipe, counting what is stored for that id. Only the
    database can keep pictures: other modes answer 'failed'. Never rejects. */
export async function addRecipeImage(recipeId: string, file: Blob, codec?: ImageCodec): Promise<AddImageResult> {
  if (mode.kind !== 'idb' || !recipeId) return { error: 'failed' }
  const { db } = mode
  try {
    if ((await enqueue(() => countImagesOf(db, recipeId))) >= MAX_IMAGES_PER_RECIPE) return { error: 'limit' }
    const image = await processImage(file, codec)
    return await enqueue(async () => {
      if (mode.kind !== 'idb' || mode.db !== db) return { error: 'failed' as const }
      // Counted again: another picture may have been added while this one was being prepared.
      if ((await countImagesOf(db, recipeId)) >= MAX_IMAGES_PER_RECIPE) return { error: 'limit' as const }
      const id = newId()
      await putImage(db, { id, recipeId, ...image })
      changed()
      return { id }
    })
  } catch (error) {
    if (error instanceof ImageError) {
      if (error.code === 'not-image') return { error: 'not-image' }
      if (error.code === 'too-large' || error.code === 'too-many-pixels') return { error: 'too-large' }
    }
    console.error('Kitchen Diary: could not keep the picture', error)
    return { error: 'failed' }
  }
}

/** Deletes the pictures stored for a recipe that nothing refers to any more: not the recipe (in
    the trash too), not any other kept recipe, not any saved draft, and not `keep` (the pictures of
    a form that is open right now). Returns how many went. Never rejects. */
export async function collectUnusedImages(recipeId: string, keep: Iterable<string> = []): Promise<number> {
  if (mode.kind !== 'idb') return 0
  const { db } = mode
  const kept = keptImageIds()
  for (const id of keep) kept.add(id)
  try {
    return await enqueue(async () => {
      const tx = db.transaction(['images', 'drafts'], 'readwrite')
      const done = tx.done
      const [drafts, keys] = await Promise.all([
        tx.objectStore('drafts').getAll(),
        tx.objectStore('images').index('recipeId').getAllKeys(recipeId),
      ])
      drafts.forEach((draft) => imageRefsIn(draft.content, kept))
      const unused = keys.filter((key) => !kept.has(key))
      await Promise.all([...unused.map((key) => tx.objectStore('images').delete(key)), done])
      if (unused.length > 0) changed()
      return unused.length
    })
  } catch (error) {
    console.error('Kitchen Diary: could not clean up pictures', error)
    return 0
  }
}

/** A stored picture, or null. */
export async function getRecipeImage(id: string): Promise<StoredImage | null> {
  if (mode.kind !== 'idb') return null
  const { db } = mode
  return enqueue(() => getImage(db, id)).catch(() => null)
}

/** Bytes of all pictures on this device (0 where pictures cannot be kept). */
export async function imagesSize(): Promise<number> {
  if (mode.kind !== 'idb') return 0
  const { db } = mode
  return enqueue(() => storedImagesSize(db)).catch(() => 0)
}

// ------------------------------------------------------------------------------------ settings

function notify(): void {
  listeners.forEach((listener) => listener())
}

/** A setting from the in-memory mirror (loaded at start), or `fallback` when there is none. */
export function readSetting<T>(key: string, fallback: T): T {
  const source = DEVICE_SETTINGS.has(key) ? deviceValues : settingsRecord.values
  return key in source ? (source[key] as T) : fallback
}

/** readSetting() that re-renders the caller when the setting changes. */
export function useSetting<T>(key: string, fallback: T): T {
  return useSyncExternalStore(subscribe, () => readSetting(key, fallback))
}

/** Changes several settings of one record at once; `undefined` removes a key. */
async function writeSettings(patch: Record<string, unknown>): Promise<boolean> {
  const keys = Object.keys(patch)
  if (keys.length === 0) return true
  const device = DEVICE_SETTINGS.has(keys[0])
  const clean: Record<string, unknown> = {}
  for (const key of keys) {
    if (DEVICE_SETTINGS.has(key) !== device) throw new Error('Kitchen Diary: device and synced settings are written apart')
    const value = patch[key] === undefined ? undefined : normalizeSettingValue(key, patch[key])
    if (patch[key] !== undefined && value === undefined) return false
    clean[key] = value
  }
  const apply = (values: Record<string, unknown>) => {
    const next = { ...values }
    for (const [key, value] of Object.entries(clean)) {
      if (value === undefined) delete next[key]
      else next[key] = value
    }
    return next
  }
  const beforeSettings = settingsRecord
  const beforeDevice = deviceValues
  if (device) deviceValues = apply(deviceValues)
  else settingsRecord = { values: apply(settingsRecord.values), updated: Math.max(Date.now(), settingsRecord.updated + 1), dirty: true }
  const afterSettings = settingsRecord
  const afterDevice = deviceValues
  notify()
  const revert = () => {
    if (device && deviceValues === afterDevice) deviceValues = beforeDevice
    if (!device && settingsRecord === afterSettings) settingsRecord = beforeSettings
    notify()
    return false
  }
  if (mode.kind === 'memory') return true
  if (mode.kind === 'unavailable') return revert()
  if (mode.kind === 'local') {
    const ok = device
      ? writeLocal(LOCAL_DEVICE_KEY, JSON.stringify({ values: afterDevice }))
      : writeLocal(LOCAL_SETTINGS_KEY, JSON.stringify(afterSettings))
    if (ok) changed()
    return ok || revert()
  }
  const { db } = mode
  return enqueue(async () => {
    if (!device) {
      await db.put('meta', afterSettings, SETTINGS_KEY)
      return
    }
    const tx = db.transaction('meta', 'readwrite')
    await Promise.all([
      ...keys.map((key) => (key in afterDevice ? tx.store.put(afterDevice[key], DEVICE_PREFIX + key) : tx.store.delete(DEVICE_PREFIX + key))),
      tx.done,
    ])
  }).then(
    () => {
      changed()
      return true
    },
    (error: unknown) => {
      console.error('Kitchen Diary: could not save a setting', error)
      return revert()
    },
  )
}

/** Stores a setting (`undefined` removes it). Resolves false when it could not be stored (the
    mirror is then put back) or when the value does not fit a known key. Never rejects. */
export function writeSetting(key: string, value: unknown): Promise<boolean> {
  return writeSettings({ [key]: value })
}

/** A backup file was saved: the reminder starts counting again. */
export function markBackupDone(now: number = Date.now()): Promise<boolean> {
  return writeSettings({ lastBackupAt: now, recipeChangesSinceBackup: 0 })
}

// ------------------------------------------------------------------------------ backup, import

export interface Snapshot {
  /** Live and trashed recipes; purged tombstones are not part of a backup. */
  recipes: Recipe[]
  categories: Category[]
  images: StoredImage[]
  /** The synced settings (device-only ones such as backup reminders are left out). */
  settings: Record<string, unknown>
}

/** Everything a backup file needs, as stored once all pending writes are done. */
export async function exportSnapshot(): Promise<Snapshot> {
  await whenSaved()
  let images: StoredImage[] = []
  if (mode.kind === 'idb') {
    const { db } = mode
    images = await enqueue(() => db.getAll('images'))
  }
  return {
    recipes: records.filter((item) => !item.purged).map((item) => ({ ...item })),
    categories: categories.map((item) => ({ ...item })),
    images,
    settings: { ...settingsRecord.values },
  }
}

export interface ImportInput {
  recipes: readonly unknown[]
  categories?: readonly unknown[]
  images?: readonly unknown[]
  /** Synced settings to set, already merged with the ones here by the caller. Device-only keys
      and values that do not read as their key's shape are ignored; nothing is removed. */
  settings?: Readonly<Record<string, unknown>>
}

export interface ImportOptions {
  /** merge: a recipe replaces the one with its id only when it is newer; other recipes stay.
      replace: every imported recipe is written, recipes that are not in the file go to the trash
      (nothing is erased), the categories become the file's. */
  mode: 'merge' | 'replace'
}

function normalizeImage(raw: unknown, now: number): StoredImage | null {
  if (!isObject(raw) || typeof raw.id !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(raw.id)) return null
  if (typeof raw.recipeId !== 'string' || !(raw.blob instanceof Blob)) return null
  const size = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0)
  return {
    id: raw.id,
    recipeId: raw.recipeId,
    blob: raw.blob,
    mime: typeof raw.mime === 'string' && raw.mime ? raw.mime : raw.blob.type,
    width: size(raw.width),
    height: size(raw.height),
    updated: typeof raw.updated === 'number' && Number.isFinite(raw.updated) ? raw.updated : now,
    dirty: true,
  }
}

/** Writes recipes, categories and pictures from a backup in ONE transaction: either all of it is
    stored or (on any failure) none of it, and the diary stays as it was. Imported recipes are
    written dirty. Rejects when nothing could be stored. */
export async function importRecords(input: ImportInput, options: ImportOptions): Promise<{ written: number }> {
  const now = Date.now()
  // Everything is prepared before the transaction opens: nothing but IndexedDB is awaited in it.
  const incoming = new Map<string, Recipe>()
  for (const raw of input.recipes) {
    const recipe = normalizeRecipe(raw, now)
    if (!recipe || recipe.purged) continue
    const known = incoming.get(recipe.id)
    if (!known || known.updated < recipe.updated) incoming.set(recipe.id, recipe)
  }
  const current = new Map(records.map((item) => [item.id, item]))
  const put: Recipe[] = []
  for (const recipe of incoming.values()) {
    const existing = current.get(recipe.id)
    if (options.mode === 'merge') {
      if (existing && existing.updated >= recipe.updated) continue
      put.push({ ...recipe, dirty: true })
    } else {
      put.push({ ...recipe, updated: existing ? Math.max(recipe.updated, existing.updated + 1) : recipe.updated, dirty: true })
    }
  }
  const written = put.length
  if (options.mode === 'replace') {
    for (const existing of records) {
      if (incoming.has(existing.id) || existing.deleted || existing.purged) continue
      put.push({ ...existing, deleted: true, updated: nextUpdated(existing, now), dirty: true })
    }
  }
  const importedCategories = normalizeAll(input.categories ?? [], normalizeCategory).filter(
    (item, index, list) => list.findIndex((other) => other.id === item.id) === index,
  )
  let nextCategories: Category[] | null = null
  if (options.mode === 'replace' && input.categories) {
    nextCategories = importedCategories
  } else {
    const ids = new Set(categories.map((item) => item.id))
    const added = importedCategories.filter((item) => !ids.has(item.id))
    if (added.length > 0) nextCategories = [...categories, ...added]
  }
  const nextMeta = nextCategories ? { updated: Math.max(now, categoriesMeta.updated + 1), dirty: true } : categoriesMeta
  const writtenIds = new Set(put.map((item) => item.id))
  const images = (input.images ?? [])
    .map((raw) => normalizeImage(raw, now))
    .filter((item): item is StoredImage => item !== null)
    // A picture of a recipe the merge skipped (the one here is as new or newer) is not written:
    // it would overwrite or orphan pictures of the recipe that stays.
    .filter((item) => options.mode !== 'merge' || !incoming.has(item.recipeId) || writtenIds.has(item.recipeId))

  // Settings come along in the same write, so a restore is stored whole or not at all.
  const settingsPatch: Record<string, unknown> = {}
  for (const [key, raw] of Object.entries(input.settings ?? {})) {
    if (DEVICE_SETTINGS.has(key)) continue
    const value = normalizeSettingValue(key, raw)
    if (value !== undefined) settingsPatch[key] = value
  }
  const nextSettings: SettingsRecord | null =
    Object.keys(settingsPatch).length > 0
      ? {
          values: { ...settingsRecord.values, ...settingsPatch },
          // A fresh `updated` and dirty: the sync sends the record as changed here.
          updated: Math.max(now, settingsRecord.updated + 1),
          dirty: true,
        }
      : null

  const replaced = new Map(put.map((item) => [item.id, item]))
  const nextRecords = [
    ...records.map((item) => replaced.get(item.id) ?? item),
    ...put.filter((item) => !current.has(item.id)),
  ].sort(byCreated)

  if (mode.kind === 'unavailable') throw new Error('Kitchen Diary: storage is unavailable')
  if (mode.kind === 'idb') {
    const { db } = mode
    const record: CategoriesRecord | null = nextCategories ? { items: nextCategories, ...nextMeta } : null
    await enqueue(async () => {
      const tx = db.transaction(['recipes', 'meta', 'images'], 'readwrite')
      const done = tx.done
      // A request can throw synchronously (DataCloneError) after others were issued: those then
      // fail with AbortError and must not surface as unhandled rejections.
      const ops: Promise<unknown>[] = []
      const issue = (request: Promise<unknown>) => {
        request.catch(() => {})
        ops.push(request)
      }
      try {
        put.forEach((recipe) => issue(tx.objectStore('recipes').put(recipe)))
        if (record) issue(tx.objectStore('meta').put(record, CATEGORIES_KEY))
        if (nextSettings) issue(tx.objectStore('meta').put(nextSettings, SETTINGS_KEY))
        images.forEach((image) => issue(tx.objectStore('images').put(image)))
        await Promise.all([...ops, done])
      } catch (error) {
        try {
          tx.abort()
        } catch {
          // Already aborted by the failed request.
        }
        await done.catch(() => {})
        console.error('Kitchen Diary: the import was not stored', error)
        throw error
      }
    })
  }
  const before = { records, categories, categoriesMeta, settingsRecord }
  const beforeLocalSettings = mode.kind === 'local' ? readLocal(LOCAL_SETTINGS_KEY) : null
  records = nextRecords
  if (nextCategories) {
    categories = nextCategories
    categoriesMeta = nextMeta
  }
  if (nextSettings) settingsRecord = nextSettings
  if (mode.kind === 'local') {
    const settingsOk = !nextSettings || writeLocal(LOCAL_SETTINGS_KEY, JSON.stringify(nextSettings))
    if (!settingsOk || !writeLocal(LEGACY_KEY, legacyText())) {
      // Two keys cannot be written atomically: put the settings key back by hand.
      if (nextSettings && settingsOk) writeLocal(LOCAL_SETTINGS_KEY, beforeLocalSettings)
      records = before.records
      categories = before.categories
      categoriesMeta = before.categoriesMeta
      settingsRecord = before.settingsRecord
      publish()
      throw new Error('Kitchen Diary: localStorage refused the import')
    }
  }
  publish()
  if (mode.kind !== 'memory') changed()
  return { written }
}

// ------------------------------------------------------------------------- sync: reading back

export interface ReloadWhat {
  /** Re-read only these recipes (a missing one is dropped from memory). */
  recipes?: readonly string[]
  categories?: boolean
  settings?: boolean
  /** Everything (the default when nothing is named). */
  all?: boolean
}

/** Re-reads from IndexedDB what someone else (the sync engine) wrote behind the library's back,
    and tells the screens. Waits for the library's own pending writes first. Not a local change:
    onLocalChange listeners are not called. A no-op outside the database mode. Never rejects. */
export async function reloadLibrary(what: ReloadWhat = {}): Promise<void> {
  if (mode.kind !== 'idb') return
  const { db } = mode
  const all = what.all === true || (what.recipes === undefined && !what.categories && !what.settings)
  try {
    await enqueue(async () => {
      if (all) {
        const loaded = await readDatabase(db)
        if (mode.kind !== 'idb' || mode.db !== db) return
        load(loaded)
        return
      }
      const [found, rawCategories, rawSettings, device] = await Promise.all([
        Promise.all((what.recipes ?? []).map((id) => db.get('recipes', id))),
        what.categories ? db.get('meta', CATEGORIES_KEY) : undefined,
        what.settings ? db.get('meta', SETTINGS_KEY) : undefined,
        what.settings ? readDeviceValues(db) : undefined,
      ])
      if (mode.kind !== 'idb' || mode.db !== db) return
      if (what.recipes && what.recipes.length > 0) {
        const fresh = new Map<string, Recipe | null>()
        what.recipes.forEach((id, index) => fresh.set(id, normalizeRecipe(found[index])))
        const next = records.flatMap((item) => {
          if (!fresh.has(item.id)) return [item]
          const replacement = fresh.get(item.id)
          fresh.delete(item.id)
          return replacement ? [replacement] : []
        })
        for (const recipe of fresh.values()) if (recipe) next.push(recipe)
        records = next.sort(byCreated)
      }
      if (what.categories) {
        const stored = normalizeCategoriesRecord(rawCategories)
        categories = stored ? stored.items : []
        categoriesMeta = stored ? { updated: stored.updated, dirty: stored.dirty } : { updated: 0, dirty: false }
      }
      if (what.settings) {
        settingsRecord = normalizeSettingsRecord(rawSettings)
        deviceValues = device ?? {}
      }
    })
  } catch (error) {
    console.error('Kitchen Diary: could not re-read the diary', error)
  }
  publish()
}

// ---------------------------------------------------------------- backup restore (stage 6 screens)

/** Every recipe record, purged tombstones included. Restoring a backup plans against these: a
    restored recipe must outrank its tombstone, or the merge would skip it and the next sync would
    delete it again. */
export function allRecipeRecords(): readonly Recipe[] {
  return records
}

/** Id and owner of every stored picture, read from the owner index so no picture is loaded. A
    restore plan needs them so an incoming picture can never overwrite one of another recipe. */
export async function imageOwners(): Promise<{ id: string; recipeId: string }[]> {
  if (mode.kind !== 'idb') return []
  const { db } = mode
  return enqueue(async () => {
    const owners: { id: string; recipeId: string }[] = []
    let cursor = await db.transaction('images').store.index('recipeId').openKeyCursor()
    while (cursor) {
      owners.push({ id: String(cursor.primaryKey), recipeId: String(cursor.key) })
      cursor = await cursor.continue()
    }
    return owners
  })
}
