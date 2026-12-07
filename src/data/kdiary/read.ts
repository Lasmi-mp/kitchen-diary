import { strFromU8 } from 'fflate'
import { sanitizeDoc } from '../../domain/doc'
import { UNITS, type Category, type Recipe } from '../model'
import { normalizeCategory, normalizeRecipe } from '../normalize'
import { referencedImageIds } from '../recipe-images'
import {
  BACKUP_LIMITS,
  CATEGORIES_FILE,
  FORMAT_NAME,
  FORMAT_VERSION,
  IMAGE_ENTRY,
  IMAGES_INDEX_FILE,
  KdiaryError,
  LIMITS,
  MANIFEST_FILE,
  RECIPE_ENTRY,
  SETTINGS_FILE,
  imageEntryName,
  indexLimit,
  sniffImageMime,
  type ImageMime,
  type KdiaryKind,
  type KdiaryLimits,
} from './format'
import {
  CategoriesFileSchema,
  CategorySchema,
  ImageIndexEntrySchema,
  ImagesIndexSchema,
  ManifestSchema,
  RecipeFileSchema,
  SettingsFileSchema,
  TEXT_LIMITS,
  cut,
  type RecipeFileData,
} from './schema'
import { extractEntry, peekEntry, readDirectory, type ZipEntry } from './zip'

// Reading a `.kdiary` file from anywhere (architecture §8.4): this is a security boundary.
// Sizes, counts and the layout of the ZIP are checked from its central directory BEFORE
// anything is inflated; JSON files are inflated one at a time and dropped once parsed; image
// bytes are not inflated at all here, only their first bytes are checked, and the caller pulls
// them out one by one with `readBytes()`. Every JSON goes through a zod schema, every document
// through sanitizeDoc. Nothing here touches storage.

export interface ParsedImage {
  id: string
  /** The recipe that owns the picture (it may also be referenced from other recipes in the file). */
  recipeId: string
  mime: ImageMime
  /** As declared by the file: the app re-encodes the image and measures it again. */
  width: number
  height: number
  /** Declared size, bytes. */
  size: number
  /**
   * Inflates and returns the bytes now (a fresh copy each call), or null if the entry turns out
   * damaged or not what its mime says. Read and store one picture at a time: only then is
   * memory bounded by one picture rather than by all of them.
   */
  readBytes: () => Uint8Array | null
}

export interface SkippedItem {
  kind: 'recipe' | 'image' | 'category' | 'settings'
  /** The entry name inside the archive. */
  file: string
  id?: string
  reason: string
}

export interface ParsedFile {
  kind: KdiaryKind
  version: number
  exportedAt: string
  app: { name: string; version: string }
  /** Normalised, content sanitised, image references limited to images that are in the file. */
  recipes: Recipe[]
  /** Backup only; empty for a shared recipe. */
  categories: Category[]
  /** Backup only: the values of the settings record, or null when the file has none. */
  settings: Record<string, unknown> | null
  /** Pictures referenced by at least one of `recipes`, checked by their first bytes. */
  images: ParsedImage[]
  /** Shared recipe only: what travels instead of category ids, plus the author's own signature. */
  shared: { categoryNames: string[]; authorName: string | null } | null
  /** What was in the file but could not be used, so the UI can say "3 recipes were damaged". */
  skipped: SkippedItem[]
}

// --- small helpers -----------------------------------------------------------------

const ZIP_LOCAL = [0x50, 0x4b, 0x03, 0x04]
const ZIP_EMPTY = [0x50, 0x4b, 0x05, 0x06]

const looksLikeZip = (bytes: Uint8Array): boolean =>
  [ZIP_LOCAL, ZIP_EMPTY].some((magic) => bytes.length >= 4 && magic.every((byte, i) => bytes[i] === byte))

/** JSON.parse without the keys that could reach a prototype if some later code merged the object. */
function parseJson(bytes: Uint8Array): unknown {
  return JSON.parse(strFromU8(bytes), (key, value) =>
    key === '__proto__' || key === 'constructor' || key === 'prototype' ? undefined : value,
  )
}

const reasonOf = (error: { issues: readonly { path: readonly PropertyKey[]; message: string }[] }): string => {
  const issue = error.issues[0]
  if (!issue) return 'invalid'
  return issue.path.length > 0 ? `${issue.path.map(String).join('.')}: ${issue.message}` : issue.message
}

