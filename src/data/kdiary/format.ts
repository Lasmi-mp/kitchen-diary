import type { DocNode, RichDoc } from '../model'

// The `.kdiary` file format, version 1 (architecture §8.1, docs/kdiary-format.md).
// FROZEN: after release only compatible additions are allowed (new optional fields, new files
// that old readers ignore). Anything an old reader would misread needs FORMAT_VERSION + 1.

export const FORMAT_NAME = 'kitchen-diary'
export const FORMAT_VERSION = 1
export const FILE_EXTENSION = '.kdiary'
export const APP_NAME = 'Kitchen Diary'

export type KdiaryKind = 'backup' | 'recipe'

// Entry names inside the ZIP. Ids are restricted to a file-name-safe alphabet, so an id can
// never smuggle a path into an entry name (and the same rule as image ids in documents).
export const ID_PATTERN = /^[A-Za-z0-9_-]{1,80}$/
export const MANIFEST_FILE = 'manifest.json'
export const IMAGES_INDEX_FILE = 'images.json'
export const CATEGORIES_FILE = 'categories.json'
export const SETTINGS_FILE = 'settings.json'
export const RECIPE_ENTRY = /^recipes\/([A-Za-z0-9_-]{1,80})\.json$/
export const IMAGE_ENTRY = /^images\/([A-Za-z0-9_-]{1,80})\.(webp|jpg|png)$/

export const recipeEntryName = (id: string): string => `recipes/${id}.json`

// --- images -------------------------------------------------------------------

export const IMAGE_MIMES = ['image/webp', 'image/jpeg', 'image/png'] as const
export type ImageMime = (typeof IMAGE_MIMES)[number]

const EXTENSION_OF: Record<ImageMime, string> = { 'image/webp': 'webp', 'image/jpeg': 'jpg', 'image/png': 'png' }

export const isImageMime = (value: unknown): value is ImageMime =>
  typeof value === 'string' && (IMAGE_MIMES as readonly string[]).includes(value)

/** `images/{id}.webp|jpg|png`: the extension always follows the mime, so the name is derived, not stored. */
export const imageEntryName = (id: string, mime: ImageMime): string => `images/${id}.${EXTENSION_OF[mime]}`

const startsWith = (bytes: Uint8Array, offset: number, expected: readonly number[]): boolean =>
  bytes.length >= offset + expected.length && expected.every((byte, i) => bytes[offset + i] === byte)

/** The mime the first bytes really say, or null for anything that is not WebP, JPEG or PNG. */
export function sniffImageMime(bytes: Uint8Array): ImageMime | null {
  // RIFF....WEBP
  if (startsWith(bytes, 0, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, 8, [0x57, 0x45, 0x42, 0x50])) return 'image/webp'
  if (startsWith(bytes, 0, [0xff, 0xd8, 0xff])) return 'image/jpeg'
  if (startsWith(bytes, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png'
  return null
}

// --- limits -------------------------------------------------------------------

export interface KdiaryLimits {
  /** The archive itself, bytes. It is held in memory whole, so this is the real memory ceiling. */
  maxArchiveBytes: number
  /** Every entry of the ZIP, known or not: bounds the work on a hostile central directory. */
  maxEntries: number
  maxRecipes: number
  /** Photos owned by one recipe; extra ones are skipped by the reader, refused by the writer. */
  maxImagesPerRecipe: number
  maxImages: number
  /** One image, bytes. A bigger one is skipped by the reader, refused by the writer. */
  maxImageBytes: number
  /** One recipe, categories or settings JSON (and the manifest), bytes. */
  maxJsonBytes: number
  /** All JSON together, bytes: what the reader holds parsed at once. */
  maxJsonTotalBytes: number
  /** Everything the reader may inflate over the whole read, bytes (images come out one by one). */
  maxTotalBytes: number
}

const MB = 1024 * 1024

/** The person's own backup: big on purpose, bounded by what a browser tab can hold. */
export const BACKUP_LIMITS: Readonly<KdiaryLimits> = {
  maxArchiveBytes: 2048 * MB - 1,
  maxEntries: 5_000 + 100_000 + 64,
  maxRecipes: 5_000,
  maxImagesPerRecipe: 100,
  maxImages: 100_000,
  maxImageBytes: 5 * MB,
  maxJsonBytes: 2 * MB,
  maxJsonTotalBytes: 128 * MB,
  maxTotalBytes: 2048 * MB,
}

/** A recipe from someone else: strict. */
export const SHARED_LIMITS: Readonly<KdiaryLimits> = {
  maxArchiveBytes: 64 * MB,
  maxEntries: 1 + 20 + 64,
  maxRecipes: 1,
  maxImagesPerRecipe: 20,
  maxImages: 20,
  maxImageBytes: 5 * MB,
  maxJsonBytes: 2 * MB,
  maxJsonTotalBytes: 4 * MB,
  maxTotalBytes: 128 * MB,
}

export const LIMITS: Readonly<Record<KdiaryKind, Readonly<KdiaryLimits>>> = { backup: BACKUP_LIMITS, recipe: SHARED_LIMITS }

/** `images.json` grows with the number of photos, so its limit follows `maxImages`. */
export const indexLimit = (limits: KdiaryLimits): number => limits.maxImages * 256 + 4096

// --- errors -------------------------------------------------------------------

export type KdiaryErrorCode =
  | 'not-zip'
  | 'not-kdiary'
  | 'newer-version'
  | 'too-big'
  | 'too-many-files'
  | 'bad-manifest'
  | 'corrupt'

/** A file the app cannot open. `code` is what the UI turns into a message; `message` is for logs. */
export class KdiaryError extends Error {
  readonly code: KdiaryErrorCode

  constructor(code: KdiaryErrorCode, message: string = code) {
    super(message)
    this.name = 'KdiaryError'
    this.code = code
  }
}

// --- image references inside a recipe ---------------------------------------------

/** A copy of the document with image ids replaced by `map` (ids not in the map stay). */
export function rewriteDocImageIds(doc: RichDoc, map: ReadonlyMap<string, string>): RichDoc {
  const walk = (node: DocNode): DocNode => {
    const copy: DocNode = { ...node }
    if (node.attrs) {
      copy.attrs = { ...node.attrs }
      const id = node.attrs.imageId
      if (node.type === 'image' && typeof id === 'string' && map.has(id)) copy.attrs.imageId = map.get(id)
    }
    if (node.marks) copy.marks = node.marks.map((mark) => (mark.attrs ? { ...mark, attrs: { ...mark.attrs } } : { ...mark }))
    if (node.content) copy.content = node.content.map(walk)
    return copy
  }
  return walk(doc)
}
