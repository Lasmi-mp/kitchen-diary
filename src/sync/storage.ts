// The narrow "storage" interface (architecture §5, last bullet): list changes, read, write,
// delete. The sync engine knows nothing else about the cloud. It is shaped after Google Drive's
// hidden `appDataFolder` (§4.4) so the Drive module can be a thin translation:
//
//   r-{recipeId}.json   recipe            props: kind=recipe, id, updated, deleted, purged
//   i-{imageId}.webp    photo (immutable) props: kind=image, id, recipeId, updated, mime, width, height
//   categories.json     single record     props: kind=categories, id='categories', updated
//   settings.json       single record     props: kind=settings, id='settings', updated
//
// Props are what Drive calls `appProperties`: they come with every listing, so the engine can
// compare versions WITHOUT downloading content. (Drive keeps them as strings, max 124 bytes per
// key+value; the Drive module converts numbers/booleans both ways.)

export type RemoteKind = 'recipe' | 'image' | 'categories' | 'settings'

export interface RemoteProps {
  kind: RemoteKind
  id: string
  /** ms; "last write wins" compares this. */
  updated: number
  /** recipe only */
  deleted?: boolean
  /** recipe only: a tombstone `{id, title, updated, deleted, purged}` */
  purged?: boolean
  /**
   * recipe only, informational: the version this one was based on (= first entry of the
   * `history` list inside the file body). The engine decides from the body's full history.
   */
  prev?: number
  /** image only */
  recipeId?: string
  mime?: string
  width?: number
  height?: number
}

export interface RemoteEntry {
  name: string
  /**
   * The file's props. null when the file is foreign/unreadable, and always null for a removed
   * file (Drive does not return metadata of removed files); use `parseName` then.
   */
  props: RemoteProps | null
  /** true: the file no longer exists. Only ever in incremental listings. */
  removed: boolean
}

export interface ChangePage {
  entries: RemoteEntry[]
  /** Pass to the next `listChanges` call. Opaque. */
  cursor: string
  /** true: `entries` is a FULL listing of every existing file (none `removed`). */
  reset: boolean
}

export type RemoteBody = Uint8Array | string

export interface RemoteFile {
  body: RemoteBody
  entry: RemoteEntry
}

export interface RemoteStorage {
  /**
   * What changed since `cursor`.
   * - `cursor === null` → full listing, `reset: true`.
   * - otherwise every file created/changed since the cursor (`removed: false`, with props) and
   *   every file that disappeared (`removed: true`). If the implementation can NOT guarantee
   *   reporting removals (cursor expired or unknown, folder recreated after the person wiped
   *   app data) it MUST return a full listing with `reset: true` instead — the engine relies on
   *   that to notice a wiped cloud (§19.4).
   * - All pages are collected before returning (Drive's `nextPageToken` loop lives inside the
   *   implementation); `cursor` is the token for "after everything returned here".
   * - The same file may appear once at most.
   */
  listChanges(cursor: string | null): Promise<ChangePage>
  /** The file's content and current props, or null when there is no such file. */
  read(name: string): Promise<RemoteFile | null>
  /**
   * Creates or replaces the file (content and props in one request, so they never disagree).
   * Returns the entry as stored. UNCONDITIONAL: Drive has no compare-and-swap, so two devices
   * may overwrite each other; the engine detects that afterwards from the version history
   * stored in recipe files.
   */
  write(name: string, body: RemoteBody, props: RemoteProps): Promise<RemoteEntry>
  /** Removes the file. Removing a missing file is not an error. */
  remove(name: string): Promise<void>
}

// ─── Errors. Every implementation must throw these, the engine reacts per type. ───

/** Generic failure (server error, bad response, quota): status "error", retried on next sync. */
export class StorageError extends Error {
  constructor(message = 'Storage failure', options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'StorageError'
  }
}

/** The token is dead or missing (HTTP 401): auth goes to `needs-refresh`, sync pauses. */
export class AuthRequiredError extends StorageError {
  constructor(message = 'Sign-in needs refreshing') {
    super(message)
    this.name = 'AuthRequiredError'
  }
}

/** No network: status "offline"; nothing is lost, `dirty` records wait. */
export class OfflineError extends StorageError {
  constructor(message = 'Offline') {
    super(message)
    this.name = 'OfflineError'
  }
}

/** Too many requests (HTTP 429 / 403 rateLimitExceeded): the engine pauses and retries. */
export class RateLimitError extends StorageError {
  /** The server's Retry-After in ms, when it gave one. */
  readonly retryAfterMs: number | null
  constructor(retryAfterMs: number | null = null) {
    super('Rate limited')
    this.name = 'RateLimitError'
    this.retryAfterMs = retryAfterMs
  }
}

// ─── File names ───

export const CATEGORIES_FILE = 'categories.json'
export const SETTINGS_FILE = 'settings.json'

export function recipeFileName(id: string): string {
  return `r-${id}.json`
}

export function imageFileName(id: string): string {
  return `i-${id}.webp`
}

export type ParsedName = { kind: RemoteKind; id: string }

/** Kind and id from a file name; null for files that are not ours. */
export function parseName(name: string): ParsedName | null {
  if (name === CATEGORIES_FILE) return { kind: 'categories', id: 'categories' }
  if (name === SETTINGS_FILE) return { kind: 'settings', id: 'settings' }
  let m = /^r-(.+)\.json$/.exec(name)
  if (m) return { kind: 'recipe', id: m[1] }
  m = /^i-(.+)\.webp$/.exec(name)
  if (m) return { kind: 'image', id: m[1] }
  return null
}