/** A name that tries to step out of the archive or is written for another file system. */
function isUnsafeName(name: string): boolean {
  return (
    name.split('/').some((segment) => segment === '..') ||
    name.startsWith('/') ||
    /^[A-Za-z]:/.test(name) ||
    /[\u0000-\u001F\u007F]/.test(name)
  )
}

interface Named {
  name: string
  entry: ZipEntry
}

/**
 * Entry names as the format means them. Archivers differ: Windows' Compress-Archive writes `\`,
 * a re-zip of an unpacked folder puts everything under one top-level folder, macOS adds
 * `__MACOSX/` and directory entries. All of that is undone here; anything that tries to leave
 * the archive is refused.
 */
function normaliseNames(entries: readonly ZipEntry[]): Named[] {
  let named: Named[] = []
  for (const entry of entries) {
    const name = entry.name.replace(/\\/g, '/')
    if (isUnsafeName(name)) throw new KdiaryError('corrupt', `unsafe entry name ${JSON.stringify(entry.name)}`)
    if (name.endsWith('/') || name === '__MACOSX' || name.startsWith('__MACOSX/')) continue
    named.push({ name, entry })
  }
  if (!named.some((item) => item.name === MANIFEST_FILE) && named.length > 0) {
    const top = named[0].name.split('/')[0]
    const prefix = `${top}/`
    if (named.every((item) => item.name.startsWith(prefix)) && named.some((item) => item.name === prefix + MANIFEST_FILE)) {
      named = named.map((item) => ({ ...item, name: item.name.slice(prefix.length) }))
    }
  }
  const seen = new Set<string>()
  for (const item of named) {
    // Two entries with one name: whichever an archiver shows, the other is hidden. Refuse.
    if (seen.has(item.name)) throw new KdiaryError('corrupt', `duplicate entry ${item.name}`)
    seen.add(item.name)
  }
  return named
}

const UNIT_SET = new Set<string>(UNITS)

/** An ingredient in a unit this version does not know keeps its meaning: the amount and unit
    move into the name ("Flour (8 oz)") instead of being re-labelled as pieces. */
function ingredientIn(item: NonNullable<RecipeFileData['ingredients']>[number]) {
  const unit = item.unit?.trim()
  if (unit === undefined || unit === '' || UNIT_SET.has(unit)) return item
  const amount = typeof item.amount === 'number' && item.amount > 0 ? `${item.amount} ` : ''
  const name = cut(`${item.name} (${amount}${unit})`, TEXT_LIMITS.ingredientName + TEXT_LIMITS.unit + 20)
  return { ...item, name, amount: null, unit: 'pcs' }
}

type SharedExtras = { categoryNames: string[]; authorName: string | null }

/**
 * One recipe JSON, already parsed: schema, sanitised document, normalised record. For a shared
 * recipe nothing personal of the sharer's is taken. `expectedId` is the id the entry name says.
 * Never throws; a recipe that cannot be used comes back as a reason.
 */
function recipeFromJson(
  raw: unknown,
  shared: boolean,
  expectedId?: string,
): { recipe: Recipe; shared: SharedExtras } | { reason: string } {
  const parsed = RecipeFileSchema.safeParse(raw)
  if (!parsed.success) return { reason: reasonOf(parsed.error) }
  const data = parsed.data
  if (expectedId !== undefined && data.id !== expectedId) return { reason: 'file name does not match id' }
  // The document is sanitised BEFORE normalising so plainText is computed from the clean one.
  const input: Record<string, unknown> = {
    ...data,
    ingredients: data.ingredients?.map(ingredientIn),
    content: sanitizeDoc(data.content),
    dirty: false,
    purged: false,
  }
  if (data.source) {
    // A kind this version does not know (a newer writer) must not make a foreign recipe "own".
    const kind = data.source.kind === 'own' || data.source.kind === 'imported' ? data.source.kind : 'imported'
    input.source = { ...data.source, kind }
  }
  if (shared) {
    // Whatever a shared file says, nothing personal of the sharer's is taken from it.
    for (const key of ['categoryIds', 'favorite', 'difficulty', 'taste', 'source', 'deleted', 'created', 'updated']) delete input[key]
  }
  const recipe = normalizeRecipe(input)
  if (!recipe) return { reason: 'invalid' }
  return {
    recipe,
    shared: {
      categoryNames: [...new Set((data.categoryNames ?? []).map((n) => n.trim()).filter(Boolean))],
      authorName: data.authorName?.trim() || null,
    },
  }
}

