// @vitest-environment node
// jsdom's Blob does not survive fake-indexeddb's structured clone (it comes back as {});
// Node's own Blob does, as a browser's does.
import 'fake-indexeddb/auto'
import { deleteDB, openDB } from 'idb'
import { createEmulatedAuth } from '../auth/emulated'
import { DB_NAME, DB_VERSION, openDatabase, type KitchenDB, type KitchenDiarySchema } from '../data/db'
import type { Recipe, StoredImage } from '../data/model'
import { createSyncEngine, type SyncEngine, type SyncLock } from './engine'
import { createIdbLocalStore, SYNC_BOOK_KEY, SYNC_STATE_KEY, type IdbLocalHooks } from './idb-local'
import { localStoreContract } from './local-contract'
import type { LocalStore } from './local'
import { stableStringify, tombstone } from './records'
import { imageFileName, recipeFileName } from './storage'
import { conflictTitle, createWorld, makeRecipe, type World } from './test-kit'

// openDatabase() has a fixed name; two "devices" need two databases, so tests open the same
// v2 schema under their own names (a fresh database takes exactly this path in db.ts).
let seq = 0
const noLock: SyncLock = (fn) => fn()
const opened: { db: KitchenDB; name: string }[] = []

async function openNamed(prefix: string): Promise<KitchenDB> {
  const name = `kd-test-${prefix}-${++seq}`
  const db = await openDB<KitchenDiarySchema>(name, DB_VERSION, {
    upgrade(database) {
      database.createObjectStore('recipes', { keyPath: 'id' })
      database.createObjectStore('meta')
      const images = database.createObjectStore('images', { keyPath: 'id' })
      images.createIndex('recipeId', 'recipeId')
      database.createObjectStore('drafts', { keyPath: 'recipeId' })
    },
  })
  opened.push({ db, name })
  return db
}

afterEach(async () => {
  for (const { db, name } of opened.splice(0)) {
    db.close()
    await deleteDB(name)
  }
})

const draft = (recipeId: string) => ({ recipeId, content: null, savedAt: 1 })

localStoreContract('IndexedDB', async () => {
  const db = await openNamed('contract')
  return {
    store: createIdbLocalStore(db),
    appPut: async (r) => void (await db.put('recipes', r)),
    appPutDraft: async (id) => void (await db.put('drafts', draft(id))),
    dispose: async () => {},
  }
})

describe('IndexedDB adapter specifics', () => {
  it('works on the real database opened by openDatabase() and shares the categories record', async () => {
    const db = await openDatabase()
    try {
      const store = createIdbLocalStore(db)
      await db.put('meta', { items: [{ id: 'c', name: 'Супи', emoji: '' }], updated: 0, dirty: false }, 'categories')
      expect(await store.getCategories()).toEqual({ items: [{ id: 'c', name: 'Супи', emoji: '' }], updated: 0, dirty: false })
      await store.putRecipes([{ record: makeRecipe('x', 'one', 5), ifUpdated: null, base: null, history: [] }])
      expect((await db.get('recipes', 'x'))!.plainText).toBe('one')
    } finally {
      db.close()
      await deleteDB(DB_NAME)
    }
  })

  it('keeps bookkeeping and sync state under its own meta keys; records are stored exactly as given', async () => {
    const db = await openNamed('keys')
    const store = createIdbLocalStore(db)
    const r = { ...makeRecipe('x', 'one', 5), dirty: false }
    await store.putRecipes([{ record: r, ifUpdated: null, base: 5, history: [4] }])
    await store.setSyncState({ ownerId: 'o', cursor: 'c', lastSyncedAt: 1 })
    expect(await db.get('recipes', 'x')).toEqual(r)
    expect(await db.get('meta', SYNC_BOOK_KEY)).toEqual({ x: { base: 5, history: [4] } })
    expect(await db.get('meta', SYNC_STATE_KEY)).toEqual({ ownerId: 'o', cursor: 'c', lastSyncedAt: 1 })
    expect((await db.getAllKeys('meta')).sort()).toEqual([SYNC_BOOK_KEY, SYNC_STATE_KEY].sort())
  })

  it('stores images as Blobs with the given mime', async () => {
    const db = await openNamed('blob')
    const store = createIdbLocalStore(db)
    await store.putImage({ id: 'a', recipeId: 'x', bytes: new Uint8Array([9, 8, 7]), mime: 'image/webp', width: 1, height: 1, updated: 1, dirty: true })
    const stored = (await db.get('images', 'a'))!
    expect(stored.blob).toBeInstanceOf(Blob)
    expect(stored.blob.type).toBe('image/webp')
    expect([...new Uint8Array(await stored.blob.arrayBuffer())]).toEqual([9, 8, 7])
  })

  it('hooks fire after commit, with the changed ids, and never for no-op or refused writes', async () => {
    const db = await openNamed('hooks')
    const calls: string[] = []
    const hooks: IdbLocalHooks = {
      onRecipesChanged: (ids) => calls.push(`recipes:${ids.join(',')}`),
      onImagesChanged: (ids) => calls.push(`images:${ids.join(',')}`),
      onCategoriesChanged: () => calls.push('categories'),
      onSettingsChanged: () => calls.push('settings'),
      onCleared: () => calls.push('cleared'),
    }
    const store = createIdbLocalStore(db, hooks)
    await store.putRecipes([{ record: makeRecipe('x', 'one', 5), ifUpdated: null, base: null, history: [] }])
    await store.putRecipes([{ record: makeRecipe('x', 'two', 6), ifUpdated: 1, base: null, history: [] }])
    await store.putRecipes([])
    await store.markClean([{ kind: 'recipe', id: 'x', updated: 4, history: [] }]) // stale: no visible change
    await store.markClean([{ kind: 'recipe', id: 'x', updated: 5, history: [] }])
    await store.markClean([{ kind: 'recipe', id: 'x', updated: 5, history: [] }]) // already clean
    await store.putImage({ id: 'a', recipeId: 'x', bytes: new Uint8Array([1]), mime: 'image/webp', width: 1, height: 1, updated: 1, dirty: true })
    await store.deleteImages(['nope'])
    await store.deleteImages(['a', 'nope'])
    await store.putCategories({ items: [], updated: 1, dirty: true }, 7)
    await store.putCategories({ items: [], updated: 1, dirty: true }, null)
    await store.putSettings({ values: {}, updated: 1, dirty: true }, null)
    await store.markClean([{ kind: 'settings', id: 'settings', updated: 1 }])
    await store.clearAll()
    expect(calls).toEqual([
      'recipes:x', 'recipes:x', 'images:a', 'images:a', 'categories', 'settings', 'settings', 'cleared',
    ])
  })

  it('a throwing hook does not fail a committed write', async () => {
    const db = await openNamed('throw')
    const store = createIdbLocalStore(db, { onRecipesChanged: () => { throw new Error('UI bug') } })
    expect(await store.putRecipes([{ record: makeRecipe('x', 'one', 5), ifUpdated: null, base: null, history: [] }])).toBe(true)
    expect(await db.get('recipes', 'x')).toBeDefined()
  })
})

