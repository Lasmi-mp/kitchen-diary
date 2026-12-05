import { strToU8, zipSync, type Zippable } from 'fflate'
import type { Category, Recipe } from '../model'
import { referencedImageIds } from '../recipe-images'
import {
  APP_NAME,
  BACKUP_LIMITS,
  CATEGORIES_FILE,
  FILE_EXTENSION,
  FORMAT_NAME,
  FORMAT_VERSION,
  ID_PATTERN,
  IMAGES_INDEX_FILE,
  KdiaryError,
  MANIFEST_FILE,
  SETTINGS_FILE,
  SHARED_LIMITS,
  imageEntryName,
  indexLimit,
  isImageMime,
  recipeEntryName,
  type ImageMime,
  type KdiaryKind,
  type KdiaryLimits,
} from './format'
import {
  SETTINGS_LIMITS,
  type BackupRecipeFile,
  type CategoriesFile,
  type ImageIndexEntry,
  type ImagesIndexFile,
  type ManifestFile,
  type SettingsFile,
  type SharedRecipeFile,
} from './schema'

// Writing `.kdiary` archives (architecture §8.1–8.3). Pure: data in, bytes out.

export interface ExportImage {
  id: string
  recipeId: string
  mime: string
  width: number
  height: number
  bytes: Uint8Array
}

export interface BackupInput {
  /** All recipes of the diary; purged tombstones are left out here, trash travels flagged. */
  recipes: readonly Recipe[]
  categories: readonly Category[]
  /** The values of the settings record. */
  settings: Record<string, unknown>
  images: readonly ExportImage[]
  /** ms */
  now: number
  appVersion: string
  /** Defaults to BACKUP_LIMITS: the writer refuses exactly what the reader would refuse or skip. */
  limits?: Partial<KdiaryLimits>
}

export interface RecipeExportInput {
  recipe: Recipe
  /** Names of the recipe's categories: ids mean nothing on someone else's device. */
  categoryNames: readonly string[]
  /** Only when the sharer typed one in. */
  authorName?: string
  images: readonly ExportImage[]
  now: number
  appVersion: string
  /** Defaults to SHARED_LIMITS. */
  limits?: Partial<KdiaryLimits>
}

// JSON compresses well; images are already compressed, so storing them saves time for nothing lost.
const JSON_LEVEL = 6
const IMAGE_LEVEL = 0
/** ZIP dates live in 1980–2099; a clock that says otherwise must not break the export. */
const ZIP_FIRST = Date.UTC(1980, 0, 2)
const ZIP_LAST = Date.UTC(2099, 11, 30)

const json = (value: unknown): Uint8Array => strToU8(JSON.stringify(value))

function base(recipe: Recipe) {
  return {
    id: recipe.id,
    schemaVersion: recipe.schemaVersion,
    title: recipe.title,
    tags: [...recipe.tags],
    ingredients: recipe.ingredients.map((item) => {
      const out: SharedRecipeFile['ingredients'][number] = { name: item.name, amount: item.amount, unit: item.unit }
      if (item.group !== undefined) out.group = item.group
      return out
    }),
    content: recipe.content,
    servings: recipe.servings,
    minutes: recipe.minutes,
    coverImageId: recipe.coverImageId,
    coverThumb: recipe.coverThumb,
    imageIds: [...recipe.imageIds],
    appearance: recipe.appearance ? { background: recipe.appearance.background } : null,
  }
}

/** The fixed field order of a backup recipe file (docs/kdiary-format.md). No dirty, purged or derived fields. */
export function backupRecipeFile(recipe: Recipe): BackupRecipeFile {
  const b = base(recipe)
  const source: BackupRecipeFile['source'] = { kind: recipe.source.kind }
  if (recipe.source.authorName !== undefined) source.authorName = recipe.source.authorName
  if (recipe.source.importedAt !== undefined) source.importedAt = recipe.source.importedAt
  return {
    id: b.id,
    schemaVersion: b.schemaVersion,
    title: b.title,
    categoryIds: [...recipe.categoryIds],
    tags: b.tags,
    ingredients: b.ingredients,
    content: b.content,
    servings: b.servings,
    minutes: b.minutes,
    difficulty: recipe.difficulty,
    taste: recipe.taste,
    favorite: recipe.favorite,
    coverImageId: b.coverImageId,
    coverThumb: b.coverThumb,
    imageIds: b.imageIds,
    appearance: b.appearance,
    source,
    created: recipe.created,
    updated: recipe.updated,
    deleted: recipe.deleted,
  }
}

/** A shared recipe: no favourite, ratings, dates, trash flag or source of the sharer (§8.3). */
export function sharedRecipeFile(recipe: Recipe, categoryNames: readonly string[], authorName?: string): SharedRecipeFile {
  const b = base(recipe)
  const out: SharedRecipeFile = {
    id: b.id,
    schemaVersion: b.schemaVersion,
    title: b.title,
    categoryNames: [...categoryNames],
    tags: b.tags,
    ingredients: b.ingredients,
    content: b.content,
    servings: b.servings,
    minutes: b.minutes,
    coverImageId: b.coverImageId,
    coverThumb: b.coverThumb,
    imageIds: b.imageIds,
    appearance: b.appearance,
  }
  const author = authorName?.trim()
  if (author) out.authorName = author
  return out
}

