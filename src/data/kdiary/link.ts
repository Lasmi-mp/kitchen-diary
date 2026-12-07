import { deflateSync, strToU8 } from 'fflate'
import type { DocNode, Recipe, RichDoc } from '../model'
import { sharedRecipeFile } from './export'
import { KdiaryError } from './format'
import { readSharedRecipeJson, type ParsedFile } from './read'
import { inflateBounded } from './zip'

// A recipe link (architecture §8.3, docs/kdiary-format.md "Recipe links"): the recipe itself
// travels inside the address, `#/s/v1.<data>`. No server, no account, nothing of the sender's
// besides what a shared `.kdiary` carries. Its own small format, versioned apart from the file:
//
//   v1.<base64url, no padding, of raw DEFLATE of the compact JSON of a shared recipe>
//
// The JSON is the shared recipe file (`recipes/{id}.json` of a shared `.kdiary`) without
// pictures: no cover, no thumbnail, no image ids, no image nodes in the text (a picture's
// caption stays, as a paragraph). Fields that are null or empty are left out. The reader takes
// it through the very schema, sanitiser and privacy rules of the file (read.ts).

export const LINK_VERSION = 1
/** What comes between `#/s/` and the data: `v{version}.`. */
const PREFIX = /^v([0-9]{1,4})\.(.*)$/s
const BASE64URL = /^[A-Za-z0-9_-]*$/

/**
 * The longest whole link the app makes, in characters. Telegram splits a message longer than
 * 4096 characters in two, which cuts a link in half; Signal turns a long message into an
 * attachment; SMS and e-mail clients wrap long lines. 4000 stays whole in all of them with room
 * for the address of the app. A recipe that does not fit goes as a file.
 */
export const MAX_LINK_LENGTH = 4000
/** The reader takes more than the writer makes (a later writer may allow longer links), but
    never more than this many characters of data. */
export const MAX_LINK_DATA = 16_000
/** At most this much JSON comes out of a link however it was made (a decompression bomb stops here). */
export const MAX_LINK_JSON_BYTES = 512 * 1024

export type LinkErrorCode =
  /** Not a recipe link at all: an address from an older version, or anything else. */
  | 'not-link'
  /** A link from a newer version of the app. */
  | 'newer-version'
  /** Longer than any link this version reads. */
  | 'too-big'
  /** A link that is cut short, mistyped or otherwise damaged. */
  | 'corrupt'

export class RecipeLinkError extends Error {
  readonly code: LinkErrorCode

  constructor(code: LinkErrorCode, message: string = code) {
    super(message)
    this.name = 'RecipeLinkError'
    this.code = code
  }
}

// --- pictures out -----------------------------------------------------------------

/** The document without its pictures. A picture's caption stays as a paragraph of its own; a
    block left empty by a removed picture gets an empty paragraph so the document stays valid. */
export function docWithoutImages(doc: RichDoc): RichDoc {
  const walk = (node: DocNode): DocNode[] => {
    if (node.type === 'image') {
      const caption = typeof node.attrs?.caption === 'string' ? node.attrs.caption.trim() : ''
      return caption ? [{ type: 'paragraph', content: [{ type: 'text', text: caption }] }] : []
    }
    if (!node.content) return [node]
    const content = node.content.flatMap(walk)
    if (content.length === 0 && node.content.length > 0 && node.type !== 'doc') {
      return [{ ...node, content: [{ type: 'paragraph' }] }]
    }
    return [{ ...node, content }]
  }
  return walk(doc)[0] ?? { type: 'doc', content: [] }
}

/** A recipe as a link carries it: no cover, thumbnail or pictures anywhere. */
export function recipeWithoutImages(recipe: Recipe): Recipe {
  return { ...recipe, coverImageId: null, coverThumb: null, imageIds: [], content: docWithoutImages(recipe.content) }
}

// --- base64url ----------------------------------------------------------------------

function toBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(text: string): Uint8Array | null {
  // A length of 4n+1 cannot come from any bytes: the link was cut.
  if (!BASE64URL.test(text) || text.length % 4 === 1) return null
  try {
    const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4))
    const out = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
    return out
  } catch {
    return null
  }
}

// --- writing --------------------------------------------------------------------------

export interface RecipeLinkInput {
  recipe: Recipe
  categoryNames: readonly string[]
  authorName?: string
  /** The address of the app, up to the `#`: `https://…/kitchen-diary/`. */
  base: string
}

export type RecipeLink = { ok: true; url: string } | { ok: false; reason: 'too-long'; length: number }

/** The compact JSON of a shared recipe without pictures; null and empty fields left out. */
export function linkJson(recipe: Recipe, categoryNames: readonly string[], authorName?: string): string {
  const file = sharedRecipeFile(recipeWithoutImages(recipe), categoryNames, authorName) as unknown as Record<string, unknown>
  for (const key of ['coverImageId', 'coverThumb', 'imageIds']) delete file[key]
  for (const [key, value] of Object.entries(file)) {
    if (value === null || (Array.isArray(value) && value.length === 0)) delete file[key]
  }
  return JSON.stringify(file)
}

/** The data part of a link: `v1.` and the packed recipe. */
export function encodeRecipeLink(recipe: Recipe, categoryNames: readonly string[], authorName?: string): string {
  const packed = deflateSync(strToU8(linkJson(recipe, categoryNames, authorName)), { level: 9, mem: 8 })
  return `v${LINK_VERSION}.${toBase64Url(packed)}`
}

/** The whole link, or why there is none: a recipe too long for a link goes as a file. */
export function buildRecipeLink(input: RecipeLinkInput): RecipeLink {
  const base = input.base.replace(/#.*$/s, '')
  const url = `${base}#/s/${encodeRecipeLink(input.recipe, input.categoryNames, input.authorName?.trim() || undefined)}`
  return url.length > MAX_LINK_LENGTH ? { ok: false, reason: 'too-long', length: url.length } : { ok: true, url }
}

// --- reading --------------------------------------------------------------------------

/**
 * The recipe a link carries, as a shared `.kdiary` would give it (no pictures), ready for the
 * same preview and "Save to my diary". Throws RecipeLinkError and nothing else; touches nothing.
 */
export function decodeRecipeLink(data: string): ParsedFile {
  if (data.length > MAX_LINK_DATA + 8) throw new RecipeLinkError('too-big')
  const head = PREFIX.exec(data)
  if (!head) throw new RecipeLinkError('not-link')
  const version = Number(head[1])
  if (version < 1) throw new RecipeLinkError('not-link')
  if (version > LINK_VERSION) throw new RecipeLinkError('newer-version', `version ${version}`)
  const packed = fromBase64Url(head[2])
  if (!packed || packed.length === 0) throw new RecipeLinkError('corrupt', 'not base64url')
  const json = inflateBounded(packed, MAX_LINK_JSON_BYTES)
  if (!json) throw new RecipeLinkError('corrupt', 'not deflate, cut short or too big')
  let read: ReturnType<typeof readSharedRecipeJson>
  try {
    read = readSharedRecipeJson(json)
  } catch (error) {
    throw new RecipeLinkError('corrupt', error instanceof KdiaryError ? error.message : 'unreadable')
  }
  return {
    kind: 'recipe',
    version,
    exportedAt: '',
    app: { name: '', version: '' },
    recipes: [recipeWithoutImages(read.recipe)],
    categories: [],
    settings: null,
    images: [],
    shared: read.shared,
    skipped: [],
  }
}
