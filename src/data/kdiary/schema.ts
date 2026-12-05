import { z } from 'zod'
import type { Category, Ingredient, RecipeSource, RichDoc } from '../model'
import { FORMAT_NAME, ID_PATTERN, IMAGE_MIMES, type ImageMime, type KdiaryKind } from './format'

// The JSON files of a `.kdiary` archive: TypeScript shapes for the writer, zod schemas for the
// reader. Zod objects strip unknown keys, which is what lets a later compatible version add
// fields without breaking this reader.

// --- what the writer produces ---------------------------------------------------

export interface ManifestFile {
  format: typeof FORMAT_NAME
  version: number
  kind: KdiaryKind
  /** ISO 8601, UTC. */
  exportedAt: string
  app: { name: string; version: string }
  counts: { recipes: number; images: number; categories: number }
}

/** The part of a recipe both kinds share. */
interface RecipeFileBase {
  id: string
  schemaVersion: number
  title: string
  tags: string[]
  ingredients: Ingredient[]
  content: RichDoc
  servings: number | null
  minutes: number | null
  coverImageId: string | null
  coverThumb: string | null
  imageIds: string[]
  appearance: { background: string } | null
}

/** `recipes/{id}.json` in a backup: everything portable, personal fields included. */
export interface BackupRecipeFile extends RecipeFileBase {
  categoryIds: string[]
  difficulty: number | null
  taste: number | null
  favorite: boolean
  source: RecipeSource
  created: number
  updated: number
  deleted: boolean
}

/** `recipes/{id}.json` in a shared recipe: nothing personal (§8.3). */
export interface SharedRecipeFile extends RecipeFileBase {
  categoryNames: string[]
  authorName?: string
}

export interface ImageIndexEntry {
  id: string
  recipeId: string
  mime: ImageMime
  width: number
  height: number
}

export interface ImagesIndexFile {
  items: ImageIndexEntry[]
}

export interface CategoriesFile {
  items: Category[]
}

export interface SettingsFile {
  values: Record<string, unknown>
}

// --- what the reader accepts ------------------------------------------------------

const id = z.string().regex(ID_PATTERN)
const timestamp = z.number().min(0).max(8.64e15)

/** A preset key or a colour such as `#ffeedd`: never `url(...)` or anything CSS would fetch. */
const SAFE_TOKEN = /^[A-Za-z0-9#_-]{1,64}$/
/** Only base64 raster thumbnails; anything else is dropped (the cover image is still there). */
const THUMB_PATTERN = /^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/]+={0,2}$/

/** `format` and `version` are checked by hand first (see read.ts) so a newer file gets the right error. */
export const ManifestSchema = z.object({
  format: z.literal(FORMAT_NAME),
  version: z.int().min(1),
  kind: z.enum(['backup', 'recipe']),
  exportedAt: z.string().max(64).catch(''),
  app: z
    .object({ name: z.string().max(100).catch(''), version: z.string().max(50).catch('') })
    .catch({ name: '', version: '' }),
})

// Text limits of the reader. Generous next to the editor (title 120, ingredient 80, category 40
// characters) so nothing the app writes is ever cut; longer text from elsewhere is cut, not refused.
export const TEXT_LIMITS = {
  title: 200,
  ingredientName: 200,
  ingredientGroup: 100,
  unit: 40,
  categoryName: 100,
  authorName: 100,
  emoji: 16,
} as const

/** At most `max` characters (code points, so an emoji is never cut in half). */
export const cut = (text: string, max: number): string => (text.length <= max ? text : Array.from(text).slice(0, max).join(''))

const text = (max: number) => z.string().transform((value) => cut(value, max))

/** An array whose bad elements are dropped one by one instead of failing the whole recipe. */
function listOf<T extends z.ZodType>(item: T, max: number) {
  return z.array(z.unknown()).transform((items) => {
    const out: z.output<T>[] = []
    for (const raw of items) {
      if (out.length >= max) break
      const parsed = item.safeParse(raw)
      if (parsed.success) out.push(parsed.data)
    }
    return out
  })
}

const IngredientSchema = z.object({
  name: text(TEXT_LIMITS.ingredientName),
  amount: z.number().nullable().optional().catch(null),
  unit: z.string().max(TEXT_LIMITS.unit).optional().catch(undefined),
  group: text(TEXT_LIMITS.ingredientGroup).optional().catch(undefined),
})

const nullableNumber = z.number().nullable().optional().catch(null)

/** Only `id` and a string `title` are required; every other field that is wrong is dropped
    (or its bad elements are), so one odd value does not cost the whole recipe. */
export const RecipeFileSchema = z.object({
  id,
  schemaVersion: z.number().optional().catch(undefined),
  title: text(TEXT_LIMITS.title),
  categoryIds: listOf(id, 200).optional().catch(undefined),
  categoryNames: listOf(text(TEXT_LIMITS.categoryName), 200).optional().catch(undefined),
  authorName: text(TEXT_LIMITS.authorName).optional().catch(undefined),
  tags: listOf(z.string(), 200).optional().catch(undefined),
  ingredients: listOf(IngredientSchema, 1_000).optional().catch(undefined),
  // The document goes through sanitizeDoc, which is the real whitelist.
  content: z.unknown().optional(),
  servings: nullableNumber,
  minutes: nullableNumber,
  difficulty: nullableNumber,
  taste: nullableNumber,
  favorite: z.boolean().optional().catch(undefined),
  coverImageId: id.nullable().optional().catch(null),
  coverThumb: z.string().max(400_000).regex(THUMB_PATTERN).nullable().optional().catch(null),
  imageIds: listOf(id, 1_000).optional().catch(undefined),
  appearance: z
    .object({ background: z.string().regex(SAFE_TOKEN) })
    .nullable()
    .optional()
    .catch(null),
  source: z
    .object({
      // Any string: an unknown kind from a newer writer is read as "imported" (see read.ts).
      kind: z.string().max(40),
      authorName: text(TEXT_LIMITS.authorName).optional().catch(undefined),
      importedAt: timestamp.optional().catch(undefined),
    })
    .optional()
    .catch(undefined),
  created: timestamp.optional().catch(undefined),
  updated: timestamp.optional().catch(undefined),
  deleted: z.boolean().optional().catch(undefined),
})
export type RecipeFileData = z.infer<typeof RecipeFileSchema>

export const ImageIndexEntrySchema = z.object({
  id,
  recipeId: id,
  mime: z.enum(IMAGE_MIMES),
  width: z.int().min(1).max(100_000),
  height: z.int().min(1).max(100_000),
})

/** Entries are checked one by one by the reader, so one bad entry does not cost the others. */
export const ImagesIndexSchema = z.object({ items: z.array(z.unknown()).max(1_000_000) })

export const CategorySchema = z.object({
  id,
  name: text(TEXT_LIMITS.categoryName),
  emoji: text(TEXT_LIMITS.emoji).optional().catch(''),
  color: z.string().regex(SAFE_TOKEN).optional().catch(undefined),
})

export const CategoriesFileSchema = z.object({ items: z.array(z.unknown()).max(10_000) })

export const SETTINGS_LIMITS = { maxKeys: 500, maxKeyLength: 200 } as const

export const SettingsFileSchema = z.object({
  values: z
    .record(z.string().max(SETTINGS_LIMITS.maxKeyLength), z.unknown())
    .refine((values) => Object.keys(values).length <= SETTINGS_LIMITS.maxKeys),
})
