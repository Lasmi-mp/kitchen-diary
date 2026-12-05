import { docFromPlainText, docToPlainText } from '../domain/doc'
import {
  SCHEMA_VERSION,
  UNITS,
  type Category,
  type Ingredient,
  type RecipeSource,
  type Recipe,
  type RichDoc,
  type Unit,
} from './model'

// Bringing anything read from storage up to the current model (architecture §4.2–4.3).
// Accepts the stage 1 shape (categoryId, method) and the v2 shape alike, and never throws:
// a record that cannot be understood becomes null and is left where it lies.

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

const rating = (value: unknown): number | null =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 5 ? value : null

const positive = (value: unknown): number | null => (isFiniteNumber(value) && value > 0 ? value : null)

const UNIT_SET = new Set<string>(UNITS)

/** Every apostrophe people type in "м'ясо": modifier letter, right/left quote, grave, ASCII. */
const APOSTROPHES = /[ʼ’‘`']/g

/** The key an ingredient is filtered by: lower case, single spaces, one kind of apostrophe. */
export function ingredientKey(name: string): string {
  return name.toLowerCase().replace(APOSTROPHES, "'").replace(/\s+/g, ' ').trim()
}

/** Unique non-empty keys of the ingredient names, in order of first appearance. */
export function ingredientKeys(ingredients: readonly Ingredient[]): string[] {
  const keys = new Set<string>()
  for (const item of ingredients) {
    const key = ingredientKey(item.name)
    if (key) keys.add(key)
  }
  return [...keys]
}

function strings(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return [...new Set(value.filter((item): item is string => typeof item === 'string' && item !== ''))]
}

export const MAX_TAG_LENGTH = 30
export const MAX_TAGS = 20

/** Free labels as stored: trimmed, inner spaces collapsed, at most MAX_TAG_LENGTH characters,
    unique without regard to case (the first spelling wins), at most MAX_TAGS. */
export function normalizeTags(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    const tag = [...item.replace(/\s+/g, ' ').trim()].slice(0, MAX_TAG_LENGTH).join('').trim()
    const folded = tag.toLocaleLowerCase()
    if (!tag || seen.has(folded)) continue
    seen.add(folded)
    out.push(tag)
    if (out.length === MAX_TAGS) break
  }
  return out
}

function ingredient(raw: unknown): Ingredient | null {
  if (!isObject(raw)) return null
  const name = typeof raw.name === 'string' ? raw.name : ''
  const amount = positive(raw.amount)
  // An unknown unit (never written by the app itself) falls back to pieces, or "to taste" without a number.
  const unit: Unit = typeof raw.unit === 'string' && UNIT_SET.has(raw.unit) ? (raw.unit as Unit) : amount === null ? 'taste' : 'pcs'
  const item: Ingredient = { name, amount, unit }
  if (typeof raw.group === 'string' && raw.group.trim()) item.group = raw.group
  return item
}

function ingredients(value: unknown): Ingredient[] {
  if (!Array.isArray(value)) return []
  return value.map(ingredient).filter((item): item is Ingredient => item !== null)
}

function isDoc(value: unknown): value is RichDoc {
  return isObject(value) && typeof value.type === 'string'
}

function source(value: unknown): RecipeSource {
  if (!isObject(value) || (value.kind !== 'own' && value.kind !== 'imported')) return { kind: 'own' }
  const out: RecipeSource = { kind: value.kind }
  if (typeof value.authorName === 'string') out.authorName = value.authorName
  if (isFiniteNumber(value.importedAt)) out.importedAt = value.importedAt
  return out
}

function categoryIds(raw: Record<string, unknown>): string[] {
  if (Array.isArray(raw.categoryIds)) return strings(raw.categoryIds)
  return typeof raw.categoryId === 'string' && raw.categoryId ? [raw.categoryId] : []
}

/** Brings a recipe read from storage (IndexedDB, the legacy localStorage record, a sample) up to
    the v2 model. Derived fields are always recomputed. Returns null for a record without an id. */
export function normalizeRecipe(raw: unknown, now: number = Date.now()): Recipe | null {
  try {
    if (!isObject(raw) || typeof raw.id !== 'string' || !raw.id) return null
    // Records written before v2 have never been anywhere but this device: they wait to be sent.
    const legacy = !(isFiniteNumber(raw.schemaVersion) && raw.schemaVersion >= 2)
    const list = ingredients(raw.ingredients)
    const content = isDoc(raw.content) ? raw.content : docFromPlainText(typeof raw.method === 'string' ? raw.method : '')
    const created = isFiniteNumber(raw.created) ? raw.created : 0
    const coverImageId = typeof raw.coverImageId === 'string' && raw.coverImageId ? raw.coverImageId : null
    const appearance =
      isObject(raw.appearance) && typeof raw.appearance.background === 'string'
        ? { background: raw.appearance.background }
        : null
    return {
      id: raw.id,
      schemaVersion: SCHEMA_VERSION,
      title: typeof raw.title === 'string' ? raw.title : '',
      categoryIds: categoryIds(raw),
      tags: normalizeTags(raw.tags),
      ingredients: list,
      ingredientKeys: ingredientKeys(list),
      content,
      plainText: docToPlainText(content),
      servings: positive(raw.servings),
      minutes: positive(raw.minutes),
      difficulty: rating(raw.difficulty),
      taste: rating(raw.taste),
      favorite: raw.favorite === true,
      coverImageId,
      coverThumb: typeof raw.coverThumb === 'string' && raw.coverThumb ? raw.coverThumb : null,
      imageIds: strings(raw.imageIds),
      appearance,
      source: source(raw.source),
      created,
      updated: isFiniteNumber(raw.updated) ? raw.updated : created || now,
      deleted: raw.deleted === true || raw.purged === true,
      purged: raw.purged === true,
      dirty: legacy || raw.dirty === true,
    }
  } catch {
    return null
  }
}

export function normalizeCategory(raw: unknown): Category | null {
  try {
    if (!isObject(raw) || typeof raw.id !== 'string' || !raw.id) return null
    const category: Category = {
      id: raw.id,
      name: typeof raw.name === 'string' ? raw.name : '',
      emoji: typeof raw.emoji === 'string' ? raw.emoji : '',
    }
    if (typeof raw.color === 'string' && raw.color) category.color = raw.color
    return category
  } catch {
    return null
  }
}

export const normalizeAll = <T>(items: readonly unknown[], normalize: (raw: unknown) => T | null): T[] =>
  items.map((item) => normalize(item)).filter((item): item is T => item !== null)

/** The `categories` record of `meta`: `{ items, updated, dirty }`; stage 1 wrote only `{ items }`. */
export interface CategoriesRecord {
  items: Category[]
  updated: number
  dirty: boolean
}

export function normalizeCategoriesRecord(raw: unknown, now: number = Date.now()): CategoriesRecord | null {
  if (!isObject(raw) || !Array.isArray(raw.items)) return null
  const legacy = !isFiniteNumber(raw.updated)
  return {
    items: normalizeAll(raw.items, normalizeCategory),
    updated: legacy ? now : (raw.updated as number),
    dirty: legacy || raw.dirty === true,
  }
}
