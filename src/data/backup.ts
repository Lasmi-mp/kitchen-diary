import { getLang, t } from '../i18n'
import { STRINGS, type StringKey } from '../i18n/strings'
import { formatAmountNumber } from '../domain/scale'
import { readLocal, writeLocal } from '../storage'
import { UNITS, type Category, type Recipe, type Unit } from './model'
import {
  BACKUP_LIMITS,
  IMAGE_MIMES,
  KdiaryError,
  backupFileName,
  buildRecipeLink,
  exportBackup,
  exportRecipe,
  planBackupRestore,
  planRecipeImport,
  readKdiary,
  recipeFileName,
  parseRecipeText,
  recipeToText,
  type TextVocabulary,
  type ExportImage,
  type ParsedFile,
  type ParsedImage,
  type RecipeLink,
  type RestorePlan,
  type RestoreStrategy,
  type SkippedItem,
} from './kdiary'
import {
  allCategories,
  allRecipeRecords,
  categoryName,
  exportSnapshot,
  getRecipeImage,
  imageOwners,
  importRecords,
  markBackupDone,
  newId,
  readSetting,
} from './library'
import { normalizeSettingValue, type Fridge } from './settings-values'
import type { CustomProduct } from './nutrition/types'
import { makeThumbnail, recodeImage, type ImageCodec } from './image-process'
import { referencedImageIds } from './recipe-images'

// Glue between the screens of stages 6 and 8 and the .kdiary module: what goes into a file,
// how a file leaves the device, and how a read file is written into the library. The screens
// only show states; every step that touches data lives here so it can be tested without a DOM.

/** Written into every file's manifest. There is no build-time version yet: bump with releases. */
export const APP_VERSION = '1.0.0'

/** The reminder line shows after this many recipe changes since the last copy… */
export const REMIND_AFTER_CHANGES = 20
/** …or when the last copy is older than this. */
export const REMIND_AFTER_DAYS = 30
const DAY = 86_400_000

/**
 * The type a .kdiary file is handed over with. It is a ZIP, and `application/zip` is the one
 * type that both describes it honestly and is known to every OS: a share sheet may still refuse
 * it (Chrome on Android shares only an allow-list of types), and then `canShare` says no and the
 * file is downloaded instead. A made-up type would be refused everywhere.
 */
export const KDIARY_MIME = 'application/zip'

/** Where the name for shared files is kept: on this device only, never synced or backed up. */
const AUTHOR_KEY = 'kd.shareAuthor'
export const AUTHOR_MAX = 100

// ------------------------------------------------------------------------------ backup status

export interface BackupStatus {
  lastBackupAt: number | null
  changes: number
  /** Why the reminder shows, or null when it does not. */
  remind: 'never' | 'changes' | 'days' | null
}

/** `recipeCount`: live recipes; an empty diary needs no reminder. */
export function backupStatus(
  values: { lastBackupAt: unknown; recipeChangesSinceBackup: unknown },
  recipeCount: number,
  now: number = Date.now(),
): BackupStatus {
  const last = typeof values.lastBackupAt === 'number' && Number.isFinite(values.lastBackupAt) ? values.lastBackupAt : null
  const changes =
    typeof values.recipeChangesSinceBackup === 'number' && values.recipeChangesSinceBackup > 0
      ? Math.floor(values.recipeChangesSinceBackup)
      : 0
  let remind: BackupStatus['remind'] = null
  if (last === null) remind = recipeCount > 0 ? 'never' : null
  else if (changes >= REMIND_AFTER_CHANGES) remind = 'changes'
  else if (now - last > REMIND_AFTER_DAYS * DAY) remind = 'days'
  return { lastBackupAt: last, changes, remind }
}

// ---------------------------------------------------------------------------------- hand-over

async function blobBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') return new Uint8Array(await blob.arrayBuffer())
  // Older engines (and jsdom) without Blob.arrayBuffer.
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer))
    reader.onerror = () => reject(reader.error ?? new Error('could not read the file'))
    reader.readAsArrayBuffer(blob)
  })
}

const blobOf = (bytes: Uint8Array, type: string) => new Blob([bytes as Uint8Array<ArrayBuffer>], { type })

/** How long a download's object URL lives: the browser has started reading it long before. */
const REVOKE_AFTER_MS = 60_000

