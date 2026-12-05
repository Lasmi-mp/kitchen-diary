import {
  AuthRequiredError, OfflineError, RateLimitError, StorageError,
  type ChangePage, type RemoteBody, type RemoteEntry, type RemoteFile, type RemoteProps, type RemoteStorage,
} from './storage'
import type { KeyValueStore } from '../auth/emulated'

// An in-memory RemoteStorage: the cloud for tests and for the `?emu=` mode. It behaves like the
// contract in storage.ts (cursors, removals, full listing after a wipe) and can be told to fail,
// so every error path of the engine can be exercised without a network.

export type StorageOp = 'listChanges' | 'read' | 'write' | 'remove'
export type FailureKind = 'offline' | 'auth' | 'rate-limit' | 'error'

export interface FailOptions {
  /** How many calls fail (default 1). */
  times?: number
  /** Only calls of this operation fail. */
  op?: StorageOp
  /** For 'rate-limit': the Retry-After the "server" sends. */
  retryAfterMs?: number | null
  /**
   * true: the operation takes effect and THEN the call fails — like a response lost on the
   * way back. Default false: fails before doing anything.
   */
  afterEffect?: boolean
}

export interface MemoryStorage extends RemoteStorage {
  /** The next matching calls fail. */
  failNext(kind: FailureKind, options?: FailOptions): void
  /** The n-th call from now (1 = the very next one) fails, whatever its operation. */
  failAtCall(n: number, kind?: FailureKind, options?: Pick<FailOptions, 'afterEffect' | 'retryAfterMs'>): void
  clearFailures(): void
  /**
   * The person deleted the app's hidden data (§5, §19.4). By default this also invalidates every
   * cursor (the folder is "recreated"), so devices get a full listing. With
   * `reportRemovals: true` the cursors stay valid and the removals appear in incremental
   * listings instead — the other path a real cloud may take.
   */
  wipe(options?: { reportRemovals?: boolean }): void
  /** Calls per operation since creation (or the last `resetCounts`). */
  readonly calls: Record<StorageOp, number>
  totalCalls(): number
  /** Highest number of simultaneous `read` calls seen (concurrency checks). */
  maxConcurrentReads(): number
  resetCounts(): void
  /** Copy of every stored file. */
  files(): Map<string, { body: RemoteBody; props: RemoteProps }>
}

export interface MemoryStorageOptions {
  /** Awaited inside every call before its effect, e.g. to make calls overlap in tests. */
  delay?: () => Promise<void>
}

interface FileRec {
  body: RemoteBody
  props: RemoteProps
  seq: number
}

interface State {
  generation: number
  seq: number
  files: Map<string, FileRec>
  /** name → seq of its removal (for incremental listings) */
  removed: Map<string, number>
}

interface Backend {
  load(): State
  save(state: State): void
}

interface Rule {
  kind: FailureKind
  op: StorageOp | null
  atCall: number | null
  times: number
  afterEffect: boolean
  retryAfterMs: number | null
}

function copyBody(b: RemoteBody): RemoteBody {
  return typeof b === 'string' ? b : b.slice()
}

function makeError(rule: Rule): Error {
  switch (rule.kind) {
    case 'offline': return new OfflineError()
    case 'auth': return new AuthRequiredError()
    case 'rate-limit': return new RateLimitError(rule.retryAfterMs)
    default: return new StorageError('Injected failure')
  }
}

function emptyState(): State {
  return { generation: 1, seq: 0, files: new Map(), removed: new Map() }
}

