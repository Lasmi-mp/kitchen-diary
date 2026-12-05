import { SCHEMA_VERSION, type Recipe } from '../data/model'
import type { CategoriesRecord, SettingsRecord } from './local'
import type { RemoteBody, RemoteProps } from './storage'

// Converting records to and from cloud files. The cloud never stores `dirty`: it is a fact about
// one device, not about the recipe.

export function stableStringify(value: unknown): string {
  return JSON.stringify(sortKeys(value))
}

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys)
  if (v && typeof v === 'object' && !(v instanceof Uint8Array)) {
    const out: Record<string, unknown> = {}
    for (const k of Object.keys(v).sort()) {
      const val = (v as Record<string, unknown>)[k]
      if (val !== undefined) out[k] = sortKeys(val)
    }
    return out
  }
  return v
}

export function bodyText(body: RemoteBody): string {
  return typeof body === 'string' ? body : new TextDecoder().decode(body)
}

export function bodyBytes(body: RemoteBody): Uint8Array {
  return typeof body === 'string' ? new TextEncoder().encode(body) : body
}

/** A purged recipe: only id, title, updated and deleted mean anything (§5 "Видалення"). */
export function tombstone(id: string, title: string, updated: number): Recipe {
  return {
    id, schemaVersion: SCHEMA_VERSION, title, categoryIds: [], tags: [], ingredients: [], ingredientKeys: [],
    content: { type: 'doc', content: [] }, plainText: '', servings: null, minutes: null, difficulty: null,
    taste: null, favorite: false, coverImageId: null, coverThumb: null, imageIds: [], appearance: null,
    source: { kind: 'own' }, created: updated, updated, deleted: true, purged: true, dirty: false,
  }
}

/** How many ancestor versions a recipe file remembers. */
export const HISTORY_LIMIT = 20

export function recipeProps(r: Recipe, history: readonly number[]): RemoteProps {
  const p: RemoteProps = { kind: 'recipe', id: r.id, updated: r.updated, deleted: r.deleted, purged: r.purged }
  if (history.length) p.prev = history[0]
  return p
}

/**
 * The file body. `history` lists the versions this one descends from, newest first: it is how
 * a device later tells "the cloud moved on from my version" from "someone overwrote my version
 * without seeing it" (Drive has no conditional writes).
 */
export function encodeRecipe(r: Recipe, history: readonly number[]): string {
  const h = history.slice(0, HISTORY_LIMIT)
  if (r.purged) {
    // Content and photos of a purged recipe are gone on purpose; the file carries only the marker.
    return stableStringify({ id: r.id, title: r.title, updated: r.updated, deleted: true, purged: true, history: h })
  }
  const copy: Record<string, unknown> = { ...r, history: h }
  delete copy.dirty
  return stableStringify(copy)
}

export interface DecodedRecipe {
  recipe: Recipe
  history: number[]
}

/** The recipe from a cloud file (clean) with its history, or null when the file is not usable. */
export function decodeRecipe(body: RemoteBody, expectedId: string): DecodedRecipe | null {
  let o: Record<string, unknown>
  try {
    o = JSON.parse(bodyText(body)) as Record<string, unknown>
  } catch {
    return null
  }
  if (!o || typeof o !== 'object' || o.id !== expectedId || typeof o.updated !== 'number') return null
  const history = Array.isArray(o.history) ? o.history.filter((x): x is number => typeof x === 'number') : []
  if (o.purged === true) {
    return { recipe: tombstone(expectedId, typeof o.title === 'string' ? o.title : '', o.updated), history }
  }
  const rec: Record<string, unknown> = { ...o, deleted: o.deleted === true, purged: false, dirty: false }
  delete rec.history
  return { recipe: rec as unknown as Recipe, history }
}

/** Same recipe apart from version bookkeeping: used to skip needless conflict copies. */
export function sameRecipeContent(a: Recipe, b: Recipe): boolean {
  const strip = (r: Recipe) => ({ ...r, updated: 0, dirty: false })
  return stableStringify(strip(a)) === stableStringify(strip(b))
}

export function encodeSingle(r: CategoriesRecord | SettingsRecord): string {
  const copy: Record<string, unknown> = { ...r }
  delete copy.dirty
  return stableStringify(copy)
}

export function decodeCategories(body: RemoteBody): CategoriesRecord | null {
  try {
    const o = JSON.parse(bodyText(body)) as Partial<CategoriesRecord>
    if (!Array.isArray(o.items) || typeof o.updated !== 'number') return null
    return { items: o.items, updated: o.updated, dirty: false }
  } catch {
    return null
  }
}

export function decodeSettings(body: RemoteBody): SettingsRecord | null {
  try {
    const o = JSON.parse(bodyText(body)) as Partial<SettingsRecord>
    if (!o.values || typeof o.values !== 'object' || typeof o.updated !== 'number') return null
    return { values: o.values, updated: o.updated, dirty: false }
  } catch {
    return null
  }
}

export function sameSingle(a: CategoriesRecord | SettingsRecord, b: CategoriesRecord | SettingsRecord): boolean {
  return encodeSingle({ ...a, dirty: false }) === encodeSingle({ ...b, dirty: false })
}