/**
 * A shared recipe that came as raw JSON text rather than inside a file (a recipe link,
 * link.ts): the same parsing, schema, sanitising and privacy rules as `recipes/{id}.json` of a
 * shared `.kdiary`. Throws KdiaryError('corrupt') for anything unusable.
 */
export function readSharedRecipeJson(bytes: Uint8Array): { recipe: Recipe; shared: SharedExtras } {
  let raw: unknown
  try {
    raw = parseJson(bytes)
  } catch {
    throw new KdiaryError('corrupt', 'not JSON')
  }
  const read = recipeFromJson(raw, true)
  if ('reason' in read) throw new KdiaryError('corrupt', `the recipe is unreadable: ${read.reason}`)
  return read
}

// --- the reader ------------------------------------------------------------------

/**
 * Parses and validates a `.kdiary` file. Throws KdiaryError for a file that cannot be opened
 * at all; damage limited to single recipes or images is reported in `skipped` instead.
 * Limits default by kind (BACKUP_LIMITS, SHARED_LIMITS); `limits` overrides them for both.
 */
export function readKdiary(bytes: Uint8Array, limits: Partial<KdiaryLimits> = {}): ParsedFile {
  // Before the manifest says what this is, only the widest limits apply.
  const outer: KdiaryLimits = { ...BACKUP_LIMITS, ...limits }
  if (bytes.length > outer.maxArchiveBytes) throw new KdiaryError('too-big', 'archive is larger than allowed')
  if (!looksLikeZip(bytes)) throw new KdiaryError('not-zip')

  // The central directory first: nothing is inflated until sizes, layout and names are known.
  const entries = readDirectory(bytes, outer.maxEntries)
  const named = normaliseNames(entries)
  const manifestEntry = named.find((item) => item.name === MANIFEST_FILE)?.entry
  if (!manifestEntry) throw new KdiaryError('not-kdiary', 'no manifest.json')
  if (manifestEntry.originalSize > outer.maxJsonBytes) throw new KdiaryError('too-big', 'manifest.json is too big')
  const manifestBytes = extractEntry(bytes, manifestEntry)
  if (!manifestBytes) throw new KdiaryError('corrupt', 'manifest.json is damaged')
  const manifest = readManifest(manifestBytes)
  const shared = manifest.kind === 'recipe'

  // Now the limits of this kind.
  const limit: KdiaryLimits = { ...LIMITS[manifest.kind], ...limits }
  if (bytes.length > limit.maxArchiveBytes) throw new KdiaryError('too-big', 'archive is larger than allowed')
  if (entries.length > limit.maxEntries) throw new KdiaryError('too-many-files', 'too many entries')

  const recipeEntries: { name: string; id: string; entry: ZipEntry }[] = []
  const imageEntries = new Map<string, ZipEntry>()
  const jsonEntries = new Map<string, ZipEntry>()
  for (const { name, entry } of named) {
    const recipe = RECIPE_ENTRY.exec(name)
    if (recipe) recipeEntries.push({ name, id: recipe[1], entry })
    else if (IMAGE_ENTRY.test(name)) imageEntries.set(name, entry)
    else if (name === IMAGES_INDEX_FILE || name === CATEGORIES_FILE || name === SETTINGS_FILE) jsonEntries.set(name, entry)
  }
  if (recipeEntries.length > limit.maxRecipes) throw new KdiaryError('too-many-files', 'too many recipes')
  if (imageEntries.size > limit.maxImages) throw new KdiaryError('too-many-files', 'too many images')
  // Structural files are needed whole; a recipe or an image that is too big is only skipped.
  for (const [name, entry] of jsonEntries) {
    const max = name === IMAGES_INDEX_FILE ? indexLimit(limit) : limit.maxJsonBytes
    if (entry.originalSize > max) throw new KdiaryError('too-big', `${name} is too big`)
  }
  let jsonTotal = manifestEntry.originalSize
  for (const entry of jsonEntries.values()) jsonTotal += entry.originalSize
  for (const { entry } of recipeEntries) if (entry.originalSize <= limit.maxJsonBytes) jsonTotal += entry.originalSize
  if (jsonTotal > limit.maxJsonTotalBytes) throw new KdiaryError('too-big', 'too much text')
  let total = jsonTotal
  for (const entry of imageEntries.values()) if (entry.originalSize <= limit.maxImageBytes) total += entry.originalSize
  if (total > limit.maxTotalBytes) throw new KdiaryError('too-big', 'too much data')

  const skipped: SkippedItem[] = []
  /** One structural JSON: missing → undefined; damaged or not JSON → corrupt (fatal). */
  const structural = (name: string): unknown => {
    const entry = jsonEntries.get(name)
    if (!entry) return undefined
    const data = extractEntry(bytes, entry)
    if (!data) throw new KdiaryError('corrupt', `${name} is damaged`)
    try {
      return parseJson(data)
    } catch {
      throw new KdiaryError('corrupt', `${name} is not JSON`)
    }
  }

  // Recipes, one at a time: inflate, parse, normalise, let the bytes go.
  const recipes: Recipe[] = []
  const extras = new Map<string, { categoryNames: string[]; authorName: string | null }>()
  if (shared && recipeEntries.length !== 1) throw new KdiaryError('corrupt', 'a shared recipe file must hold one recipe')
  recipeEntries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  for (const { name, id, entry } of recipeEntries) {
    const skip = (reason: string) => skipped.push({ kind: 'recipe', file: name, id, reason })
    if (entry.originalSize > limit.maxJsonBytes) {
      skip('too big')
      continue
    }
    const content = extractEntry(bytes, entry)
    if (!content) {
      skip('damaged')
      continue
    }
    let raw: unknown
    try {
      raw = parseJson(content)
    } catch {
      skip('not JSON')
      continue
    }
    const read = recipeFromJson(raw, shared, id)
    if ('reason' in read) {
      skip(read.reason)
      continue
    }
    recipes.push(read.recipe)
    if (shared) extras.set(read.recipe.id, read.shared)
  }
  if (shared && recipes.length === 0) throw new KdiaryError('corrupt', `the recipe is unreadable: ${skipped[0]?.reason ?? ''}`)

  // Who references which picture. A picture may be owned by one recipe and shown in another.
  const recipeIds = new Set(recipes.map((recipe) => recipe.id))
  const referencedBy = new Map<string, string>()
  for (const recipe of recipes) {
    for (const id of referencedImageIds(recipe)) if (!referencedBy.has(id)) referencedBy.set(id, recipe.id)
  }

  // Images: the index says what each one is; the first bytes must agree. Nothing is inflated
  // in full here.
  const images: ParsedImage[] = []
  const rawIndex = structural(IMAGES_INDEX_FILE)
  if (rawIndex !== undefined) {
    const index = ImagesIndexSchema.safeParse(rawIndex)
    if (!index.success) throw new KdiaryError('corrupt', `${IMAGES_INDEX_FILE}: ${reasonOf(index.error)}`)
    const perRecipe = new Map<string, number>()
    const imageIds = new Set<string>()
    for (const rawEntry of index.data.items) {
      const parsedEntry = ImageIndexEntrySchema.safeParse(rawEntry)
      if (!parsedEntry.success) {
        skipped.push({ kind: 'image', file: IMAGES_INDEX_FILE, reason: reasonOf(parsedEntry.error) })
        continue
      }
      const { id, mime, width, height } = parsedEntry.data
      const file = imageEntryName(id, mime)
      const skip = (reason: string) => skipped.push({ kind: 'image', file, id, reason })
      if (imageIds.has(id)) {
        skip('duplicate id')
        continue
      }
      imageIds.add(id)
      const user = referencedBy.get(id)
      if (!user) {
        skip('not used by any recipe')
        continue
      }
      // An owner that is not in the file hands the picture to the recipe that shows it.
      const recipeId = recipeIds.has(parsedEntry.data.recipeId) ? parsedEntry.data.recipeId : user
      const count = (perRecipe.get(recipeId) ?? 0) + 1
      perRecipe.set(recipeId, count)
      if (count > limit.maxImagesPerRecipe) {
        skip('too many images in the recipe')
        continue
      }
      const entry = imageEntries.get(file)
      if (!entry) {
        skip('missing')
        continue
      }
      if (entry.originalSize > limit.maxImageBytes) {
        skip('too big')
        continue
      }
      const head = peekEntry(bytes, entry, 16)
      if (!head) {
        skip('damaged')
        continue
      }
      if (sniffImageMime(head) !== mime) {
        skip(`content is not ${mime}`)
        continue
      }
      images.push({
        id,
        recipeId,
        mime,
        width,
        height,
        size: entry.originalSize,
        readBytes: () => {
          const data = extractEntry(bytes, entry)
          return data && sniffImageMime(data) === mime ? data : null
        },
      })
    }
  }

  // References to images that did not make it are dropped; the document keeps its image node
  // (the viewer shows a placeholder) so the text around it stays as written.
  const kept = new Set(images.map((image) => image.id))
  const cleanRecipes = recipes.map((recipe) => ({
    ...recipe,
    imageIds: recipe.imageIds.filter((id) => kept.has(id)),
    coverImageId: recipe.coverImageId && kept.has(recipe.coverImageId) ? recipe.coverImageId : null,
  }))

  // Categories and settings: backup only.
  const categories: Category[] = []
  let settings: Record<string, unknown> | null = null
  if (!shared) {
    const rawCategories = structural(CATEGORIES_FILE)
    if (rawCategories !== undefined) {
      const parsed = CategoriesFileSchema.safeParse(rawCategories)
      if (!parsed.success) throw new KdiaryError('corrupt', `${CATEGORIES_FILE}: ${reasonOf(parsed.error)}`)
      const seen = new Set<string>()
      for (const raw of parsed.data.items) {
        const item = CategorySchema.safeParse(raw)
        const category = item.success ? normalizeCategory(item.data) : null
        if (!category || seen.has(category.id)) {
          skipped.push({
            kind: 'category',
            file: CATEGORIES_FILE,
            id: category?.id,
            reason: category ? 'duplicate id' : item.success ? 'invalid' : reasonOf(item.error),
          })
          continue
        }
        seen.add(category.id)
        categories.push(category)
      }
    }
    const settingsEntry = jsonEntries.get(SETTINGS_FILE)
    if (settingsEntry) {
      // Settings are a convenience: damaged ones are skipped, the recipes still restore.
      const data = extractEntry(bytes, settingsEntry)
      let raw: unknown = null
      try {
        raw = data ? parseJson(data) : null
      } catch {
        raw = null
      }
      const parsed = SettingsFileSchema.safeParse(raw)
      if (parsed.success) settings = { ...parsed.data.values }
      else skipped.push({ kind: 'settings', file: SETTINGS_FILE, reason: data ? reasonOf(parsed.error) : 'damaged' })
    }
  }

  const only = cleanRecipes[0]
  return {
    kind: manifest.kind,
    version: manifest.version,
    exportedAt: manifest.exportedAt,
    app: manifest.app,
    recipes: cleanRecipes,
    categories,
    settings,
    images,
    shared: shared && only ? (extras.get(only.id) ?? { categoryNames: [], authorName: null }) : null,
    skipped,
  }
}

function readManifest(bytes: Uint8Array) {
  let raw: unknown
  try {
    raw = parseJson(bytes)
  } catch {
    throw new KdiaryError('bad-manifest', 'manifest.json is not JSON')
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new KdiaryError('bad-manifest', 'manifest is not an object')
  const head = raw as Record<string, unknown>
  if (head.format !== FORMAT_NAME) throw new KdiaryError('not-kdiary', 'wrong format name')
  // The version is checked before the rest: a newer file may legitimately look different.
  if (typeof head.version !== 'number' || !Number.isInteger(head.version) || head.version < 1) {
    throw new KdiaryError('bad-manifest', 'bad version')
  }
  if (head.version > FORMAT_VERSION) throw new KdiaryError('newer-version', `version ${head.version}`)
  const parsed = ManifestSchema.safeParse(raw)
  if (!parsed.success) throw new KdiaryError('bad-manifest', reasonOf(parsed.error))
  return parsed.data
}