function createWithBackend(backend: Backend, options: MemoryStorageOptions = {}): MemoryStorage {
  const calls: Record<StorageOp, number> = { listChanges: 0, read: 0, write: 0, remove: 0 }
  let total = 0
  let rules: Rule[] = []
  let readsInFlight = 0
  let maxReads = 0

  // Every operation goes through here: counting, failure injection, optional delay.
  async function run<T>(op: StorageOp, effect: (s: State) => T): Promise<T> {
    calls[op]++
    total++
    const callNo = total
    const rule = rules.find((r) => (r.op === null || r.op === op) && (r.atCall === null || r.atCall === callNo))
    if (rule) {
      rule.times--
      if (rule.times <= 0) rules = rules.filter((r) => r !== rule)
    }
    if (rule && !rule.afterEffect) throw makeError(rule)
    if (op === 'read') {
      readsInFlight++
      maxReads = Math.max(maxReads, readsInFlight)
    }
    try {
      if (options.delay) await options.delay()
      // Load per call: the persisted variant then sees writes made by another tab meanwhile.
      const state = backend.load()
      const out = effect(state)
      if (op === 'write' || op === 'remove') backend.save(state)
      if (rule) throw makeError(rule)
      return out
    } finally {
      if (op === 'read') readsInFlight--
    }
  }

  function entryOf(name: string, f: FileRec): RemoteEntry {
    return { name, props: { ...f.props }, removed: false }
  }

  return {
    listChanges(cursor) {
      return run('listChanges', (s): ChangePage => {
        const next = `${s.generation}.${s.seq}`
        const m = cursor === null ? null : /^(\d+)\.(\d+)$/.exec(cursor)
        const since = m && Number(m[1]) === s.generation ? Number(m[2]) : null
        if (since === null || since > s.seq) {
          // Unknown, foreign or expired cursor: the contract says full listing.
          return { entries: [...s.files].map(([n, f]) => entryOf(n, f)), cursor: next, reset: true }
        }
        const entries: RemoteEntry[] = []
        for (const [n, f] of s.files) if (f.seq > since) entries.push(entryOf(n, f))
        for (const [n, at] of s.removed) {
          if (at > since && !s.files.has(n)) entries.push({ name: n, props: null, removed: true })
        }
        return { entries, cursor: next, reset: false }
      })
    },
    read(name) {
      return run('read', (s): RemoteFile | null => {
        const f = s.files.get(name)
        return f ? { body: copyBody(f.body), entry: entryOf(name, f) } : null
      })
    },
    write(name, body, props) {
      return run('write', (s) => {
        s.seq++
        const f: FileRec = { body: copyBody(body), props: { ...props }, seq: s.seq }
        s.files.set(name, f)
        s.removed.delete(name)
        return entryOf(name, f)
      })
    },
    remove(name) {
      return run('remove', (s) => {
        if (!s.files.has(name)) return
        s.seq++
        s.files.delete(name)
        s.removed.set(name, s.seq)
      })
    },
    failNext(kind, o = {}) {
      rules.push({
        kind, op: o.op ?? null, atCall: null, times: o.times ?? 1,
        afterEffect: o.afterEffect ?? false, retryAfterMs: o.retryAfterMs ?? null,
      })
    },
    failAtCall(n, kind = 'error', o = {}) {
      rules.push({
        kind, op: null, atCall: total + n, times: 1,
        afterEffect: o.afterEffect ?? false, retryAfterMs: o.retryAfterMs ?? null,
      })
    },
    clearFailures() {
      rules = []
    },
    wipe(o = {}) {
      const s = backend.load()
      if (o.reportRemovals) {
        for (const name of s.files.keys()) {
          s.seq++
          s.removed.set(name, s.seq)
        }
        s.files.clear()
      } else {
        s.generation++
        s.files.clear()
        s.removed.clear()
      }
      backend.save(s)
    },
    calls,
    totalCalls: () => total,
    maxConcurrentReads: () => maxReads,
    resetCounts() {
      for (const k of Object.keys(calls) as StorageOp[]) calls[k] = 0
      total = 0
      maxReads = 0
    },
    files() {
      const out = new Map<string, { body: RemoteBody; props: RemoteProps }>()
      for (const [n, f] of backend.load().files) out.set(n, { body: copyBody(f.body), props: { ...f.props } })
      return out
    },
  }
}

export function createMemoryStorage(options?: MemoryStorageOptions): MemoryStorage {
  const state = emptyState()
  return createWithBackend({ load: () => state, save: () => {} }, options)
}

// ─── Persisted variant for `?emu=<name>`: one "drive" per emulated person in localStorage, so two
// tabs (or a reload) of the same origin see the same cloud. ───

/** localStorage keeps ~5 MB per origin; stay well below so the app's own keys still fit. */
export const DEFAULT_EMU_DRIVE_LIMIT = 3_000_000

export function emulatedDriveKey(name: string): string {
  return `kd.emu.drive.${name}`
}

type SavedBody = string | { b64: string }

interface SavedState {
  generation: number
  seq: number
  files: [string, { body: SavedBody; props: RemoteProps; seq: number }][]
  removed: [string, number][]
}

export function bytesToBase64(bytes: Uint8Array): string {
  let s = ''
  // Chunked: String.fromCharCode with a huge spread overflows the call stack.
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

export function base64ToBytes(b64: string): Uint8Array {
  const s = atob(b64)
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}

export function createPersistentMemoryStorage(
  name: string,
  store: KeyValueStore,
  options: MemoryStorageOptions & { maxBytes?: number } = {},
): MemoryStorage {
  const key = emulatedDriveKey(name)
  const maxBytes = options.maxBytes ?? DEFAULT_EMU_DRIVE_LIMIT

  const backend: Backend = {
    load() {
      const raw = store.getItem(key)
      if (!raw) return emptyState()
      try {
        const saved = JSON.parse(raw) as SavedState
        return {
          generation: saved.generation,
          seq: saved.seq,
          files: new Map(saved.files.map(([n, f]) => [n, {
            body: typeof f.body === 'string' ? f.body : base64ToBytes(f.body.b64),
            props: f.props,
            seq: f.seq,
          }])),
          removed: new Map(saved.removed),
        }
      } catch {
        // A corrupt emulated drive behaves like a wiped one: exactly the case the engine must survive.
        return { ...emptyState(), generation: Date.now() }
      }
    },
    save(state) {
      const saved: SavedState = {
        generation: state.generation,
        seq: state.seq,
        files: [...state.files].map(([n, f]) => [n, {
          body: typeof f.body === 'string' ? f.body : { b64: bytesToBase64(f.body) },
          props: f.props,
          seq: f.seq,
        }]),
        removed: [...state.removed],
      }
      const json = JSON.stringify(saved)
      // Size guard: refuse like a full quota instead of breaking the page's localStorage.
      if (json.length > maxBytes) throw new StorageError('Emulated drive is full')
      try {
        store.setItem(key, json)
      } catch (err) {
        throw new StorageError('Emulated drive could not be saved', { cause: err })
      }
    },
  }
  return createWithBackend(backend, options)
}
