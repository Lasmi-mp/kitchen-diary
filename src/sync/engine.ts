import type { Auth, AuthState } from '../auth/types'
import type { Recipe } from '../data/model'
import type { CategoriesRecord, LocalImage, LocalStore, RecipeHead, RecipeWrite, SettingsRecord } from './local'
import {
  HISTORY_LIMIT, bodyBytes, decodeCategories, decodeRecipe, decodeSettings, encodeRecipe, encodeSingle, recipeProps,
  sameRecipeContent, sameSingle,
} from './records'
import {
  AuthRequiredError, CATEGORIES_FILE, OfflineError, RateLimitError, SETTINGS_FILE, StorageError, imageFileName,
  parseName, recipeFileName, type RemoteFile, type RemoteProps, type RemoteStorage,
} from './storage'

// The synchronisation engine (architecture §5, §19.2, §19.4). One run, inside a cross-tab lock:
//
//   1. ownership check (account switch)
//   2. list remote changes since the saved cursor (full listing when there is none)
//   3. remote → local: every cloud version that is not simply an ancestor of what we have is
//      read; a descendant replaces the local record, anything written without seeing our
//      version is a conflict and both texts survive
//   4. local → remote: dirty records, and clean ones the cloud lost or reverted
//   5. categories and settings: last write wins
//   6. image uploads (dirty or missing in the cloud), cleanup of purged recipes' images
//   7. save the cursor (only if nothing in the listing was skipped)
//   8. image downloads, limited concurrency; failures are retried on the next run
//
// Every step is safe to repeat: a run that dies anywhere leaves local data consistent and the
// next run finishes the job. Local writes are conditional on `updated`, so the person can keep
// editing during a sync without their change being overwritten.
//
// Drive has no conditional writes, so two devices can overwrite each other's upload. That is
// detected afterwards: every recipe file carries the versions it descends from (`history`), and
// a device whose version is missing from the cloud's history knows it was overwritten unseen.

export type SyncStateName =
  | 'local-only' | 'synced' | 'syncing' | 'offline' | 'needs-refresh' | 'error' | 'account-conflict'

/** What would be lost by switching accounts: shown before the person agrees. */
export interface AccountConflict {
  /** Unsynced changes (dirty records). */
  pending: number
  /** Recipes on the device (tombstones not counted). */
  recipes: number
  /** Unsaved editor drafts. */
  drafts: number
}

export interface SyncStatus {
  state: SyncStateName
  /** Local changes not yet in the cloud (dirty records). */
  pending: number
  lastSyncedAt: number | null
  /** During 'syncing': planned operations so far and how many are done. */
  progress?: { done: number; total: number }
  /**
   * Machine-readable detail for the indicator, never shown as is:
   * 'restoring-remote' (cloud lost data, re-uploading from this device), 'rate-limited',
   * 'account-changed', 'timeout', or the error message for 'error'.
   */
  message?: string
  /** Present for 'account-conflict'. */
  accountConflict?: AccountConflict
}

export interface SyncResult {
  state: SyncStateName
  /** Recipes + categories + settings written to the cloud. */
  uploaded: number
  /** Recipes + categories + settings taken from the cloud. */
  downloaded: number
  /** Versions kept as new recipes because both sides changed without seeing each other. */
  conflictCopies: number
  /** The cloud lacked records this device had synced before (it was wiped): they were re-uploaded. */
  restoredRemote: boolean
  imagesUploaded: number
  imagesDownloaded: number
  /** Wanted images that could not be fetched this time (retried on the next run). */
  imagesFailed: number
  /** Something was skipped (changed meanwhile, file vanished or unreadable): the cursor was kept. */
  incomplete: boolean
  accountConflict?: AccountConflict
  error?: unknown
}

export type ConflictOrigin = 'this-device' | 'other-device'

/** Runs `fn` while holding the app-wide sync lock. */
export type SyncLock = <T>(fn: () => Promise<T>) => Promise<T>