function imageEntry(image: ExportImage): ImageIndexEntry {
  if (!ID_PATTERN.test(image.id) || !ID_PATTERN.test(image.recipeId)) throw new Error(`kdiary: bad image id ${image.id}`)
  if (!isImageMime(image.mime)) throw new Error(`kdiary: unsupported image type ${image.mime}`)
  return { id: image.id, recipeId: image.recipeId, mime: image.mime as ImageMime, width: image.width, height: image.height }
}

interface ArchiveParts {
  kind: KdiaryKind
  recipes: { id: string; file: object }[]
  images: readonly ExportImage[]
  categories: CategoriesFile | null
  settings: SettingsFile | null
  now: number
  appVersion: string
  limits: KdiaryLimits
}

/**
 * The pictures to write: every picture any exported recipe refers to (list, cover or document),
 * wherever it is stored. A picture pasted from recipe A into recipe B is owned by A in the
 * library; if A is not exported, B (or `owner`, for a share) becomes its owner in the file.
 */
function pictures(recipes: readonly Recipe[], images: readonly ExportImage[], owner?: string): ExportImage[] {
  const exported = new Set(recipes.map((recipe) => recipe.id))
  const firstUser = new Map<string, string>()
  for (const recipe of recipes) {
    for (const id of referencedImageIds(recipe)) if (!firstUser.has(id)) firstUser.set(id, recipe.id)
  }
  const out: ExportImage[] = []
  const seen = new Set<string>()
  for (const image of images) {
    const user = firstUser.get(image.id)
    if (!user || seen.has(image.id)) continue
    seen.add(image.id)
    out.push({ ...image, recipeId: owner ?? (exported.has(image.recipeId) ? image.recipeId : user) })
  }
  return out
}

const NAME_OVERHEAD = 30 + 46 // local + central header, without the name (counted twice below)
/** Upper bound of deflate output: stored blocks add 5 bytes per block in the worst case. */
const deflatedBound = (size: number) => size + 5 * Math.ceil(size / 16_384) + 16

/** Refuses, before zipping, anything the reader of the same kind would refuse or skip. */
function checkLimits(
  limits: KdiaryLimits,
  json: readonly { name: string; data: Uint8Array; max: number }[],
  images: readonly { name: string; owner: string; size: number }[],
): void {
  const recipes = json.filter((file) => file.name.startsWith('recipes/')).length
  if (recipes > limits.maxRecipes) throw new KdiaryError('too-many-files', `${recipes} recipes`)
  if (images.length > limits.maxImages) throw new KdiaryError('too-many-files', `${images.length} images`)
  if (json.length + images.length > limits.maxEntries) throw new KdiaryError('too-many-files', 'too many entries')
  const perRecipe = new Map<string, number>()
  for (const image of images) {
    const count = (perRecipe.get(image.owner) ?? 0) + 1
    perRecipe.set(image.owner, count)
    if (count > limits.maxImagesPerRecipe) throw new KdiaryError('too-many-files', `too many images in recipe ${image.owner}`)
    if (image.size > limits.maxImageBytes) throw new KdiaryError('too-big', `${image.name} is too big`)
  }
  let jsonTotal = 0
  let archive = 22
  for (const file of json) {
    if (file.data.length > file.max) throw new KdiaryError('too-big', `${file.name} is too big`)
    jsonTotal += file.data.length
    archive += NAME_OVERHEAD + 2 * strToU8(file.name).length + deflatedBound(file.data.length)
  }
  if (jsonTotal > limits.maxJsonTotalBytes) throw new KdiaryError('too-big', 'too much text')
  let total = jsonTotal
  for (const image of images) {
    total += image.size
    archive += NAME_OVERHEAD + 2 * image.name.length + image.size
  }
  if (total > limits.maxTotalBytes) throw new KdiaryError('too-big', 'too much data')
  if (archive > limits.maxArchiveBytes) throw new KdiaryError('too-big', 'the archive would be too big')
}