/** Saves through the browser's download, revoking the object URL afterwards. */
export function downloadFile(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.rel = 'noopener'
  link.hidden = true
  document.body.append(link)
  try {
    link.click()
  } finally {
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), REVOKE_AFTER_MS)
  }
}

/**
 * shared / downloaded: the file left the app. cancelled: the person closed the share sheet (not an
 * error). blocked: the browser wanted a fresh tap (building the file outlived the tap that asked
 * for it); the screen then offers buttons that hand over the file already built.
 */
export type HandOver = 'shared' | 'downloaded' | 'cancelled' | 'blocked'

const errorName = (error: unknown) => (error instanceof Error || error instanceof DOMException ? error.name : '')

/** The system share sheet where it accepts the file, otherwise a download. */
export async function handOverFile(
  bytes: Uint8Array,
  name: string,
  options: { download?: boolean } = {},
): Promise<HandOver> {
  const file = new File([bytes as Uint8Array<ArrayBuffer>], name, { type: KDIARY_MIME })
  const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean }
  if (!options.download && typeof nav.share === 'function' && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file] })
      return 'shared'
    } catch (error) {
      if (errorName(error) === 'AbortError') return 'cancelled'
      if (errorName(error) === 'NotAllowedError') return 'blocked'
      throw error
    }
  }
  downloadFile(file, name)
  return 'downloaded'
}

// ------------------------------------------------------------------------------------- backup

export interface BuiltFile {
  bytes: Uint8Array
  name: string
}

export interface BuiltBackup extends BuiltFile {
  recipes: number
  images: number
  /** Stored pictures of a type the format does not carry (none are expected). */
  skippedImages: number
}

/** The whole diary as a .kdiary file, built in memory. Rejects with KdiaryError over the limits. */
export async function buildBackup(now: number = Date.now()): Promise<BuiltBackup> {
  const snapshot = await exportSnapshot()
  const images: ExportImage[] = []
  let skippedImages = 0
  for (const image of snapshot.images) {
    if (!(IMAGE_MIMES as readonly string[]).includes(image.mime)) {
      skippedImages++
      continue
    }
    const { id, recipeId, mime, width, height } = image
    images.push({ id, recipeId, mime, width, height, bytes: await blobBytes(image.blob) })
  }
  const bytes = exportBackup({
    recipes: snapshot.recipes,
    categories: snapshot.categories,
    settings: snapshot.settings,
    images,
    now,
    appVersion: APP_VERSION,
  })
  return { bytes, name: backupFileName(new Date(now)), recipes: snapshot.recipes.length, images: images.length, skippedImages }
}

/** Hands a built backup over and starts the reminder anew, only once the file really left. */
export async function deliverBackup(built: BuiltFile, options: { download?: boolean; now?: number } = {}): Promise<HandOver> {
  const outcome = await handOverFile(built.bytes, built.name, options)
  if (outcome === 'shared' || outcome === 'downloaded') await markBackupDone(options.now ?? Date.now())
  return outcome
}

// ------------------------------------------------------------------------------------ reading

/** Reads a picked file. Too big to be any .kdiary: refused before a byte is read into memory. */
export async function openKdiaryFile(file: Blob): Promise<ParsedFile> {
  if (file.size > BACKUP_LIMITS.maxArchiveBytes) throw new KdiaryError('too-big', 'file too big')
  return readKdiary(await blobBytes(file))
}

/** A shared-recipe file picked on the backup screen waits here for the import screen. */
let pendingImport: ParsedFile | null = null

export function setPendingImport(parsed: ParsedFile | null): void {
  pendingImport = parsed
}

/** The waiting file, if any. Reading does not take it (a render may run twice); the import
    screen clears it with setPendingImport(null) once mounted. */
export function peekPendingImport(): ParsedFile | null {
  return pendingImport
}

/** An error as a sentence for the screen. */
export function describeError(error: unknown): string {
  if (error instanceof KdiaryError) return t(`kdiary.error.${error.code}` as StringKey)
  const message = error instanceof Error ? error.message : String(error)
  if (/storage|localStorage|QuotaExceeded/i.test(message) || errorName(error) === 'QuotaExceededError') {
    return t('kdiary.error.storage')
  }
  return t('kdiary.error.generic', { message: errorName(error) || message || '?' })
}