export interface SyncEngineOptions {
  local: LocalStore
  storage: RemoteStorage
  auth: Auth
  /**
   * Title for a conflict copy, localized by the caller: "Борщ" → "Борщ (копія з цього пристрою)".
   * `origin` says whose text the copy holds: this device's edit that lost, or the other
   * device's edit that lost to a newer edit made here.
   */
  conflictTitle: (title: string, origin: ConflictOrigin) => string
  now?: () => number
  newId?: () => string
  /** Pause used between rate-limit retries (injectable for tests). */
  sleep?: (ms: number) => Promise<void>
  /** Retries of one call after RateLimitError before giving up (default 5). */
  maxRetries?: number
  /** Simultaneous image downloads (default 3). */
  imageConcurrency?: number
  /** A storage call that has not settled after this long counts as failed (default 60 s). */
  callTimeoutMs?: number
  /** Cross-tab lock (default: Web Locks `kd-sync` when available, otherwise none). */
  lock?: SyncLock
}

export interface SyncEngine {
  /** Runs a sync. A call during a run is coalesced into ONE follow-up run. Never rejects. */
  syncNow(): Promise<SyncResult>
  /**
   * After 'account-conflict', when the person accepted losing what is on the device (or saved
   * a backup): clears local data and syncs the new account.
   */
  switchAccount(): Promise<SyncResult>
  getStatus(): SyncStatus
  subscribe(listener: (s: SyncStatus) => void): () => void
  /** Recounts `pending` and re-reads `lastSyncedAt` without syncing (e.g. after a local edit). */
  refreshStatus(): Promise<SyncStatus>
  dispose(): void
}

const BACKOFF_BASE_MS = 1000
const BACKOFF_MAX_MS = 60_000
/** A server asking for a longer pause than this is not waited for (the run fails, next one retries). */
export const MAX_RETRY_AFTER_MS = 60_000
export const DEFAULT_CALL_TIMEOUT_MS = 60_000
export const SYNC_LOCK_NAME = 'kd-sync'

/** The signed-in account changed during a run: stop writing at once. */
class AccountChangedError extends Error {
  constructor() {
    super('account-changed')
    this.name = 'AccountChangedError'
  }
}

/** A storage call did not settle in time (hung network). */
export class CallTimeoutError extends StorageError {
  constructor() {
    super('timeout')
    this.name = 'CallTimeoutError'
  }
}

export const defaultSyncLock: SyncLock = (fn) => {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks
  // Two tabs must never sync, or clear the database for an account switch, at the same time.
  if (locks && typeof locks.request === 'function') return locks.request(SYNC_LOCK_NAME, () => fn())
  return fn()
}

function stateOutsideSync(a: AuthState): SyncStateName | null {
  if (a.status === 'disabled' || a.status === 'signed-out' || !a.user) return 'local-only'
  if (a.status === 'needs-refresh') return 'needs-refresh'
  return null
}

function errorState(err: unknown): SyncStateName {
  if (err instanceof AuthRequiredError) return 'needs-refresh'
  if (err instanceof OfflineError) return 'offline'
  return 'error'
}

function errorMessage(err: unknown): string | undefined {
  if (err instanceof AuthRequiredError || err instanceof OfflineError) return undefined
  if (err instanceof RateLimitError) return 'rate-limited'
  return err instanceof Error ? err.message : String(err)
}

function emptyResult(): SyncResult {
  return {
    state: 'synced', uploaded: 0, downloaded: 0, conflictCopies: 0, restoredRemote: false,
    imagesUploaded: 0, imagesDownloaded: 0, imagesFailed: 0, incomplete: false,
  }
}

/**
 * Versions the local record is known to descend from. A dirty edit descends from `base` (what
 * it was based on) and base's ancestors; a clean record IS `base`, so only its history counts.
 */
function ancestorsOf(h: Pick<RecipeHead, 'dirty' | 'base' | 'history' | 'updated'>): number[] {
  if (h.dirty && h.base !== null && h.base !== h.updated) return [h.base, ...h.history]
  return [...h.history]
}

function imageFromFile(id: string, file: RemoteFile, fallbackRecipeId: string): LocalImage {
  const p = file.entry.props
  return {
    id, recipeId: p?.recipeId ?? fallbackRecipeId, bytes: bodyBytes(file.body),
    mime: p?.mime ?? 'image/webp', width: p?.width ?? 0, height: p?.height ?? 0,
    updated: p?.updated ?? 0, dirty: false,
  }
}

type Single = 'categories' | 'settings'

