import type { Auth } from '../auth/types'
import {
  AuthRequiredError, OfflineError, RateLimitError, StorageError,
  type ChangePage, type RemoteBody, type RemoteEntry, type RemoteFile, type RemoteKind, type RemoteProps,
  type RemoteStorage,
} from './storage'

// The real cloud: the app's hidden folder (`appDataFolder`) in the person's own Google Drive.
// A thin translation of RemoteStorage to Drive API v3, written against docs/sync-adapters.md.
// The person's files are never visible to us: this folder is the only thing the token opens.

const API = 'https://www.googleapis.com/drive/v3'
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3'
const FILE_FIELDS = 'id,name,modifiedTime,appProperties'
const REQUEST_TIMEOUT_MS = 30_000
/** How many of our own removals are remembered to recognise them in the change feed. */
const GONE_LIMIT = 500
/** A full listing is forced this often, whatever the change feed says. */
const FULL_LISTING_EVERY_MS = 24 * 60 * 60_000
/** A same-name twin is only cleaned up when nobody has written to it for this long. */
const TWIN_QUIET_MS = 10 * 60_000

/** Every key `RemoteProps` can have: an update must clear the ones the new version lacks. */
const PROP_KEYS = ['kind', 'id', 'updated', 'deleted', 'purged', 'prev', 'recipeId', 'mime', 'width', 'height'] as const
const KINDS: ReadonlySet<string> = new Set<RemoteKind>(['recipe', 'image', 'categories', 'settings'])

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export interface DriveStorageOptions {
  fetch?: typeof fetch
  /** Where the fileId → name map is kept (default localStorage). null: memory only. */
  store?: Store | null
  online?: () => boolean
  timeoutMs?: number
  now?: () => number
}

interface DriveFile {
  id: string
  name?: string
  modifiedTime?: string
  appProperties?: Record<string, string>
  trashed?: boolean
}

/** What this device knows about the folder, per account. */
interface FileMap {
  /** true after a full listing: a name that is not here does not exist. */
  complete: boolean
  /** ms of the last full listing. */
  listedAt: number
  /** fileId → name of every file believed to exist. */
  files: Record<string, string>
  /** fileId → name of files known to be removed, oldest first. */
  gone: [id: string, name: string][]
}

export function driveMapKey(accountId: string): string {
  return `kd.drive.map.${accountId}`
}

// ─── Props ⇄ appProperties (strings only) ───

export function propsToApp(props: RemoteProps, clearMissing: boolean): Record<string, string | null> {
  const out: Record<string, string | null> = {}
  for (const key of PROP_KEYS) {
    const v = props[key]
    if (v === undefined) {
      if (clearMissing) out[key] = null
    } else {
      out[key] = String(v)
    }
  }
  return out
}

function num(v: string | undefined): number | undefined {
  if (v === undefined || v.trim() === '') return undefined
  const n = Number(v)
  return Number.isFinite(n) ? n : undefined
}

function bool(v: string | undefined): boolean | undefined {
  return v === 'true' ? true : v === 'false' ? false : undefined
}

/** null when a required property is missing or wrong: the engine then ignores the file. */
export function appToProps(app: Record<string, string> | undefined): RemoteProps | null {
  if (!app) return null
  const updated = num(app.updated)
  if (!KINDS.has(app.kind) || typeof app.id !== 'string' || app.id === '' || updated === undefined) return null
  const props: RemoteProps = { kind: app.kind as RemoteKind, id: app.id, updated }
  const deleted = bool(app.deleted)
  const purged = bool(app.purged)
  const prev = num(app.prev)
  const width = num(app.width)
  const height = num(app.height)
  if (deleted !== undefined) props.deleted = deleted
  if (purged !== undefined) props.purged = purged
  if (prev !== undefined) props.prev = prev
  if (typeof app.recipeId === 'string') props.recipeId = app.recipeId
  if (typeof app.mime === 'string') props.mime = app.mime
  if (width !== undefined) props.width = width
  if (height !== undefined) props.height = height
  return props
}

function entryOf(name: string, file: DriveFile): RemoteEntry {
  return { name, props: appToProps(file.appProperties), removed: false }
}

