// Shared helpers for the sync tests: a world with one cloud, a shared clock, and devices that
// edit like the app does. Not imported by production code.

import { createEmulatedAuth, type EmulatedAuth } from '../auth/emulated'
import { SCHEMA_VERSION, type Recipe } from '../data/model'
import { createSyncEngine, type SyncEngine, type SyncEngineOptions, type SyncResult } from './engine'
import { createMemoryLocal, type MemoryLocal } from './memory-local'
import { createMemoryStorage, type MemoryStorage, type MemoryStorageOptions } from './memory-storage'
import { stableStringify, tombstone } from './records'

export function makeRecipe(id: string, text: string, updated: number, extra: Partial<Recipe> = {}): Recipe {
  return {
    id, schemaVersion: SCHEMA_VERSION, title: text, categoryIds: [], tags: [], ingredients: [], ingredientKeys: [],
    content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] },
    plainText: text, servings: null, minutes: null, difficulty: null, taste: null, favorite: false,
    coverImageId: null, coverThumb: null, imageIds: [], appearance: null, source: { kind: 'own' },
    created: updated, updated, deleted: false, purged: false, dirty: true, ...extra,
  }
}

export interface World {
  storage: MemoryStorage
  tick(): number
  /**
   * Every text a person wrote and did not knowingly replace or delete. A text is "knowingly
   * replaced" only when the device that edited/deleted the recipe had that text in front of it.
   */
  expected: Set<string>
  device(name: string, user?: string, options?: Partial<SyncEngineOptions>): Promise<Device>
}

export interface Device {
  name: string
  local: MemoryLocal
  auth: EmulatedAuth
  engine: SyncEngine
  sync(): Promise<SyncResult>
  edit(id: string, text: string, extra?: Partial<Recipe>): Promise<Recipe>
  remove(id: string): Promise<void>
  restore(id: string): Promise<void>
  purge(id: string): Promise<void>
  addImage(recipeId: string, imageId: string, bytes?: number[]): Promise<void>
  get(id: string): Recipe | undefined
  /** plainText of every non-purged recipe (trash included). */
  texts(): string[]
  /** Recipes stripped of device-only bookkeeping, sorted: for convergence checks. */
  snapshot(): unknown[]
}

export const conflictTitle = (t: string, origin: string) => `${t} [copy ${origin}]`

export function createWorld(storageOptions?: MemoryStorageOptions): World {
  let t = 1000
  const world: World = {
    storage: createMemoryStorage(storageOptions),
    tick: () => ++t,
    expected: new Set(),
    async device(name, user = 'anna', options = {}) {
      const local = createMemoryLocal()
      const auth = createEmulatedAuth(user, null)
      await auth.signIn()
      let n = 0
      const engine = createSyncEngine({
        local, storage: world.storage, auth, conflictTitle,
        now: world.tick, newId: () => `${name}${++n}`, sleep: async () => {}, ...options,
      })
      const get = (id: string) => local.allRecipes().find((r) => r.id === id)
      const forget = (r: Recipe | undefined) => {
        if (r && !r.purged) world.expected.delete(r.plainText)
      }
      const dev: Device = {
        name, local, auth, engine,
        sync: () => engine.syncNow(),
        async edit(id, text, extra = {}) {
          const cur = get(id)
          forget(cur)
          world.expected.add(text)
          const now = world.tick()
          const next = cur
            ? { ...cur, title: text, plainText: text, updated: now, dirty: true, deleted: false, purged: false, ...extra }
            : makeRecipe(id, text, now, extra)
          if (cur?.purged) Object.assign(next, makeRecipe(id, text, now, extra))
          local.appPut(next)
          return next
        },
        async remove(id) {
          const cur = get(id)!
          forget(cur)
          local.appPut({ ...cur, deleted: true, updated: world.tick(), dirty: true })
        },
        async restore(id) {
          const cur = get(id)!
          world.expected.add(cur.plainText)
          local.appPut({ ...cur, deleted: false, updated: world.tick(), dirty: true })
        },
        async purge(id) {
          const cur = get(id)!
          forget(cur)
          local.appPut({ ...tombstone(id, cur.title, world.tick()), dirty: true })
        },
        async addImage(recipeId, imageId, bytes = [1, 2, 3]) {
          await local.putImage({
            id: imageId, recipeId, bytes: new Uint8Array(bytes), mime: 'image/webp', width: 10, height: 10,
            updated: world.tick(), dirty: true,
          })
          const cur = get(recipeId)!
          local.appPut({ ...cur, imageIds: [...cur.imageIds, imageId], updated: world.tick(), dirty: true })
        },
        get,
        texts: () => local.allRecipes().filter((r) => !r.purged).map((r) => r.plainText),
        snapshot: () => local.allRecipes()
          .map((r) => ({ ...r, dirty: undefined }))
          .sort((a, b) => a.id.localeCompare(b.id)),
      }
      return dev
    },
  }
  return world
}

/** Both devices sync twice; then every expected text is on both and they hold the same data. */
export async function settleAndCheck(world: World, devices: Device[]): Promise<void> {
  for (let round = 0; round < 2; round++) {
    for (const d of devices) {
      const r = await d.sync()
      if (r.state !== 'synced') throw new Error(`${d.name} did not sync: ${r.state} ${String(r.error)}`)
    }
  }
  for (const d of devices) {
    const texts = d.texts()
    for (const t of world.expected) {
      if (!texts.includes(t)) throw new Error(`Text lost on ${d.name}: "${t}" (has: ${texts.join(', ')})`)
    }
    if (d.local.allRecipes().some((r) => r.dirty)) throw new Error(`${d.name} still has dirty recipes`)
  }
  const [first, ...rest] = devices
  for (const d of rest) {
    if (stableStringify(d.snapshot()) !== stableStringify(first.snapshot())) {
      throw new Error(`${d.name} and ${first.name} disagree`)
    }
  }
}
