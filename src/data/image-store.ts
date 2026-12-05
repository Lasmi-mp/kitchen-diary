import type { KitchenDB } from './db'
import type { StoredImage } from './model'

// The `images` store (architecture §4.1): the bytes of every picture, keyed by id, indexed by
// recipe. The recipe document only refers to an image by id, so one picture is never copied
// into the text. The database handle is passed in: this module knows nothing of the library.

export interface NewImage {
  id: string
  recipeId: string
  blob: Blob
  mime: string
  width: number
  height: number
}

/** Saves (or replaces) a picture; marks it changed on this device for the next sync. */
export async function putImage(db: KitchenDB, image: NewImage, now: number = Date.now()): Promise<StoredImage> {
  const record: StoredImage = {
    id: image.id,
    recipeId: image.recipeId,
    blob: image.blob,
    mime: image.mime,
    width: image.width,
    height: image.height,
    updated: now,
    dirty: true,
  }
  await db.put('images', record)
  return record
}

export async function getImage(db: KitchenDB, id: string): Promise<StoredImage | null> {
  return (await db.get('images', id)) ?? null
}

export function listImagesOf(db: KitchenDB, recipeId: string): Promise<StoredImage[]> {
  return db.getAllFromIndex('images', 'recipeId', recipeId)
}

/** Deletes the given pictures in one transaction; unknown ids are ignored. */
export async function deleteImages(db: KitchenDB, ids: Iterable<string>): Promise<void> {
  const list = [...new Set(ids)]
  if (list.length === 0) return
  const tx = db.transaction('images', 'readwrite')
  await Promise.all([...list.map((id) => tx.store.delete(id)), tx.done])
}

/** Deletes every picture of a recipe; returns how many there were. */
export async function deleteImagesOf(db: KitchenDB, recipeId: string): Promise<number> {
  const tx = db.transaction('images', 'readwrite')
  const keys = await tx.store.index('recipeId').getAllKeys(recipeId)
  await Promise.all([...keys.map((key) => tx.store.delete(key)), tx.done])
  return keys.length
}

/** Total bytes of all pictures on this device, for the settings screen. */
export async function imagesSize(db: KitchenDB): Promise<number> {
  let total = 0
  let cursor = await db.transaction('images').store.openCursor()
  while (cursor) {
    total += cursor.value.blob?.size ?? 0
    cursor = await cursor.continue()
  }
  return total
}

/** Ids of stored pictures that no live recipe refers to (candidates for cleaning up). */
export async function orphanImageIds(db: KitchenDB, liveIds: Iterable<string>): Promise<string[]> {
  const live = new Set(liveIds)
  const keys = await db.getAllKeys('images')
  return keys.filter((key) => !live.has(key))
}
