// Wires the sync engine to the running app (architecture §5, §19.1): one auth, one storage, one
// engine and one scheduler for the page. Screens see only this file's small surface.
//
// The storage is the person's Google Drive, or the emulated one of `?emu=<name>` on the
// developer's machine. Which sign-in is used is decided in `auth/index.ts`.
import { useEffect, useSyncExternalStore } from 'react'
import { createAuth, emulatedUserName, type Auth, type AuthState } from '../auth'
import { getDatabase, onLocalChange, reloadLibrary, useStorageStatus } from '../data/library'
import { refreshImageUrl } from '../data/image-url'
import { t } from '../i18n'
import { createSyncEngine, type SyncEngine, type SyncStatus } from './engine'
import { createDriveStorage } from './drive-storage'
import { createIdbLocalStore } from './idb-local'
import { createPersistentMemoryStorage } from './memory-storage'
import { createSyncScheduler, type SyncScheduler } from './scheduler'
import type { RemoteStorage } from './storage'

const LOCAL_ONLY: SyncStatus = { state: 'local-only', pending: 0, lastSyncedAt: null }
const SIGNED_OUT: AuthState = { status: 'disabled', user: null }

let auth: Auth | null = null
let engine: SyncEngine | null = null
let scheduler: SyncScheduler | null = null
let status: SyncStatus = LOCAL_ONLY
let authState: AuthState = SIGNED_OUT
let cleanups: (() => void)[] = []
/** The database the running engine was built on (null while sync is off). */
let startedOn: unknown = null
const listeners = new Set<() => void>()

function emit() {
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The storage of the signed-in person, or null when this build has no cloud to talk to. */
function createStorage(loc: Location, currentAuth: Auth): RemoteStorage | null {
  const emuName = emulatedUserName(loc)
  if (emuName !== null) {
    try {
      return createPersistentMemoryStorage(emuName, localStorage)
    } catch {
      return null
    }
  }
  // The person's own Google Drive (the app's hidden folder), written against docs/sync-adapters.md.
  return createDriveStorage(currentAuth)
}

/** Called once after the diary is loaded. Safe to call without IndexedDB: sync just stays off. */
export function startSync(loc: Location = globalThis.location): void {
  stopSync()
  const db = getDatabase()
  startedOn = db
  auth = createAuth({ location: loc })
  authState = auth.getState()
  const storage = db && authState.status !== 'disabled' ? createStorage(loc, auth) : null
  if (!db || !storage) {
    emit()
    return
  }

  const local = createIdbLocalStore(db, {
    // The engine writes behind the library's back: bring the screen up to date. Never tell the
    // scheduler about these, or every sync would start another one.
    onRecipesChanged: (ids) => void reloadLibrary({ recipes: ids }),
    onCategoriesChanged: () => void reloadLibrary({ categories: true }),
    onSettingsChanged: () => void reloadLibrary({ settings: true }),
    onImagesChanged: (ids) => ids.forEach((id) => refreshImageUrl(id)),
    onCleared: () => void reloadLibrary({ all: true }),
  })
  engine = createSyncEngine({
    local,
    storage,
    auth,
    conflictTitle: (title, origin) =>
      t(origin === 'this-device' ? 'sync.copy.thisDevice' : 'sync.copy.otherDevice', { title }),
  })
  scheduler = createSyncScheduler({ engine, auth })
  status = engine.getStatus()

  const currentEngine = engine
  const currentScheduler = scheduler
  cleanups = [
    engine.subscribe((next) => {
      status = next
      emit()
    }),
    auth.subscribe((next) => {
      authState = next
      emit()
      void currentEngine.refreshStatus().catch(() => {})
    }),
    onLocalChange(() => {
      currentScheduler.notifyLocalChange()
      void currentEngine.refreshStatus().catch(() => {})
    }),
  ]
  scheduler.start()
  void engine.refreshStatus().catch(() => {})
  emit()
}

export function stopSync(): void {
  cleanups.forEach((cleanup) => cleanup())
  cleanups = []
  scheduler?.stop()
  engine?.dispose()
  scheduler = null
  engine = null
  ;(auth as { dispose?: () => void } | null)?.dispose?.()
  auth = null
  startedOn = null
  status = LOCAL_ONLY
  authState = SIGNED_OUT
}

/**
 * Keeps sync tied to the database: if it was busy at launch (another tab) or was closed and
 * opened again, the engine is rebuilt on the database that is open now. Mounted once at the root.
 */
export function useSyncLifecycle(): void {
  const storage = useStorageStatus()
  useEffect(() => {
    if (storage === 'ready') {
      if (getDatabase() !== startedOn) startSync()
    } else if (engine) {
      stopSync()
      emit()
    }
  }, [storage])
}

/** False when this build cannot sync at all (no sign-in configured): the screens hide the block. */
export const isSyncAvailable = (): boolean => engine !== null

export const getSyncStatus = (): SyncStatus => status
export const getAuthState = (): AuthState => authState

export function useSyncStatus(): SyncStatus {
  return useSyncExternalStore(subscribe, getSyncStatus)
}

export function useAuthState(): AuthState {
  return useSyncExternalStore(subscribe, getAuthState)
}

export function useSyncAvailable(): boolean {
  return useSyncExternalStore(subscribe, isSyncAvailable)
}

/** Signing in is enough: the scheduler hears the new state and starts the first sync itself. */
export async function signIn(): Promise<void> {
  await auth?.signIn()
}

export async function signOut(): Promise<void> {
  await auth?.signOut()
}

export async function syncNow(): Promise<void> {
  await engine?.syncNow()
}

/** The person agreed to replace this device's diary with the other account's one (§19.4). */
export async function switchAccount(): Promise<void> {
  await engine?.switchAccount()
}