function archive(parts: ArchiveParts): Uint8Array {
  // A shared file carries no moment of its own in the ZIP dates (only `exportedAt`, below).
  const mtime = new Date(parts.kind === 'recipe' ? ZIP_FIRST : Math.min(Math.max(parts.now, ZIP_FIRST), ZIP_LAST))
  const files: Zippable = {}
  const add = (name: string, data: Uint8Array, level: 0 | 6) => {
    files[name] = [data, { level, mtime }]
  }
  const images = parts.images.map(imageEntry)
  const manifest: ManifestFile = {
    format: FORMAT_NAME,
    version: FORMAT_VERSION,
    kind: parts.kind,
    exportedAt: new Date(parts.now).toISOString(),
    app: { name: APP_NAME, version: parts.appVersion },
    counts: { recipes: parts.recipes.length, images: images.length, categories: parts.categories?.items.length ?? 0 },
  }
  const { limits } = parts
  const index: ImagesIndexFile = { items: images }
  // The manifest goes first so a reader (or a person with an archiver) meets it before anything else.
  const jsonFiles: { name: string; data: Uint8Array; max: number }[] = [
    { name: MANIFEST_FILE, data: json(manifest), max: limits.maxJsonBytes },
  ]
  if (parts.categories) jsonFiles.push({ name: CATEGORIES_FILE, data: json(parts.categories), max: limits.maxJsonBytes })
  if (parts.settings) jsonFiles.push({ name: SETTINGS_FILE, data: json(parts.settings), max: limits.maxJsonBytes })
  jsonFiles.push({ name: IMAGES_INDEX_FILE, data: json(index), max: indexLimit(limits) })
  for (const recipe of parts.recipes) {
    if (!ID_PATTERN.test(recipe.id)) throw new Error(`kdiary: bad recipe id ${recipe.id}`)
    jsonFiles.push({ name: recipeEntryName(recipe.id), data: json(recipe.file), max: limits.maxJsonBytes })
  }
  const imageFiles = parts.images.map((image, i) => ({
    name: imageEntryName(image.id, images[i].mime),
    owner: image.recipeId,
    size: image.bytes.length,
    bytes: image.bytes,
  }))
  checkLimits(limits, jsonFiles, imageFiles)
  for (const file of jsonFiles) add(file.name, file.data, JSON_LEVEL)
  for (const file of imageFiles) add(file.name, file.bytes, IMAGE_LEVEL)
  const out = zipSync(files)
  if (out.length > limits.maxArchiveBytes) throw new KdiaryError('too-big', 'the archive is too big')
  return out
}

/** "Save everything to a file" (§8.2). Purged tombstones are not written: there is nothing left to restore. */
export function exportBackup(input: BackupInput): Uint8Array {
  const recipes = input.recipes.filter((recipe) => !recipe.purged)
  const seen = new Set<string>()
  const categories: Category[] = []
  for (const category of input.categories) {
    if (seen.has(category.id)) continue
    seen.add(category.id)
    const item: Category = { id: category.id, name: category.name, emoji: category.emoji }
    if (category.color) item.color = category.color
    categories.push(item)
  }
  const settings = { ...input.settings }
  const keys = Object.keys(settings)
  if (keys.length > SETTINGS_LIMITS.maxKeys || keys.some((key) => key.length > SETTINGS_LIMITS.maxKeyLength)) {
    throw new KdiaryError('too-big', 'settings.json has too many or too long keys')
  }
  return archive({
    kind: 'backup',
    recipes: recipes.map((recipe) => ({ id: recipe.id, file: backupRecipeFile(recipe) })),
    images: pictures(recipes, input.images),
    categories: { items: categories },
    settings: { values: settings },
    now: input.now,
    appVersion: input.appVersion,
    limits: { ...BACKUP_LIMITS, ...input.limits },
  })
}

/** One recipe to share as a file (§8.3, way 2). Only pictures the recipe refers to travel (not,
    say, one held only by an unsaved draft), all owned by the shared recipe. */
export function exportRecipe(input: RecipeExportInput): Uint8Array {
  const { recipe } = input
  return archive({
    kind: 'recipe',
    recipes: [{ id: recipe.id, file: sharedRecipeFile(recipe, input.categoryNames, input.authorName) }],
    images: pictures([recipe], input.images, recipe.id),
    categories: null,
    settings: null,
    now: input.now,
    appVersion: input.appVersion,
    limits: { ...SHARED_LIMITS, ...input.limits },
  })
}

// --- file names ------------------------------------------------------------------

const pad = (n: number) => String(n).padStart(2, '0')

/** `kitchen-diary-2026-12-05.kdiary`, by the local calendar day of `date`. */
export function backupFileName(date: Date): string {
  return `kitchen-diary-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}${FILE_EXTENSION}`
}

const APOSTROPHES = /[ʼ’‘`']/g
// Windows refuses these as file names even with an extension.
const RESERVED_NAMES = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i
const MAX_SLUG = 60

/** A file name for a shared recipe: letters (Cyrillic too) and digits joined by dashes, ≤ 60 characters. */
export function recipeFileName(title: string): string {
  let slug = title
    .normalize('NFC')
    .toLocaleLowerCase()
    .replace(APOSTROPHES, '')
    // Everything but letters, combining marks and digits (path separators, reserved characters,
    // control characters, emoji, dots) becomes a separator.
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
  // Cut by code points so a letter outside the BMP is never split in half.
  const chars = Array.from(slug)
  if (chars.length > MAX_SLUG) slug = chars.slice(0, MAX_SLUG).join('').replace(/-+$/, '')
  if (!slug) slug = 'recipe'
  if (RESERVED_NAMES.test(slug)) slug = `${slug}-recipe`
  return `${slug}${FILE_EXTENSION}`
}