// ─── the engine end-to-end over two real databases ───

interface IdbDevice {
  name: string
  db: KitchenDB
  local: LocalStore
  engine: SyncEngine
  sync(): Promise<unknown>
  edit(id: string, text: string): Promise<void>
  remove(id: string): Promise<void>
  purge(id: string): Promise<void>
  addImage(recipeId: string, imageId: string, bytes: number[]): Promise<void>
  get(id: string): Promise<Recipe | undefined>
}

async function idbDevice(world: World, name: string): Promise<IdbDevice> {
  const db = await openNamed(name)
  const local = createIdbLocalStore(db)
  const auth = createEmulatedAuth('anna', null)
  await auth.signIn()
  let n = 0
  const engine = createSyncEngine({
    local, storage: world.storage, auth, conflictTitle, now: world.tick, newId: () => `${name}${++n}`, sleep: async () => {},
    // Separate devices, not tabs: Node has a real global Web Locks API that would serialise them.
    lock: noLock,
  })
  const forget = (r: Recipe | undefined) => {
    if (r && !r.purged) world.expected.delete(r.plainText)
  }
  // The app's own writes go straight to the stores, like library.ts does.
  return {
    name, db, local, engine,
    sync: () => engine.syncNow(),
    async edit(id, text) {
      const cur = await db.get('recipes', id)
      forget(cur)
      world.expected.add(text)
      const t = world.tick()
      await db.put('recipes', cur && !cur.purged
        ? { ...cur, title: text, plainText: text, updated: t, dirty: true, deleted: false }
        : makeRecipe(id, text, t))
    },
    async remove(id) {
      const cur = (await db.get('recipes', id))!
      forget(cur)
      await db.put('recipes', { ...cur, deleted: true, updated: world.tick(), dirty: true })
    },
    async purge(id) {
      const cur = (await db.get('recipes', id))!
      forget(cur)
      await db.put('recipes', { ...tombstone(id, cur.title, world.tick()), dirty: true })
    },
    async addImage(recipeId, imageId, bytes) {
      const img: StoredImage = {
        id: imageId, recipeId, blob: new Blob([new Uint8Array(bytes)], { type: 'image/webp' }), mime: 'image/webp',
        width: 2, height: 2, updated: world.tick(), dirty: true,
      }
      await db.put('images', img)
      const cur = (await db.get('recipes', recipeId))!
      await db.put('recipes', { ...cur, imageIds: [...cur.imageIds, imageId], updated: world.tick(), dirty: true })
    },
    get: async (id) => db.get('recipes', id),
  }
}

