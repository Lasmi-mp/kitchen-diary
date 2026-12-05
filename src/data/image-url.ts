import { useCallback, useSyncExternalStore } from 'react'

// Object URLs for stored pictures. Each picture is loaded once however many places show it;
// the URL is revoked as soon as nothing shows it any more, so blobs do not pile up in memory.
// Storage is injected (setImageGetter) so this module does not depend on the database.

export type ImageGetter = (id: string) => Promise<Blob | null | undefined>

interface Entry {
  refs: number
  url: string | null
  listeners: Set<() => void>
}

let getter: ImageGetter | null = null
const entries = new Map<string, Entry>()

/** The app wires this to the database once; tests pass a fake. Already shown ids reload. */
export function setImageGetter(fn: ImageGetter | null): ImageGetter | null {
  const previous = getter
  getter = fn
  for (const id of entries.keys()) refreshImageUrl(id)
  // Returned so a screen that puts in its own source for a while can put the old one back.
  return previous
}

/** The current source (a screen that swapped it checks it is still its own before restoring). */
export function getImageGetter(): ImageGetter | null {
  return getter
}

function notify(entry: Entry): void {
  entry.listeners.forEach((listener) => listener())
}

function load(id: string, entry: Entry): void {
  const get = getter
  if (!get) return
  get(id)
    .then((blob) => {
      // Released (or reloaded) while loading: this answer is stale.
      if (entries.get(id) !== entry) return
      const next = blob ? URL.createObjectURL(blob) : null
      if (entry.url) URL.revokeObjectURL(entry.url)
      entry.url = next
      notify(entry)
    })
    .catch(() => {
      // A failed read shows the placeholder, as a missing picture does.
    })
}

/** Loads a picture again where it is shown (it arrived from sync, say). */
export function refreshImageUrl(id: string): void {
  const entry = entries.get(id)
  if (!entry) return
  // A fresh entry object makes an answer still in flight for the old one stale.
  const fresh: Entry = { refs: entry.refs, url: entry.url, listeners: entry.listeners }
  entries.set(id, fresh)
  load(id, fresh)
}

function acquire(id: string, listener: () => void): () => void {
  let entry = entries.get(id)
  if (!entry) {
    entry = { refs: 0, url: null, listeners: new Set() }
    entries.set(id, entry)
    load(id, entry)
  }
  entry.refs++
  entry.listeners.add(listener)
  return () => {
    const current = entries.get(id)
    if (!current) return
    current.listeners.delete(listener)
    current.refs--
    if (current.refs <= 0) {
      entries.delete(id)
      if (current.url) URL.revokeObjectURL(current.url)
    }
  }
}

function snapshot(id: string | null): string | null {
  return id ? (entries.get(id)?.url ?? null) : null
}

/** An object URL of the stored picture; null while loading, when missing or for a null id. */
export function useImageUrl(id: string | null): string | null {
  const subscribe = useCallback((listener: () => void) => (id ? acquire(id, listener) : () => {}), [id])
  return useSyncExternalStore(
    subscribe,
    () => snapshot(id),
    () => null,
  )
}

/** For tests: how many pictures are held right now. */
export function heldImageCount(): number {
  return entries.size
}
