import type { Auth } from '../auth/types'
import type { SyncEngine } from './engine'

// When to sync (§5 "Читання"): the cloud never pushes changes, so we ask on start, when the tab
// becomes visible again, when the network comes back, ~2 s after local edits, and every few
// minutes while the app is open. Only while signed in: with a dead token nothing is attempted
// (the engine would only fail) until the person refreshes the sign-in (§19.2).

export interface SchedulerTimers {
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
  setInterval(fn: () => void, ms: number): unknown
  clearInterval(handle: unknown): void
}

export interface SchedulerEvents {
  /** Calls back when the page becomes visible; returns the unsubscribe function. */
  onVisible(cb: () => void): () => void
  /** Calls back when the browser goes online; returns the unsubscribe function. */
  onOnline(cb: () => void): () => void
}

export interface SyncSchedulerOptions {
  engine: Pick<SyncEngine, 'syncNow'>
  auth: Pick<Auth, 'getState' | 'subscribe'>
  /** Periodic sync while open (default 5 min). */
  intervalMs?: number
  /** Quiet time after the last local change (default 2 s). */
  debounceMs?: number
  timers?: SchedulerTimers
  events?: SchedulerEvents
}

export interface SyncScheduler {
  start(): void
  stop(): void
  /** Call after every local change; syncs once the edits pause. */
  notifyLocalChange(): void
}

export const DEFAULT_SYNC_INTERVAL_MS = 5 * 60_000
export const DEFAULT_SYNC_DEBOUNCE_MS = 2000

const browserTimers: SchedulerTimers = {
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (h) => globalThis.clearTimeout(h as ReturnType<typeof setTimeout>),
  setInterval: (fn, ms) => globalThis.setInterval(fn, ms),
  clearInterval: (h) => globalThis.clearInterval(h as ReturnType<typeof setInterval>),
}

const browserEvents: SchedulerEvents = {
  onVisible(cb) {
    const handler = () => {
      if (document.visibilityState === 'visible') cb()
    }
    document.addEventListener('visibilitychange', handler)
    return () => document.removeEventListener('visibilitychange', handler)
  },
  onOnline(cb) {
    window.addEventListener('online', cb)
    return () => window.removeEventListener('online', cb)
  },
}

export function createSyncScheduler(options: SyncSchedulerOptions): SyncScheduler {
  const { engine, auth } = options
  const intervalMs = options.intervalMs ?? DEFAULT_SYNC_INTERVAL_MS
  const debounceMs = options.debounceMs ?? DEFAULT_SYNC_DEBOUNCE_MS
  const timers = options.timers ?? browserTimers
  const events = options.events ?? browserEvents

  let started = false
  let active = false
  let interval: unknown = null
  let debounce: unknown = null
  let cleanups: (() => void)[] = []

  function trigger() {
    if (!active) return
    // The engine coalesces overlapping requests into one follow-up run, so at most one runs.
    void engine.syncNow()
  }

  function activate() {
    if (active) return
    active = true
    trigger()
    interval = timers.setInterval(trigger, intervalMs)
  }

  function deactivate() {
    active = false
    if (interval !== null) timers.clearInterval(interval)
    if (debounce !== null) timers.clearTimeout(debounce)
    interval = null
    debounce = null
  }

  function follow() {
    if (auth.getState().status === 'signed-in') activate()
    else deactivate()
  }

  return {
    start() {
      if (started) return
      started = true
      cleanups = [auth.subscribe(follow), events.onVisible(trigger), events.onOnline(trigger)]
      follow()
    },
    stop() {
      started = false
      deactivate()
      for (const c of cleanups) c()
      cleanups = []
    },
    notifyLocalChange() {
      if (!active) return
      if (debounce !== null) timers.clearTimeout(debounce)
      debounce = timers.setTimeout(() => {
        debounce = null
        trigger()
      }, debounceMs)
    },
  }
}
