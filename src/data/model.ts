// The data model of the diary (architecture §4.2–4.3). Types and constants only: no storage,
// no React. Everything that is saved, exported or synchronised is described here.

export const SCHEMA_VERSION = 2

export const UNITS = [
  'g', 'kg', 'ml', 'l', 'tsp', 'tbsp', 'cup', 'pcs', 'clove', 'pinch', 'handful', 'taste',
] as const
export type Unit = (typeof UNITS)[number]

/** Units that say everything without a number ("to taste"). */
export const AMOUNTLESS_UNITS: readonly Unit[] = ['pinch', 'handful', 'taste']

export interface Category {
  id: string
  name: string
  /** One emoji shown next to the name; empty when the owner chose none. */
  emoji: string
  color?: string
}

export interface Ingredient {
  name: string
  /** null when the unit alone says it all ("to taste", "a handful") */
  amount: number | null
  unit: Unit
  /** "Dough", "Cream": ingredients with the same group are shown together. */
  group?: string
}

/** A node of the rich-text document (the editor's JSON, architecture §2.4). Never HTML. */
export interface DocNode {
  type: string
  attrs?: Record<string, unknown>
  content?: DocNode[]
  marks?: { type: string; attrs?: Record<string, unknown> }[]
  text?: string
}

/** The whole "how to cook" document: a node of type "doc". */
export type RichDoc = DocNode

export interface RecipeSource {
  kind: 'own' | 'imported'
  authorName?: string
  importedAt?: number
}

export interface Recipe {
  id: string
  schemaVersion: number
  title: string
  /** A recipe may sit in several categories; empty means "no category". */
  categoryIds: readonly string[]
  /** Free labels: "quick", "festive". Trimmed, unique without regard to case. */
  tags: readonly string[]
  ingredients: readonly Ingredient[]
  /** Normalised ingredient names for filters (derived from `ingredients`). */
  ingredientKeys: readonly string[]
  content: RichDoc
  /** `content` without formatting, for search (derived). */
  plainText: string
  servings: number | null
  minutes: number | null
  /** 1–5, or null when not rated yet */
  difficulty: number | null
  /** 1–5, or null when not rated yet */
  taste: number | null
  favorite: boolean
  coverImageId: string | null
  /** data URL of a ~400 px thumbnail of the cover, for lists */
  coverThumb: string | null
  imageIds: readonly string[]
  appearance: { background: string } | null
  source: RecipeSource
  /** When the recipe was first written down, ms. */
  created: number
  /** Last change, ms: "the last write wins" between devices. */
  updated: number
  /** true: in the trash (and a deletion signal for other devices). */
  deleted: boolean
  /** true once the trash period has passed: only id, title, updated and deleted mean anything. */
  purged: boolean
  /** Changed on this device and not yet sent to the cloud. */
  dirty: boolean
}

export interface StoredImage {
  id: string
  recipeId: string
  blob: Blob
  mime: string
  width: number
  height: number
  updated: number
  dirty: boolean
}

export interface Draft {
  /** The recipe id, or DRAFT_NEW for a recipe that was never saved. */
  recipeId: string
  /** Whatever the editor form needs to restore itself. */
  content: unknown
  savedAt: number
}

export const DRAFT_NEW = 'new'

/** How long a deleted recipe stays in the trash before it is purged. */
export const TRASH_DAYS = 30