/** Which of two files with one name stands: higher `updated`, then later change, then id. */
function beats(a: DriveFile, b: DriveFile): boolean {
  const ua = appToProps(a.appProperties)?.updated ?? -1
  const ub = appToProps(b.appProperties)?.updated ?? -1
  if (ua !== ub) return ua > ub
  const ta = a.modifiedTime ?? ''
  const tb = b.modifiedTime ?? ''
  if (ta !== tb) return ta > tb
  return a.id > b.id
}

function isJsonName(name: string): boolean {
  return name.endsWith('.json')
}

/** A refusal by Drive with its HTTP status. */
class DriveError extends StorageError {
  readonly status: number
  constructor(status: number, detail: string) {
    super(`Drive ${status}${detail}`)
    this.name = 'StorageError'
    this.status = status
  }
}
const isNotFound = (e: unknown): boolean => e instanceof DriveError && e.status === 404
/** Thrown inside this module only: the change token is no good, list everything instead. */
class BadCursor extends Error {}

export function createDriveStorage(auth: Pick<Auth, 'getToken' | 'getState'>, options: DriveStorageOptions = {}): RemoteStorage {
  const doFetch: typeof fetch = options.fetch ?? ((input, init) => fetch(input, init))
  const store: Store | null = options.store !== undefined ? options.store : defaultStore()
  const online = options.online ?? (() => typeof navigator === 'undefined' || navigator.onLine !== false)
  const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS
  const now = options.now ?? (() => Date.now())

  let cachedFor: string | null = null
  let cached: FileMap | null = null

  function defaultStore(): Store | null {
    try {
      return typeof localStorage === 'undefined' ? null : localStorage
    } catch {
      return null
    }
  }

  // Another tab changed the map: read it again on the next call instead of overwriting it.
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('storage', (e) => {
      if (e.key === null || (cachedFor !== null && e.key === driveMapKey(cachedFor))) cached = null
    })
  }

  /** One map per account: one person's token is never used with another person's file ids. */
  function account(): string {
    const id = auth.getState().user?.id
    if (!id) throw new AuthRequiredError()
    return id
  }

  function mapOf(accountId: string): FileMap {
    if (cached && cachedFor === accountId) return cached
    let map: FileMap = { complete: false, listedAt: 0, files: {}, gone: [] }
    try {
      const raw = store?.getItem(driveMapKey(accountId))
      const p = raw ? (JSON.parse(raw) as Partial<FileMap>) : null
      if (p && typeof p.files === 'object' && p.files !== null && Array.isArray(p.gone)) {
        map = { complete: p.complete === true, listedAt: typeof p.listedAt === 'number' ? p.listedAt : 0, files: { ...p.files }, gone: p.gone.filter((g) => Array.isArray(g) && g.length === 2) }
      }
    } catch {
      // An unreadable map is an unknown folder: names are looked up and the next listing is full.
    }
    cachedFor = accountId
    cached = map
    return map
  }

  function persist(accountId: string, map: FileMap) {
    // The person changed while a request was on its way: what was learnt belongs to nobody now.
    if (auth.getState().user?.id !== accountId) {
      cached = null
      throw new AuthRequiredError()
    }
    cachedFor = accountId
    cached = map
    try {
      store?.setItem(driveMapKey(accountId), JSON.stringify(map))
    } catch {
      // Could not be saved (storage full): after a reload it must not be trusted as complete.
      try {
        store?.removeItem(driveMapKey(accountId))
      } catch {
        // Then there is nothing stale to trust either.
      }
    }
  }

  function idOf(map: FileMap, name: string): string | null {
    for (const id in map.files) if (map.files[id] === name) return id
    return null
  }

  function forget(map: FileMap, id: string) {
    const name = map.files[id]
    if (name === undefined) return
    delete map.files[id]
    map.gone = map.gone.filter(([g]) => g !== id)
    map.gone.push([id, name])
    if (map.gone.length > GONE_LIMIT) map.gone.splice(0, map.gone.length - GONE_LIMIT)
  }

  function learn(map: FileMap, id: string, name: string) {
    map.files[id] = name
    map.gone = map.gone.filter(([g]) => g !== id)
  }

  // ─── One request ───

  async function request(accountId: string, url: string, init: RequestInit = {}): Promise<Response> {
    const token = await auth.getToken()
    if (token === null) throw new AuthRequiredError()
    // The token is whoever is signed in NOW. If that is no longer the person this call was
    // started for, nothing may be sent: one person's recipes must never land in another's Drive.
    if (auth.getState().user?.id !== accountId) throw new AuthRequiredError()
    if (!online()) throw new OfflineError()
    const abort = new AbortController()
    const timer = setTimeout(() => abort.abort(), timeoutMs)
    let res: Response
    try {
      res = await doFetch(url, {
        ...init,
        headers: { ...(init.headers as Record<string, string> | undefined), Authorization: `Bearer ${token}` },
        signal: abort.signal,
      })
    } catch {
      // Network down, DNS, a hung connection cut by the timer: all "no connection".
      throw new OfflineError()
    } finally {
      clearTimeout(timer)
    }
    if (res.ok) return res
    if (res.status === 401) throw new AuthRequiredError()
    const retryAfter = Number(res.headers.get('Retry-After'))
    const retryMs = res.headers.get('Retry-After') !== null && Number.isFinite(retryAfter) ? retryAfter * 1000 : null
    if (res.status === 429) throw new RateLimitError(retryMs)
    let reason = ''
    let message = ''
    try {
      const body = (await res.json()) as { error?: { message?: string; errors?: { reason?: string }[] } }
      reason = body.error?.errors?.[0]?.reason ?? ''
      message = body.error?.message ?? ''
    } catch {
      // No readable explanation; the status alone decides.
    }
    if (res.status === 403 && (reason === 'rateLimitExceeded' || reason === 'userRateLimitExceeded')) {
      throw new RateLimitError(retryMs)
    }
    throw new DriveError(res.status, `${reason ? ` ${reason}` : ''}${message ? `: ${message}` : ''}`)
  }

  async function json<T>(accountId: string, url: string, init?: RequestInit): Promise<T> {
    const res = await request(accountId, url, init)
    try {
      return (await res.json()) as T
    } catch (cause) {
      throw new StorageError('Drive sent an unreadable answer', { cause })
    }
  }

  function query(params: Record<string, string>): string {
    return new URLSearchParams(params).toString()
  }

  // ─── Listings ───

  async function startToken(accountId: string): Promise<string> {
    const r = await json<{ startPageToken?: string }>(accountId, `${API}/changes/startPageToken?${query({ fields: 'startPageToken' })}`)
    if (!r.startPageToken) throw new StorageError('Drive gave no change token')
    return r.startPageToken
  }

  async function listFiles(accountId: string, name?: string): Promise<DriveFile[]> {
    // Trashed files are not files; a lookup by name escapes the name for Drive's query language.
    const q = name === undefined
      ? 'trashed = false'
      : `name = '${name.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}' and trashed = false`
    const out: DriveFile[] = []
    let pageToken: string | undefined
    do {
      const r = await json<{ files?: DriveFile[]; nextPageToken?: string }>(accountId, `${API}/files?${query({
        spaces: 'appDataFolder',
        pageSize: '1000',
        fields: `nextPageToken,files(${FILE_FIELDS})`,
        q,
        ...(pageToken ? { pageToken } : {}),
      })}`)
      out.push(...(r.files ?? []))
      pageToken = r.nextPageToken
    } while (pageToken)
    return out
  }

  async function fullListing(accountId: string): Promise<ChangePage> {
    // The token first: whatever is written during the listing then simply comes again.
    const cursor = await startToken(accountId)
    const files = await listFiles(accountId)
    const winners = new Map<string, DriveFile>()
    const losers: DriveFile[] = []
    for (const f of files) {
      if (typeof f.id !== 'string' || typeof f.name !== 'string') continue
      const held = winners.get(f.name)
      if (!held) winners.set(f.name, f)
      else if (beats(f, held)) {
        losers.push(held)
        winners.set(f.name, f)
      } else losers.push(f)
    }
    const old = mapOf(accountId)
    const map: FileMap = { complete: true, listedAt: now(), files: {}, gone: old.gone }
    for (const [name, f] of winners) map.files[f.id] = name
    persist(accountId, map)
    // Same-name leftovers of two devices creating one file at once: the older ones lost anyway.
    for (const f of losers) {
      // A twin somebody wrote to a moment ago may be another device's newest version in flight:
      // leave it for a later listing, when the engine has had time to merge it.
      const changed = Date.parse(f.modifiedTime ?? '')
      if (!Number.isFinite(changed) || now() - changed < TWIN_QUIET_MS) continue
      try {
        await request(accountId, `${API}/files/${encodeURIComponent(f.id)}`, { method: 'DELETE' })
        map.gone.push([f.id, f.name!])
      } catch (e) {
        if (e instanceof AuthRequiredError) throw e
        // Not now then; the next full listing meets it again.
      }
    }
    if (losers.length > 0) {
      if (map.gone.length > GONE_LIMIT) map.gone.splice(0, map.gone.length - GONE_LIMIT)
      persist(accountId, map)
    }
    return { entries: [...winners].map(([name, f]) => entryOf(name, f)), cursor, reset: true }
  }

  interface Change {
    fileId?: string
    removed?: boolean
    file?: DriveFile
  }

  async function incremental(accountId: string, cursor: string): Promise<ChangePage | null> {
    const changes: Change[] = []
    let pageToken: string | undefined = cursor
    let next: string | undefined
    while (pageToken) {
      let r: { changes?: Change[]; nextPageToken?: string; newStartPageToken?: string }
      try {
        r = await json(accountId, `${API}/changes?${query({
          pageToken,
          spaces: 'appDataFolder',
          includeRemoved: 'true',
          pageSize: '1000',
          fields: `nextPageToken,newStartPageToken,changes(fileId,removed,file(${FILE_FIELDS},trashed))`,
        })}`)
      } catch (e) {
        // An expired or foreign token is answered with 400/404/410: list everything instead.
        if (e instanceof DriveError && [400, 404, 410].includes(e.status)) throw new BadCursor()
        throw e
      }
      changes.push(...(r.changes ?? []))
      pageToken = r.nextPageToken
      next = r.newStartPageToken ?? next
    }
    if (!next) throw new BadCursor()

    // The feed is chronological: the last word about a file is the one that counts.
    const last = new Map<string, Change>()
    for (const c of changes) if (typeof c.fileId === 'string') last.set(c.fileId, c)

    const base = mapOf(accountId)
    if (!base.complete) return null
    const map: FileMap = { complete: true, listedAt: base.listedAt, files: { ...base.files }, gone: [...base.gone] }
    const entries = new Map<string, RemoteEntry>()
    const removedNames = new Set<string>()

    const isGone = (c: Change) => c.removed === true || c.file?.trashed === true || !c.file
    // Removals first, so a name freed and taken again within one feed is not seen as a twin.
    for (const [id, c] of last) {
      if (!isGone(c)) continue
      if (map.files[id] !== undefined) {
        removedNames.add(map.files[id])
        forget(map, id)
        continue
      }
      const name = map.gone.find(([g]) => g === id)?.[1]
      // A removal we cannot name: removals are not reliable any more.
      if (name === undefined) return null
      // A removal we already knew of (our own, a twin we cleaned up, a replayed feed): it only
      // matters when nothing carries the name now.
      if (idOf(map, name) === null) removedNames.add(name)
    }
    for (const [id, c] of last) {
      if (isGone(c)) continue
      const name = c.file!.name
      if (typeof name !== 'string') return null
      const holder = idOf(map, name)
      // A second file under a name we already hold: only a full listing can pick the winner.
      if (holder !== null && holder !== id) return null
      const before = map.files[id]
      if (before !== undefined && before !== name) removedNames.add(before)
      learn(map, id, name)
      entries.set(name, entryOf(name, c.file!))
    }
    for (const name of removedNames) {
      if (entries.has(name)) continue
      // Removed, but another file still carries the name: without its props, list everything.
      if (idOf(map, name) !== null) return null
      entries.set(name, { name, props: null, removed: true })
    }
    persist(accountId, map)
    return { entries: [...entries.values()], cursor: next, reset: false }
  }

  // ─── Finding one file ───

  async function resolve(accountId: string, name: string): Promise<string | null> {
    const map = mapOf(accountId)
    const known = idOf(map, name)
    if (known !== null || map.complete) return known
    // The map was lost: ask Drive rather than create a second file with the same name.
    const found = await listFiles(accountId, name)
    let best: DriveFile | null = null
    for (const f of found) if (typeof f.id === 'string' && f.name === name && (!best || beats(f, best))) best = f
    if (!best) return null
    const fresh = mapOf(accountId)
    learn(fresh, best.id, name)
    persist(accountId, fresh)
    return best.id
  }

  function dropId(accountId: string, id: string) {
    const map = mapOf(accountId)
    forget(map, id)
    persist(accountId, map)
  }

  function multipart(metadata: unknown, body: RemoteBody, mime: string): { body: Blob; type: string } {
    const boundary = `kd${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`
    const blob = new Blob([
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`,
      JSON.stringify(metadata),
      `\r\n--${boundary}\r\nContent-Type: ${mime}\r\n\r\n`,
      typeof body === 'string' ? body : (body.slice() as Uint8Array<ArrayBuffer>),
      `\r\n--${boundary}--`,
    ])
    return { body: blob, type: `multipart/related; boundary=${boundary}` }
  }

  return {
    async listChanges(cursor) {
      const accountId = account()
      // Another tab may have changed the map since this one last looked.
      cached = null
      const known = mapOf(accountId)
      // Once a day everything is listed anyway: if the folder was emptied in a way the change
      // feed did not report, the engine learns it and fills the folder again (§19.4).
      if (cursor !== null && known.complete && now() - known.listedAt < FULL_LISTING_EVERY_MS) {
        try {
          const page = await incremental(accountId, cursor)
          if (page) return page
        } catch (e) {
          if (!(e instanceof BadCursor)) throw e
        }
      }
      return fullListing(accountId)
    },

    async read(name): Promise<RemoteFile | null> {
      const accountId = account()
      const id = await resolve(accountId, name)
      if (id === null) return null
      const at = `${API}/files/${encodeURIComponent(id)}`
      try {
        const [meta, content] = await Promise.all([
          json<DriveFile>(accountId, `${at}?${query({ fields: `${FILE_FIELDS},trashed` })}`),
          request(accountId, `${at}?alt=media`),
        ])
        if (meta.trashed === true) return null
        let body: RemoteBody
        try {
          body = isJsonName(name) ? await content.text() : new Uint8Array(await content.arrayBuffer())
        } catch {
          throw new OfflineError()
        }
        return { body, entry: entryOf(name, meta) }
      } catch (e) {
        if (!isNotFound(e)) throw e
        dropId(accountId, id)
        return null
      }
    },

    async write(name, body, props): Promise<RemoteEntry> {
      const accountId = account()
      const mime = isJsonName(name) ? 'application/json' : props.mime ?? 'image/webp'
      const fields = query({ uploadType: 'multipart', fields: FILE_FIELDS })
      const id = await resolve(accountId, name)
      if (id !== null) {
        const part = multipart({ name, mimeType: mime, appProperties: propsToApp(props, true) }, body, mime)
        try {
          await request(accountId, `${UPLOAD}/files/${encodeURIComponent(id)}?${fields}`, {
            method: 'PATCH', headers: { 'Content-Type': part.type }, body: part.body,
          })
          return { name, props: { ...props }, removed: false }
        } catch (e) {
          if (!isNotFound(e)) throw e
          // Another device removed it meanwhile: the write still has to land, as a new file.
          dropId(accountId, id)
        }
      }
      const part = multipart(
        { name, mimeType: mime, parents: ['appDataFolder'], appProperties: propsToApp(props, false) }, body, mime,
      )
      const created = await json<DriveFile>(accountId, `${UPLOAD}/files?${fields}`, {
        method: 'POST', headers: { 'Content-Type': part.type }, body: part.body,
      })
      if (typeof created.id !== 'string') throw new StorageError('Drive created a file without an id')
      const map = mapOf(accountId)
      learn(map, created.id, name)
      persist(accountId, map)
      return { name, props: { ...props }, removed: false }
    },

    async remove(name) {
      const accountId = account()
      const id = await resolve(accountId, name)
      if (id === null) return
      try {
        await request(accountId, `${API}/files/${encodeURIComponent(id)}`, { method: 'DELETE' })
      } catch (e) {
        if (!isNotFound(e)) throw e
      }
      dropId(accountId, id)
    },
  }
}