const REASONS: Record<string, StringKey> = {
  'too big': 'restore.reason.tooBig',
  damaged: 'restore.reason.damaged',
  'not JSON': 'restore.reason.notJson',
  'file name does not match id': 'restore.reason.nameMismatch',
  'duplicate id': 'restore.reason.duplicate',
  'not used by any recipe': 'restore.reason.unused',
  'too many images in the recipe': 'restore.reason.tooMany',
  missing: 'restore.reason.missing',
}

/** "Photo images/x.webp: damaged" — the reader's reasons are for developers; these are for people. */
export function skippedText(item: SkippedItem): string {
  const reason = REASONS[item.reason] ?? (item.reason.startsWith('content is not') ? 'restore.reason.wrongType' : 'restore.reason.invalid')
  return t('restore.skipped.item', { what: t(`restore.what.${item.kind}`), file: item.file, reason: t(reason) })
}

// ------------------------------------------------------------------------------------ restore

export type RestorePlans = Record<RestoreStrategy, RestorePlan>

/** One plan per strategy against the diary as it is now, so the preview shows each one's numbers
    and "Restore" writes exactly the plan the person saw. */
export async function restorePlans(parsed: ParsedFile, now: number = Date.now()): Promise<RestorePlans> {
  const existing = { recipes: allRecipeRecords(), categories: allCategories(), images: await imageOwners() }
  const plan = (strategy: RestoreStrategy) => planBackupRestore(parsed, existing, strategy, { newId, now })
  return { skip: plan('skip'), 'replace-newer': plan('replace-newer'), copies: plan('copies') }
}

interface RecodedImage {
  id: string
  recipeId: string
  blob: Blob
  mime: string
  width: number
  height: number
}

/** Each picture through the same canvas pipeline as a new photo, one at a time so only one
    picture's bytes are in memory. A picture that does not decode is left out, never fatal. */
async function recodeAll(
  images: readonly ParsedImage[],
  codec: ImageCodec | undefined,
  onProgress?: (done: number, total: number) => void,
): Promise<{ images: RecodedImage[]; failed: Set<string> }> {
  const out: RecodedImage[] = []
  const failed = new Set<string>()
  for (const [index, image] of images.entries()) {
    onProgress?.(index, images.length)
    const bytes = image.readBytes()
    if (!bytes) {
      failed.add(image.id)
      continue
    }
    try {
      const recoded = await recodeImage(blobOf(bytes, image.mime), codec)
      out.push({ id: image.id, recipeId: image.recipeId, blob: recoded.blob, mime: recoded.mime, width: recoded.width, height: recoded.height })
    } catch {
      failed.add(image.id)
    }
  }
  onProgress?.(images.length, images.length)
  return { images: out, failed }
}

/** References to pictures that were not stored come out of the list and the cover; a document
    node stays and shows the placeholder, as for any missing picture. */
function withoutImages(recipe: Recipe, gone: ReadonlySet<string>): Recipe {
  if (gone.size === 0) return recipe
  const coverGone = recipe.coverImageId !== null && gone.has(recipe.coverImageId)
  return {
    ...recipe,
    imageIds: recipe.imageIds.filter((id) => !gone.has(id)),
    coverImageId: coverGone ? null : recipe.coverImageId,
    coverThumb: coverGone ? null : recipe.coverThumb,
  }
}

// --------------------------------------------------------------------------- restored settings

/**
 * Which settings of a backup come back, and how. Only the synced settings this app knows are
 * restored (device-only ones such as backup reminders, the theme and the language live outside
 * the settings record and are never touched), and never by replacing what is here:
 *   customProducts — merged by `id`: products of the file with an id unknown here are added;
 *                    a product already here stays exactly as it is;
 *   fridge         — "have now" and "always have" merged as sets (trimmed, any case): what is
 *                    here stays, items only in the file are added. With no fridge stored here
 *                    yet, the file's lists are taken.
 * Unknown keys are ignored. There are no synced single-value settings yet; one added later must
 * be taken from the file only when it is unset here.
 */
export interface SettingsRestore {
  /** The merged values to write, by key; empty when nothing would change. */
  patch: Record<string, unknown>
  added: { products: number; have: number; alwaysHave: number }
}

const finiteCount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0

/** A product from a file with only the fields a product has, or null (same rules as the
    products screen applies to what it reads). */
