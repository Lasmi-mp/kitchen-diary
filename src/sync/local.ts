// What the sync engine needs from the device database. Deliberately small: a thin adapter over
// IndexedDB (written separately, see docs/sync-adapters.md) implements it, and tests use
// `memory-local.ts`.
//
// General contract for every method:
// - Values passed in and returned are copies: the engine may keep or mutate what it got and the
//   store must not change underneath, and vice versa.
// - `updated` is the record's version. Every change the person makes sets `dirty: true` and a
//   NEW, larger `updated` = max(Date.now(), previous updated + 1). The engine relies on that to
//   notice changes made while a sync was running.
// - Anything not known to be stored in the signed-in account's cloud must be `dirty: true`
//   (new records, records restored from a backup file, records written without sign-in).
//   A clean record that is missing in the cloud is treated as "the cloud lost it" (§19.4).
// - Recipes carry sync bookkeeping (`base`, `history`) that is owned by the engine and stored
//   beside the record. The app's own edits never change it.

import type { Category, Recipe } from '../data/model'

export interface RecipeHead {
  id: string
  updated: number
  deleted: boolean
  purged: boolean
  dirty: boolean
  /**
   * Engine bookkeeping: the `updated` of the version this device last exchanged with the cloud
   * (downloaded or uploaded); null = never. It tells "the cloud changed since I last saw it"
   * (a real conflict) from "the cloud still has what I based my edit on".
   */
  base: number | null
  /**
   * Engine bookkeeping: the ancestors of version `base`, newest first (at most a few dozen
   * numbers). Lets the engine tell a version that merely descends from what it has (a normal
   * update) from one written without seeing it (a lost race between two uploads).
   */
  history: readonly number[]
  /** All image ids the recipe refers to (including the cover); empty for a tombstone. */
  imageIds: readonly string[]
}

export interface ImageHead {
  id: string
  recipeId: string
  dirty: boolean
}

/** A photo as the engine sees it: bytes instead of a Blob so the engine stays storage-neutral. */
export interface LocalImage {
  id: string
  recipeId: string
  bytes: Uint8Array
  mime: string
  width: number
  height: number
  updated: number
  dirty: boolean
}

/** The single categories record (§4.3); the array order is the on-screen order. */
export interface CategoriesRecord {
  items: Category[]
  updated: number
  dirty: boolean
}

/** The single settings record: whatever the app keeps there, synced as a whole. */
export interface SettingsRecord {
  values: Record<string, unknown>
  updated: number
  dirty: boolean
}

export interface SyncState {
  /** Whose data is on this device; null = gathered without sign-in, goes to the first who signs in. */
  ownerId: string | null
  /** The storage's change cursor; null = next sync does a full listing. */
  cursor: string | null
  /** When the last complete sync finished, ms; null = never. */
  lastSyncedAt: number | null
}

export interface RecipeWrite {
  record: Recipe
  /**
   * Optimistic check: the write happens only if the stored recipe's `updated` equals this
   * value right now; `null` means "only if no recipe with this id exists".
   */
  ifUpdated: number | null
  /** New bookkeeping stored with the record (see RecipeHead). */
  base: number | null
  history: readonly number[]
}

export type CleanKind = 'recipe' | 'image' | 'categories' | 'settings'

export interface CleanMark {
  kind: CleanKind
  /** Record id; for categories/settings anything (ignored). */
  id: string
  /** The `updated` of the version that was uploaded. */
  updated: number
  /** recipe only: the ancestors written with that version (becomes the new `history`). */
  history?: readonly number[]
}

export interface LocalStore {
  /** Heads of ALL recipes, including those in the trash and purged tombstones. */
  listRecipeHeads(): Promise<RecipeHead[]>
  getRecipe(id: string): Promise<Recipe | null>
  /**
   * Writes all given recipes together with their bookkeeping in ONE transaction, or none:
   * returns false (and changes nothing) if any `ifUpdated` check fails. Writing a purged
   * tombstone must not by itself delete images (the engine calls `deleteImages`). Records are
   * stored as given, `dirty` included.
   */
  putRecipes(writes: RecipeWrite[]): Promise<boolean>

  listImageHeads(): Promise<ImageHead[]>
  getImage(id: string): Promise<LocalImage | null>
  /** Creates or replaces an image (images are immutable, so replacing only happens with equal bytes). */
  putImage(image: LocalImage): Promise<void>
  /** Deletes images; missing ids are ignored. */
  deleteImages(ids: string[]): Promise<void>

  /** null when the device has none yet. Default categories created on first start MUST have `updated: 0`
   *  and `dirty: false` so the person's real categories from the cloud always win over them. */
  getCategories(): Promise<CategoriesRecord | null>
  /** Same optimistic check as `putRecipes`. */
  putCategories(record: CategoriesRecord, ifUpdated: number | null): Promise<boolean>
  /** Same rule as categories: settings that the person never touched have `updated: 0`. */
  getSettings(): Promise<SettingsRecord | null>
  putSettings(record: SettingsRecord, ifUpdated: number | null): Promise<boolean>

  /**
   * "The cloud now holds version `updated` of this record, uploaded from here."
   * In one transaction, per mark: sets `dirty: false` if the record's current `updated` still
   * equals the given one (a record changed during the upload keeps `dirty: true`). For recipes
   * it ALSO sets `base = updated` and `history = mark.history` in both cases (the cloud has that
   * version now). Missing records are ignored.
   */
  markClean(marks: CleanMark[]): Promise<void>

  /** Number of unsaved editor drafts (they are the person's text too: account switch must warn). */
  countDrafts(): Promise<number>

  getSyncState(): Promise<SyncState>
  setSyncState(state: SyncState): Promise<void>

  /**
   * Account switch (§5): removes ALL recipes (with bookkeeping), images, drafts, categories,
   * settings and resets the sync state to `{ ownerId: null, cursor: null, lastSyncedAt: null }`,
   * in one transaction.
   */
  clearAll(): Promise<void>
}