async function settle(world: World, devices: IdbDevice[]) {
  for (let round = 0; round < 2; round++) {
    for (const d of devices) {
      const r = (await d.engine.syncNow())
      expect(r.state, d.name).toBe('synced')
    }
  }
  const snaps: string[] = []
  for (const d of devices) {
    const all = await d.db.getAll('recipes')
    expect(all.filter((r) => r.dirty), `${d.name} dirty`).toEqual([])
    const texts = all.filter((r) => !r.purged).map((r) => r.plainText)
    for (const t of world.expected) expect(texts, `${d.name} lost "${t}"`).toContain(t)
    snaps.push(stableStringify(all.sort((a, b) => a.id.localeCompare(b.id))))
  }
  expect(new Set(snaps).size, 'devices disagree').toBe(1)
}

describe('engine end-to-end over two IndexedDB databases', () => {
  it('round trip, then an edit, with photos as real Blobs', async () => {
    const world = createWorld()
    const A = await idbDevice(world, 'A')
    const B = await idbDevice(world, 'B')
    await A.edit('x', 'Борщ')
    await A.addImage('x', 'p1', [5, 6, 7])
    await settle(world, [A, B])
    const img = (await B.db.get('images', 'p1'))!
    expect([...new Uint8Array(await img.blob.arrayBuffer())]).toEqual([5, 6, 7])
    expect(img.dirty).toBe(false)
    await B.edit('x', 'Борщ зелений')
    await settle(world, [A, B])
    expect((await A.get('x'))!.plainText).toBe('Борщ зелений')
  })

  it.each(['A', 'B'])('offline edits on both, %s syncs first: both texts survive', async (first) => {
    const world = createWorld()
    const A = await idbDevice(world, 'A')
    const B = await idbDevice(world, 'B')
    await A.edit('x', 'base')
    await settle(world, [A, B])
    await A.edit('x', 'A text')
    await B.edit('x', 'B text')
    const [s1, s2] = first === 'A' ? [A, B] : [B, A]
    await s1.sync()
    await s2.sync()
    await settle(world, [A, B])
    expect(await A.db.count('recipes')).toBe(2)
  })

  it('delete and purge travel; the photos go from the cloud and from both devices', async () => {
    const world = createWorld()
    const A = await idbDevice(world, 'A')
    const B = await idbDevice(world, 'B')
    await A.edit('x', 'cake')
    await A.addImage('x', 'p1', [1])
    await settle(world, [A, B])
    await A.remove('x')
    await settle(world, [A, B])
    expect((await B.get('x'))!.deleted).toBe(true)
    await A.purge('x')
    await settle(world, [A, B])
    expect((await B.get('x'))!.purged).toBe(true)
    expect(await B.db.count('images')).toBe(0)
    expect(await A.db.count('images')).toBe(0)
    expect(world.storage.files().has(imageFileName('p1'))).toBe(false)
  })

  it('a wiped cloud is restored from a device, nothing is lost', async () => {
    const world = createWorld()
    const A = await idbDevice(world, 'A')
    const B = await idbDevice(world, 'B')
    await A.edit('x', 'one')
    await A.edit('y', 'two')
    await settle(world, [A, B])
    world.storage.wipe()
    const r = await B.engine.syncNow()
    expect(r.restoredRemote).toBe(true)
    expect(world.storage.files().has(recipeFileName('x'))).toBe(true)
    await settle(world, [A, B])
  })

  it('two uploads overwriting each other: detected afterwards, both texts kept', async () => {
    const world = createWorld()
    const A = await idbDevice(world, 'A')
    const B = await idbDevice(world, 'B')
    await A.edit('x', 'base')
    await settle(world, [A, B])
    await A.edit('x', 'A text')
    await B.edit('x', 'B text')
    const orig = world.storage.write.bind(world.storage)
    let armed = true
    world.storage.write = async (n, b, p) => {
      if (armed) {
        armed = false
        await B.sync()
      }
      return orig(n, b, p)
    }
    await A.sync()
    world.storage.write = orig
    await settle(world, [A, B])
  })

  it('account switch clears every store', async () => {
    const world = createWorld()
    const A = await idbDevice(world, 'A')
    await A.edit('x', 'anna')
    await A.addImage('x', 'p1', [1])
    await A.db.put('drafts', draft('x'))
    await A.sync()
    const olena = createEmulatedAuth('olena', null)
    await olena.signIn()
    const engine = createSyncEngine({ local: A.local, storage: world.storage, auth: olena, conflictTitle, lock: noLock })
    expect((await engine.syncNow()).accountConflict).toEqual({ pending: 0, recipes: 1, drafts: 1 })
    world.storage.wipe() // pretend Olena's cloud is empty
    await engine.switchAccount()
    for (const s of ['recipes', 'images', 'drafts'] as const) expect(await A.db.count(s)).toBe(0)
    expect(await A.local.getSyncState()).toMatchObject({ ownerId: 'emu-olena' })
  })
})