function cleanProduct(raw: unknown): CustomProduct | null {
  if (typeof raw !== 'object' || raw === null) return null
  const p = raw as Record<string, unknown>
  if (typeof p.id !== 'string' || !p.id || typeof p.name !== 'string' || !p.name.trim() || !finiteCount(p.kcal)) return null
  const product: CustomProduct = { id: p.id, name: p.name, kcal: p.kcal }
  if (finiteCount(p.protein)) product.protein = p.protein
  if (finiteCount(p.fat)) product.fat = p.fat
  if (finiteCount(p.carbs)) product.carbs = p.carbs
  if (finiteCount(p.gPerMl) && p.gPerMl > 0) product.gPerMl = p.gPerMl
  if (finiteCount(p.gPerPiece) && p.gPerPiece > 0) product.gPerPiece = p.gPerPiece
  return product
}

const productId = (item: unknown) => (typeof item === 'object' && item !== null ? (item as { id?: unknown }).id : undefined)

/** `here` with the items of `incoming` it lacks (trimmed, compared in any case) appended. */
function unionList(here: readonly string[], incoming: readonly string[]): { list: string[]; added: number } {
  const seen = new Set(here.map((item) => item.trim().toLocaleLowerCase()))
  const list = [...here]
  for (const item of incoming) {
    const clean = item.trim()
    const key = clean.toLocaleLowerCase()
    if (!clean || seen.has(key)) continue
    seen.add(key)
    list.push(clean)
  }
  return { list, added: list.length - here.length }
}

/** What restoring `fileSettings` would add to the settings here, computed against them now. */
export function planSettingsRestore(fileSettings: Readonly<Record<string, unknown>> | null, now: number = Date.now()): SettingsRestore {
  const patch: Record<string, unknown> = {}
  const added = { products: 0, have: 0, alwaysHave: 0 }
  if (!fileSettings) return { patch, added }

  const fileProducts = normalizeSettingValue('customProducts', fileSettings.customProducts)
  if (Array.isArray(fileProducts)) {
    const here = readSetting<unknown>('customProducts', undefined)
    const list: unknown[] = Array.isArray(here) ? [...here] : []
    const known = new Set(list.map(productId))
    for (const raw of fileProducts) {
      const product = cleanProduct(raw)
      if (!product || known.has(product.id)) continue
      known.add(product.id)
      list.push(product)
      added.products++
    }
    if (added.products > 0) patch.customProducts = list
  }

  const fileFridge = normalizeSettingValue('fridge', fileSettings.fridge) as Fridge | undefined
  if (fileFridge) {
    const here = normalizeSettingValue('fridge', readSetting<unknown>('fridge', undefined)) as Fridge | undefined
    const have = unionList(here?.have ?? [], fileFridge.have)
    const alwaysHave = unionList(here?.alwaysHave ?? [], fileFridge.alwaysHave)
    if (have.added > 0 || alwaysHave.added > 0) {
      patch.fridge = { have: have.list, alwaysHave: alwaysHave.list, updated: Math.max(now, (here?.updated ?? 0) + 1) } satisfies Fridge
      added.have = have.added
      added.alwaysHave = alwaysHave.added
    }
  }
  return { patch, added }
}

export interface RestoreResult {
  /** Recipes stored (the plan's put list, as the storage accepted it). */
  written: number
  images: number
  failedImages: number
  /** What the settings gained. */
  settings: SettingsRestore['added']
}

/** Writes the plan: pictures re-encoded first, then everything in one transaction. */
export async function applyRestore(
  plan: RestorePlan,
  options: {
    codec?: ImageCodec
    onProgress?: (done: number, total: number) => void
    /** The file's settings, merged into the ones here at the moment of writing. */
    settings?: Readonly<Record<string, unknown>> | null
  } = {},
): Promise<RestoreResult> {
  const { images, failed } = await recodeAll(plan.images, options.codec, options.onProgress)
  // A failed picture whose id is already stored here (the recipe kept its own picture's id) keeps
  // its reference: the local picture stays and still shows. Only references that would point at
  // nothing are taken out.
  const stored = new Set((await imageOwners()).map((image) => image.id))
  const gone = new Set([...failed].filter((id) => !stored.has(id)))
  const recipes = plan.put.map((recipe) => withoutImages(recipe, gone))
  const settings = planSettingsRestore(options.settings ?? null)
  const { written } = await importRecords(
    { recipes, categories: plan.categories, images, settings: settings.patch },
    { mode: 'merge' },
  )
  return { written, images: images.length, failedImages: failed.size, settings: settings.added }
}