export function createSyncEngine(options: SyncEngineOptions): SyncEngine {
  const { local, storage, auth, conflictTitle } = options
  const now = options.now ?? Date.now
  const newId = options.newId ?? (() => crypto.randomUUID())
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const maxRetries = options.maxRetries ?? 5
  const imageConcurrency = Math.max(1, options.imageConcurrency ?? 3)
  const callTimeoutMs = options.callTimeoutMs ?? DEFAULT_CALL_TIMEOUT_MS
  const lock = options.lock ?? defaultSyncLock

  let status: SyncStatus = { state: stateOutsideSync(auth.getState()) ?? 'synced', pending: 0, lastSyncedAt: null }
  const listeners = new Set<(s: SyncStatus) => void>()
  let running: Promise<SyncResult> | null = null
  let queued: Promise<SyncResult> | null = null
  let forceSwitch = false

  function setStatus(next: SyncStatus) {
    status = next
    for (const l of [...listeners]) {
      // A broken listener (UI code) must never break or stall synchronisation.
      try {
        l(status)
      } catch {
        // ignored on purpose
      }
    }
  }

  const unsubscribeAuth = auth.subscribe((a) => {
    // During a run the run itself decides the final state; outside a run, reflect sign-in changes at once.
    if (running) return
    const s = stateOutsideSync(a)
    if (s) setStatus({ state: s, pending: status.pending, lastSyncedAt: status.lastSyncedAt })
  })

  async function countPending(): Promise<number> {
    const [rh, ih, c, s] = await Promise.all([
      local.listRecipeHeads(), local.listImageHeads(), local.getCategories(), local.getSettings(),
    ])
    return rh.filter((h) => h.dirty).length + ih.filter((h) => h.dirty).length + (c?.dirty ? 1 : 0) + (s?.dirty ? 1 : 0)
  }

  /** Turns a call that never settles into an error, so a run can never hang forever. */
  function withDeadline<T>(p: Promise<T>): Promise<T> {
    if (!Number.isFinite(callTimeoutMs)) return p
    return new Promise<T>((resolve, reject) => {
      const t = setTimeout(() => reject(new CallTimeoutError()), callTimeoutMs)
      p.then(
        (v) => { clearTimeout(t); resolve(v) },
        (e: unknown) => { clearTimeout(t); reject(e) },
      )
    })
  }

  /** A storage call with a deadline and pause-and-retry on rate limiting (bounded). */
  async function call<T>(fn: () => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await withDeadline(fn())
      } catch (err) {
        if (!(err instanceof RateLimitError) || attempt >= maxRetries) throw err
        const backoff = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** attempt)
        await sleep(Math.min(MAX_RETRY_AFTER_MS, err.retryAfterMs ?? backoff))
      }
    }
  }

  // ─── account guard: every write checks that the run still belongs to the same person ───

  function guarded(userId: string): { L: LocalStore; S: RemoteStorage } {
    const check = () => {
      if (auth.getState().user?.id !== userId) throw new AccountChangedError()
    }
    const g = <A extends unknown[], R>(f: (...a: A) => Promise<R>) => async (...a: A): Promise<R> => {
      check()
      return f(...a)
    }
    const L: LocalStore = {
      listRecipeHeads: () => local.listRecipeHeads(),
      getRecipe: (id) => local.getRecipe(id),
      putRecipes: g((w) => local.putRecipes(w)),
      listImageHeads: () => local.listImageHeads(),
      getImage: (id) => local.getImage(id),
      putImage: g((i) => local.putImage(i)),
      deleteImages: g((ids) => local.deleteImages(ids)),
      getCategories: () => local.getCategories(),
      putCategories: g((rec, u) => local.putCategories(rec, u)),
      getSettings: () => local.getSettings(),
      putSettings: g((rec, u) => local.putSettings(rec, u)),
      markClean: g((m) => local.markClean(m)),
      countDrafts: () => local.countDrafts(),
      getSyncState: () => local.getSyncState(),
      setSyncState: g((s) => local.setSyncState(s)),
      clearAll: g(() => local.clearAll()),
    }
    const S: RemoteStorage = {
      listChanges: (c) => storage.listChanges(c),
      read: (n) => storage.read(n),
      write: g((n, b, p) => storage.write(n, b, p)),
      remove: g((n) => storage.remove(n)),
    }
    return { L, S }
  }

  // ─── one pass ───

  interface Ctx {
    r: SyncResult
    L: LocalStore
    S: RemoteStorage
  }

  /** Image ids still used by a recipe that is not purged: these are never deleted anywhere. */
  async function referencedImages(L: LocalStore): Promise<Set<string>> {
    const out = new Set<string>()
    for (const h of await L.listRecipeHeads()) if (!h.purged) for (const id of h.imageIds) out.add(id)
    return out
  }

  async function deleteLocalImagesOf(L: LocalStore, recipeId: string): Promise<string[]> {
    const keep = await referencedImages(L)
    const ids = (await L.listImageHeads()).filter((i) => i.recipeId === recipeId && !keep.has(i.id)).map((i) => i.id)
    if (ids.length) await L.deleteImages(ids)
    return ids
  }

  async function pass(ctx: Ctx): Promise<void> {
    const { r, L, S } = ctx
    const sync = await L.getSyncState()
    const heads0 = await L.listRecipeHeads()
    // Removing a tombstone's photos needs to know which photos the cloud has: a purge is rare
    // (30 days after a deletion), so a full listing then is cheap enough.
    const forceFull = sync.cursor === null || heads0.some((h) => h.dirty && h.purged)
    const page = await call(() => S.listChanges(forceFull ? null : sync.cursor))
    const full = forceFull || page.reset

    const remoteRecipes = new Map<string, RemoteProps>()
    const removedRecipes = new Set<string>()
    const remoteImages = new Map<string, RemoteProps>()
    const removedImages = new Set<string>()
    const single: Record<Single, RemoteProps | 'removed' | undefined> = { categories: undefined, settings: undefined }
    for (const e of page.entries) {
      const parsed = parseName(e.name)
      if (!parsed) continue
      if (e.removed) {
        if (parsed.kind === 'recipe') removedRecipes.add(parsed.id)
        else if (parsed.kind === 'image') removedImages.add(parsed.id)
        else single[parsed.kind] = 'removed'
        continue
      }
      const p = e.props
      // Files without usable props are ignored: comparing versions must not require downloads.
      if (!p || p.kind !== parsed.kind || typeof p.updated !== 'number') continue
      if (parsed.kind === 'recipe') remoteRecipes.set(parsed.id, p)
      else if (parsed.kind === 'image') remoteImages.set(parsed.id, p)
      else single[parsed.kind] = p
    }

    let cursorSafe = true
    let done = 0
    let total = 0
    const progress = (doneDelta: number, totalDelta = 0) => {
      done += doneDelta
      total += totalDelta
      setStatus({ ...status, state: 'syncing', progress: { done, total } })
    }

    // ── 3. remote → local ──
    // Not read: a cloud version that is an ancestor of the local one (step 4 uploads if
    // needed), and the very same version when the local copy is clean. Everything else is read.
    const headMap = new Map(heads0.map((h) => [h.id, h]))
    const pulls = [...remoteRecipes].filter(([id, p]) => {
      const L0 = headMap.get(id)
      if (!L0) return true
      if (p.updated === L0.updated) return L0.dirty
      return !ancestorsOf(L0).includes(p.updated)
    })
    const overwriteUnreadable = new Set<string>()
    progress(0, pulls.length)
    for (const [id, p] of pulls) {
      if (!(await pullRecipe(ctx, id, p, headMap.get(id) ?? null, overwriteUnreadable))) cursorSafe = false
      progress(1)
    }

    // ── 4. local → remote ──
    const toUpload: RecipeHead[] = []
    for (const h of await L.listRecipeHeads()) {
      const p = remoteRecipes.get(h.id)
      if (p) {
        if (overwriteUnreadable.has(h.id)) toUpload.push(h)
        else if (p.updated === h.updated) {
          // Resolved in step 3 unless it changed during this run: look again next time.
          if (h.dirty) cursorSafe = false
        } else if (ancestorsOf(h).includes(p.updated)) {
          // The cloud holds an ancestor: our edit goes up, or (clean) the cloud went back to an
          // older version of ours (e.g. a stale device restored it) and is repaired.
          toUpload.push(h)
        } else {
          // Not resolved in step 3 (skipped): never upload over an unseen version.
          cursorSafe = false
        }
        continue
      }
      const knownMissing = full || removedRecipes.has(h.id)
      if (h.dirty) toUpload.push(h)
      else if (knownMissing) {
        // A clean record was in the cloud once. A missing file is NOT a deletion (§5, §19.4).
        toUpload.push(h)
        r.restoredRemote = true
        setStatus({ ...status, message: 'restoring-remote' })
      }
    }
    progress(0, toUpload.length)
    for (const h of toUpload) {
      if (!(await pushRecipe(ctx, h, remoteImages))) cursorSafe = false
      progress(1)
    }

    // ── 5. categories and settings ──
    for (const kind of ['categories', 'settings'] as const) {
      if (!(await syncSingle(ctx, kind, single[kind], full))) cursorSafe = false
    }

    // ── 6. image uploads and cleanup ──
    const recipeHeads = await L.listRecipeHeads()
    const referenced = new Set(recipeHeads.filter((h) => !h.purged).flatMap((h) => h.imageIds))
    const purged = new Set(recipeHeads.filter((h) => h.purged).map((h) => h.id))
    let imageHeads = await L.listImageHeads()
    // A photo still used by a live recipe (e.g. a conflict copy sharing it) is never deleted.
    const orphans = new Set(imageHeads.filter((i) => purged.has(i.recipeId) && !referenced.has(i.id)).map((i) => i.id))
    if (orphans.size) {
      await L.deleteImages([...orphans])
      imageHeads = imageHeads.filter((i) => !orphans.has(i.id))
    }
    for (const [imgId, p] of remoteImages) {
      if (p.recipeId && purged.has(p.recipeId) && !referenced.has(imgId)) {
        await call(() => S.remove(imageFileName(imgId)))
        remoteImages.delete(imgId)
      }
    }
    for (const i of imageHeads) {
      const missing = full ? !remoteImages.has(i.id) : removedImages.has(i.id)
      if (!i.dirty && !missing) continue
      const img = await L.getImage(i.id)
      if (!img) continue
      await call(() => S.write(imageFileName(img.id), img.bytes, {
        kind: 'image', id: img.id, recipeId: img.recipeId, updated: img.updated,
        mime: img.mime, width: img.width, height: img.height,
      }))
      await L.markClean([{ kind: 'image', id: img.id, updated: img.updated }])
      r.imagesUploaded++
      if (!i.dirty) r.restoredRemote = true
    }

    // ── 7. cursor ──
    // Saved only when every listed change was applied; otherwise the same changes come again.
    if (cursorSafe) await L.setSyncState({ ...(await L.getSyncState()), cursor: page.cursor })
    r.incomplete = !cursorSafe

    // ── 8. image downloads ──
    const have = new Set(imageHeads.map((i) => i.id))
    const wanted = new Map<string, string>()
    for (const h of recipeHeads) {
      if (h.purged) continue
      for (const imgId of h.imageIds) if (!have.has(imgId) && !wanted.has(imgId)) wanted.set(imgId, h.id)
    }
    const queue = [...wanted].filter(([imgId]) => {
      // A full listing tells us the cloud lacks it (not uploaded yet by the other device): skip the request.
      if (full && !remoteImages.has(imgId)) {
        r.imagesFailed++
        return false
      }
      return true
    })
    progress(0, queue.length)
    let fatal: unknown = null
    let next = 0
    const worker = async () => {
      while (next < queue.length && fatal === null) {
        const [imgId, recipeId] = queue[next++]
        try {
          const file = await call(() => S.read(imageFileName(imgId)))
          if (!file) {
            r.imagesFailed++
          } else {
            await L.putImage(imageFromFile(imgId, file, recipeId))
            r.imagesDownloaded++
          }
        } catch (err) {
          // Lost token, network or account stops everything; any other failure only skips this photo.
          if (err instanceof AuthRequiredError || err instanceof OfflineError || err instanceof AccountChangedError) fatal = err
          else r.imagesFailed++
        }
        progress(1)
      }
    }
    await Promise.all(Array.from({ length: Math.min(imageConcurrency, queue.length) }, worker))
    if (fatal !== null) throw fatal

    await L.setSyncState({ ...(await L.getSyncState()), lastSyncedAt: now() })
  }

  /**
   * The cloud has a version that is not an ancestor of the local one (or there is no local one).
   * Returns false when something was skipped and the change must be looked at again.
   */
  async function pullRecipe(ctx: Ctx, id: string, p: RemoteProps, head: RecipeHead | null, overwriteUnreadable: Set<string>): Promise<boolean> {
    const { r, L } = ctx
    const file = await call(() => ctx.S.read(recipeFileName(id)))
    if (!file) return false
    const decoded = decodeRecipe(file.body, id)
    if (!decoded) {
      // A corrupt cloud file is replaced only by a version at least as new; an older local
      // version must not win just because the newer one is unreadable.
      if (head && head.updated >= p.updated) {
        overwriteUnreadable.add(id)
        return true
      }
      return false
    }
    const { recipe: remote, history: remoteHistory } = decoded
    const take = (ifUpdated: number | null): RecipeWrite =>
      ({ record: remote, ifUpdated, base: remote.updated, history: remoteHistory })

    if (!head) {
      if (!(await L.putRecipes([take(null)]))) return false
      if (remote.purged) await deleteLocalImagesOf(L, id)
      r.downloaded++
      return true
    }

    const mine = await L.getRecipe(id)
    if (!mine || mine.updated !== head.updated) return false

    if (remoteHistory.includes(mine.updated) || sameRecipeContent(mine, remote)) {
      // The cloud moved on from exactly our version (a normal update), or holds the same text.
      if (!(await L.putRecipes([take(mine.updated)]))) return false
      if (remote.purged) await deleteLocalImagesOf(L, id)
      if (remoteHistory.includes(mine.updated)) r.downloaded++
      return true
    }

    // The cloud version was written without seeing ours (offline edits on both sides, or one
    // upload overwriting another). Never lose text: last write wins the id, the loser is kept
    // as a new recipe when it carries live text (a losing deletion needs no copy).
    const live = (x: Recipe) => !x.deleted && !x.purged
    if (remote.updated >= mine.updated) {
      // Exact tie: the cloud wins, so every device decides alike.
      const copy = live(mine) ? await makeConflictCopy(ctx, mine, 'this-device') : null
      const writes: RecipeWrite[] = [take(mine.updated)]
      if (copy) writes.push({ record: copy.recipe, ifUpdated: null, base: null, history: [] })
      if (!(await L.putRecipes(writes))) {
        if (copy) await L.deleteImages(copy.newImageIds)
        return false
      }
      if (remote.purged) await deleteLocalImagesOf(L, id)
      r.downloaded++
      if (copy) r.conflictCopies++
      return true
    }

    // Ours is newer and keeps the id; it goes up again in step 4 (dirty even if it was clean:
    // the cloud lost it). The cloud's text is kept as a copy. `base` moves to the cloud version
    // in the same write, so a crash before the upload cannot produce a second copy.
    const copy = live(remote) ? await makeConflictCopy(ctx, remote, 'other-device') : null
    const writes: RecipeWrite[] = [
      { record: { ...mine, dirty: true }, ifUpdated: mine.updated, base: remote.updated, history: remoteHistory },
    ]
    if (copy) writes.push({ record: copy.recipe, ifUpdated: null, base: null, history: [] })
    if (!(await L.putRecipes(writes))) {
      if (copy) await L.deleteImages(copy.newImageIds)
      return false
    }
    if (copy) r.conflictCopies++
    return true
  }

  async function makeConflictCopy(ctx: Ctx, source: Recipe, origin: ConflictOrigin): Promise<{ recipe: Recipe; newImageIds: string[] }> {
    const { L, S } = ctx
    const copyId = newId()
    const t = now()
    // The copy gets its own photo ids, so purging the original can never take them. Photos not
    // downloaded yet are fetched now; if that fails the copy keeps the shared id, which is then
    // protected by the "still referenced" rule.
    const map = new Map<string, string>()
    const all = new Set(source.imageIds)
    if (source.coverImageId) all.add(source.coverImageId)
    for (const imgId of all) {
      let img = await L.getImage(imgId)
      if (!img) {
        try {
          const file = await call(() => S.read(imageFileName(imgId)))
          if (file) img = imageFromFile(imgId, file, source.id)
        } catch (err) {
          if (err instanceof AccountChangedError) throw err
          // keep the shared id
        }
      }
      if (!img) continue
      const nid = newId()
      await L.putImage({ ...img, id: nid, recipeId: copyId, updated: t, dirty: true })
      map.set(imgId, nid)
    }
    const recipe: Recipe = {
      ...source,
      id: copyId,
      title: conflictTitle(source.title, origin),
      imageIds: source.imageIds.map((i) => map.get(i) ?? i),
      coverImageId: source.coverImageId ? (map.get(source.coverImageId) ?? source.coverImageId) : null,
      created: t,
      updated: t,
      deleted: false,
      purged: false,
      dirty: true,
    }
    return { recipe, newImageIds: [...map.values()] }
  }

  async function pushRecipe(ctx: Ctx, h: RecipeHead, remoteImages: Map<string, RemoteProps>): Promise<boolean> {
    const { r, L, S } = ctx
    let rec = await L.getRecipe(h.id)
    if (!rec) return true
    // Bookkeeping is only changed by the engine, so `h.base`/`h.history` are still current even
    // if the person edited the record since the heads were listed.
    if (rec.dirty && h.base !== null && rec.updated <= h.base) {
      // A device with a slow clock wrote a version number not above the one it was based on;
      // it would lose to its own ancestor. Lift it just above.
      const bumped: Recipe = { ...rec, updated: h.base + 1 }
      if (!(await L.putRecipes([{ record: bumped, ifUpdated: rec.updated, base: h.base, history: h.history }]))) return false
      rec = bumped
    }
    const history = ancestorsOf({ dirty: rec.dirty, base: h.base, history: h.history, updated: rec.updated }).slice(0, HISTORY_LIMIT)
    if (rec.purged) {
      // Photos first, then the tombstone: a crash in between just repeats the removals next time.
      const keep = await referencedImages(L)
      const names = new Set<string>()
      for (const [imgId, p] of remoteImages) {
        if (p.recipeId === rec.id && !keep.has(imgId)) {
          names.add(imageFileName(imgId))
          remoteImages.delete(imgId)
        }
      }
      for (const imgId of await deleteLocalImagesOf(L, rec.id)) names.add(imageFileName(imgId))
      for (const name of names) await call(() => S.remove(name))
    }
    const upload = rec
    await call(() => S.write(recipeFileName(upload.id), encodeRecipe(upload, history), recipeProps(upload, history)))
    await L.markClean([{ kind: 'recipe', id: rec.id, updated: rec.updated, history }])
    r.uploaded++
    return true
  }

  async function syncSingle(ctx: Ctx, kind: Single, remote: RemoteProps | 'removed' | undefined, full: boolean): Promise<boolean> {
    const { r, L, S } = ctx
    const name = kind === 'categories' ? CATEGORIES_FILE : SETTINGS_FILE
    const get = (): Promise<CategoriesRecord | SettingsRecord | null> =>
      kind === 'categories' ? L.getCategories() : L.getSettings()
    const mine = await get()

    const upload = async (rec: CategoriesRecord | SettingsRecord) => {
      await call(() => S.write(name, encodeSingle(rec), { kind, id: kind, updated: rec.updated }))
      await L.markClean([{ kind, id: kind, updated: rec.updated }])
      r.uploaded++
    }

    if (remote && remote !== 'removed') {
      if (mine && remote.updated < mine.updated) {
        await upload(mine)
        return true
      }
      if (mine && remote.updated === mine.updated && !mine.dirty) return true
      const file = await call(() => S.read(name))
      if (!file) return false
      const theirs = kind === 'categories' ? decodeCategories(file.body) : decodeSettings(file.body)
      if (!theirs) {
        // Same rule as recipes: only a version at least as new replaces an unreadable file.
        if (mine && mine.updated >= remote.updated) {
          await upload(mine)
          return true
        }
        return false
      }
      if (mine && mine.dirty && theirs.updated === mine.updated && sameSingle(mine, theirs)) {
        await L.markClean([{ kind, id: kind, updated: mine.updated }])
        return true
      }
      // Last write wins; on an exact tie the cloud wins, so every device converges the same way.
      const ok = kind === 'categories'
        ? await L.putCategories(theirs as CategoriesRecord, mine ? mine.updated : null)
        : await L.putSettings(theirs as SettingsRecord, mine ? mine.updated : null)
      if (ok) r.downloaded++
      return ok
    }
    if (mine && (mine.dirty || full || remote === 'removed')) await upload(mine)
    return true
  }

  // ─── runs ───

  async function runLocked(force: boolean): Promise<SyncResult> {
    const r = emptyResult()
    const a = auth.getState()
    const outside = stateOutsideSync(a)
    if (outside) {
      r.state = outside
      return r
    }
    const userId = a.user!.id
    const { L, S } = guarded(userId)
    try {
      const pending = await countPending()
      let sync = await L.getSyncState()
      if (sync.ownerId !== userId) {
        if (sync.ownerId === null) {
          // Data gathered without sign-in belongs to the first person who signs in (§5).
          sync = { ownerId: userId, cursor: null, lastSyncedAt: null }
          await L.setSyncState(sync)
        } else {
          // Another person's data is on this device. That it is "safe in their cloud" is an
          // assumption (§19.4), so anything at all on the device needs the person's consent.
          const recipes = (await L.listRecipeHeads()).filter((h) => !h.purged).length
          const drafts = await L.countDrafts()
          if ((recipes > 0 || drafts > 0 || pending > 0) && !force) {
            r.state = 'account-conflict'
            r.accountConflict = { pending, recipes, drafts }
            return r
          }
          await L.clearAll()
          sync = { ownerId: userId, cursor: null, lastSyncedAt: null }
          await L.setSyncState(sync)
        }
      }
      setStatus({ state: 'syncing', pending: await countPending(), lastSyncedAt: sync.lastSyncedAt, progress: { done: 0, total: 0 } })
      await pass({ r, L, S })
      r.state = 'synced'
    } catch (err) {
      r.error = err
      r.state = errorState(err)
      // Only the token of the person this run was for: if somebody else signed in meanwhile
      // (another tab), their fresh token must not be thrown away.
      if (err instanceof AuthRequiredError && auth.getState().user?.id === userId) {
        try {
          auth.tokenRejected()
        } catch {
          // the state below still says needs-refresh
        }
      }
    }
    return r
  }

  async function runOnce(): Promise<SyncResult> {
    // Taken at the start: a switchAccount() during this run belongs to the follow-up run.
    const force = forceSwitch
    forceSwitch = false
    let r = await lock(() => runLocked(force))
    if (r.error instanceof AccountChangedError) {
      // Nothing more was written for the previous person. Start over once for whoever is signed in now.
      r = await lock(() => runLocked(false))
    }

    // The sign-in state at the END decides what the indicator shows (e.g. signed out mid-run).
    const outside = stateOutsideSync(auth.getState())
    if (outside && r.state !== 'account-conflict') r.state = outside
    const sync = await local.getSyncState().catch(() => null)
    const pending = await countPending().catch(() => status.pending)
    const next: SyncStatus = { state: r.state, pending, lastSyncedAt: sync?.lastSyncedAt ?? status.lastSyncedAt }
    if (r.accountConflict) next.accountConflict = r.accountConflict
    const message = r.state === 'error' ? errorMessage(r.error) : r.restoredRemote ? 'restoring-remote' : undefined
    if (message !== undefined) next.message = message
    setStatus(next)
    return r
  }

  function safeRun(): Promise<SyncResult> {
    return runOnce().catch((err: unknown) => {
      // Last line of defence: syncNow() promises never to reject.
      const r = emptyResult()
      r.state = 'error'
      r.error = err
      setStatus({ state: 'error', pending: status.pending, lastSyncedAt: status.lastSyncedAt, message: errorMessage(err) })
      return r
    })
  }

  function syncNow(): Promise<SyncResult> {
    if (!running) {
      const p = safeRun()
      running = p
      void p.then(() => {
        if (running === p) running = null
      })
      return p
    }
    if (!queued) {
      // Everything asked for during a run is served by ONE run that starts after it.
      const after = () => {
        queued = null
        return syncNow()
      }
      queued = running.then(after, after)
    }
    return queued
  }

  return {
    syncNow,
    switchAccount() {
      forceSwitch = true
      return syncNow()
    },
    getStatus: () => status,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    async refreshStatus() {
      const [pending, sync] = await Promise.all([countPending(), local.getSyncState()])
      const outside = stateOutsideSync(auth.getState())
      const state = running ? status.state : (outside ?? status.state)
      setStatus({ ...status, state, pending, lastSyncedAt: sync.lastSyncedAt })
      return status
    },
    dispose() {
      unsubscribeAuth()
      listeners.clear()
    },
  }
}