// ------------------------------------------------------------------------ someone else's recipe

export interface ImportedRecipe {
  id: string
  failedImages: number
}

/** Saves a shared recipe as the person's own: new ids, `source` imported with author and date. */
export async function saveImportedRecipe(
  parsed: ParsedFile,
  options: { createCategories: boolean; codec?: ImageCodec; now?: number },
): Promise<ImportedRecipe> {
  const now = options.now ?? Date.now()
  const plan = planRecipeImport(parsed, { categories: allCategories() }, { newId, now })
  const created: Category[] = options.createCategories
    ? plan.unknownCategoryNames.map((name) => ({ id: newId(), name: name.trim(), emoji: '' })).filter((item) => item.name)
    : []
  const { images, failed } = await recodeAll(plan.images, options.codec)
  let recipe = withoutImages(
    { ...plan.recipe, categoryIds: [...plan.matchedCategoryIds, ...created.map((item) => item.id)] },
    failed,
  )
  // The small cover picture is made here from the re-encoded cover: nothing of the sender's
  // bytes is kept, not even the thumbnail their file carried.
  const cover = recipe.coverImageId ? images.find((image) => image.id === recipe.coverImageId) : undefined
  let coverThumb: string | null = null
  if (cover) coverThumb = await makeThumbnail(cover.blob, options.codec).catch(() => null)
  recipe = { ...recipe, coverThumb }
  await importRecords({ recipes: [recipe], categories: created, images }, { mode: 'merge' })
  return { id: recipe.id, failedImages: failed.size }
}

// -------------------------------------------------------------------------------------- share

export function readShareAuthor(): string {
  return (readLocal(AUTHOR_KEY) ?? '').slice(0, AUTHOR_MAX)
}

export function writeShareAuthor(name: string): void {
  const value = name.slice(0, AUTHOR_MAX)
  writeLocal(AUTHOR_KEY, value.trim() ? value : null)
}

/** One recipe as a file to send: its pictures, its categories by name, the name the person chose. */
export async function buildRecipeFile(recipe: Recipe, authorName: string, now: number = Date.now()): Promise<BuiltFile> {
  const images: ExportImage[] = []
  for (const id of referencedImageIds(recipe)) {
    const stored = await getRecipeImage(id)
    if (!stored || !(IMAGE_MIMES as readonly string[]).includes(stored.mime)) continue
    const { mime, width, height } = stored
    images.push({ id, recipeId: recipe.id, mime, width, height, bytes: await blobBytes(stored.blob) })
  }
  const author = authorName.trim().slice(0, AUTHOR_MAX)
  const bytes = exportRecipe({
    recipe,
    categoryNames: recipe.categoryIds.map(categoryName).filter(Boolean),
    authorName: author || undefined,
    images,
    now,
    appVersion: APP_VERSION,
  })
  return { bytes, name: recipeFileName(recipe.title) }
}

/** One recipe as a link that carries the recipe itself (no pictures): its categories by name,
    the name the person chose. `base` is the app's address; by default the page's own. */
export function recipeLink(recipe: Recipe, authorName: string, base: string = window.location.href): RecipeLink {
  return buildRecipeLink({
    recipe,
    categoryNames: recipe.categoryIds.map(categoryName).filter(Boolean),
    authorName: authorName.trim().slice(0, AUTHOR_MAX) || undefined,
    base,
  })
}

function minutesText(minutes: number): string {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (h === 0) return t('time.min', { m })
  if (m === 0) return t('time.hour', { h })
  return t('time.hourmin', { h, m })
}

/** The recipe as plain text in the interface language (the recipe's own words stay as written). */
export function recipeText(recipe: Recipe): string {
  const locale = getLang() === 'uk' ? 'uk-UA' : 'en-GB'
  return recipeToText(recipe, {
    categoryNames: recipe.categoryIds.map(categoryName).filter(Boolean),
    labels: {
      ingredients: t('recipe.ingredients'),
      method: t('recipe.method'),
      servings: (n) => t('recipe.servings', { n }),
      minutes: minutesText,
    },
    formatAmount: (amount: number | null, unit: Unit) => {
      if (unit === 'taste') return t('unit.taste')
      if (amount === null) return ''
      return `${formatAmountNumber(amount, locale)} ${t(`unit.${unit}`)}`
    },
  })
}

// --- a recipe pasted as text -----------------------------------------------------------

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** A matcher for a string of the interface with numbers in it: "{h} h {m} min" → 1, 35. */
function numbersIn(template: string): (text: string) => number[] | null {
  const pattern = new RegExp(
    `^${template
      .split(/\{[a-z]+\}/)
      .map((piece) => escapeRegExp(piece.trim()))
      .join('\\s*(\\d+(?:[.,]\\d+)?)\\s*')}$`,
    'i',
  )
  return (text) => {
    const match = pattern.exec(text.trim())
    return match ? match.slice(1).map((n) => Number(n.replace(',', '.'))) : null
  }
}

let vocabulary: TextVocabulary | null = null

/** The words of "Share as text" in every language of the app, so a text shared in one language
    is read whatever language this diary speaks. */
function textVocabulary(): TextVocabulary {
  if (vocabulary) return vocabulary
  const both = (name: StringKey): string[] => [...STRINGS[name]].map((word) => word.toLowerCase())
  const units: Record<string, Unit> = {}
  for (const unit of UNITS) for (const word of both(`unit.${unit}` as StringKey)) units[word] = unit
  const servings = STRINGS['recipe.servings'].map(numbersIn)
  const hours = STRINGS['time.hour'].map(numbersIn)
  const mins = STRINGS['time.min'].map(numbersIn)
  const hourMins = STRINGS['time.hourmin'].map(numbersIn)
  const first = (readers: ((text: string) => number[] | null)[], text: string): number[] | null => {
    for (const read of readers) {
      const found = read(text)
      if (found) return found
    }
    return null
  }
  vocabulary = {
    ingredients: both('recipe.ingredients'),
    method: both('recipe.method'),
    units,
    taste: both('unit.taste'),
    servings: (text) => first(servings, text)?.[0] ?? null,
    minutes: (text) => {
      const hm = first(hourMins, text)
      if (hm) return hm[0] * 60 + hm[1]
      const h = first(hours, text)
      if (h) return h[0] * 60
      return first(mins, text)?.[0] ?? null
    },
  }
  return vocabulary
}

/** A pasted recipe link or recipe text as a preview, like a shared file. Stores nothing. */
export function readPastedRecipe(text: string): { parsed: ParsedFile; from: 'link' | 'text' } {
  return parseRecipeText(text, textVocabulary())
}

// --- photos beside a text or a link -------------------------------------------------------

/** Most photos handed to a share sheet at once: messengers cut longer albums. */
export const MAX_SHARED_PHOTOS = 10

const SHARE_MIMES = new Set(['image/jpeg', 'image/png'])

/** A messenger shows JPEG and PNG as photos; WebP often arrives as a sticker or a document. */
async function asPhoto(blob: Blob): Promise<Blob> {
  if (SHARE_MIMES.has(blob.type)) return blob
  try {
    const bitmap = await createImageBitmap(blob)
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const context = canvas.getContext('2d')
    if (!context) return blob
    // JPEG has no transparency: white paper under the picture.
    context.fillStyle = '#fff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(bitmap, 0, 0)
    bitmap.close?.()
    const jpeg = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.88))
    return jpeg ?? blob
  } catch {
    // Cannot recode here: the picture goes as it is stored.
    return blob
  }
}

const EXTENSIONS: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }

/**
 * The photos of a recipe as files for the share sheet, to travel beside its text or link: the
 * cover first, then the pictures of the method in their order. Pictures that are not on this
 * device are left out. Stores nothing.
 */
export async function recipePhotoFiles(recipe: Recipe): Promise<File[]> {
  const ids = referencedImageIds(recipe)
  const ordered = recipe.coverImageId ? [recipe.coverImageId, ...ids.filter((id) => id !== recipe.coverImageId)] : ids
  const base = recipeFileName(recipe.title).replace(/\.[^.]+$/, '') || 'recipe'
  const files: File[] = []
  for (const id of ordered.slice(0, MAX_SHARED_PHOTOS)) {
    const stored = await getRecipeImage(id)
    if (!stored) continue
    const photo = await asPhoto(stored.blob.type ? stored.blob : new Blob([stored.blob], { type: stored.mime }))
    const extension = EXTENSIONS[photo.type] ?? 'jpg'
    files.push(new File([photo], `${base}-${files.length + 1}.${extension}`, { type: photo.type || 'image/jpeg' }))
  }
  return files
}
