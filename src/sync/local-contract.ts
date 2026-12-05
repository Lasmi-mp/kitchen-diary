// Behavioural contract of LocalStore (src/sync/local.ts), run against every implementation:
// memory-local.test.ts and idb-local.test.ts. Test-only; uses Vitest globals.

import type { Recipe } from '../data/model'
import type { LocalImage, LocalStore } from './local'
import { makeRecipe } from './test-kit'

export interface ContractSubject {
  store: LocalStore
  /** The app's own write path: stores the record, never touches sync bookkeeping. */
  appPut(record: Recipe): Promise<void>
  appPutDraft(recipeId: string): Promise<void>
  dispose(): Promise<void>
}

const clean = (r: Recipe): Recipe => ({ ...r, dirty: false })

function image(id: string, recipeId: string, updated = 5, dirty = true): LocalImage {
  return { id, recipeId, bytes: new Uint8Array([1, 2, id.length]), mime: 'image/webp', width: 4, height: 3, updated, dirty }
}

export function localStoreContract(name: string, create: () => Promise<ContractSubject>): void {
  describe(`LocalStore contract: ${name}`, () => {
    let s: ContractSubject
    let store: LocalStore
    beforeEach(async () => {
      s = await create()
      store = s.store
    })
    afterEach(async () => {
      await s.dispose()
    })

    it('starts empty', async () => {
      expect(await store.listRecipeHeads()).toEqual([])
      expect(await store.getRecipe('x')).toBeNull()
      expect(await store.listImageHeads()).toEqual([])
      expect(await store.getImage('x')).toBeNull()
      expect(await store.getCategories()).toBeNull()
      expect(await store.getSettings()).toBeNull()
      expect(await store.countDrafts()).toBe(0)
      expect(await store.getSyncState()).toEqual({ ownerId: null, cursor: null, lastSyncedAt: null })
    })

    it('putRecipes stores records with bookkeeping; heads list everything incl. the cover', async () => {
      const r = makeRecipe('x', 'soup', 10, { imageIds: ['a'], coverImageId: 'c' })
      expect(await store.putRecipes([{ record: r, ifUpdated: null, base: 7, history: [6, 5] }])).toBe(true)
      expect(await store.getRecipe('x')).toEqual(r)
      const [h] = await store.listRecipeHeads()
      expect(h).toEqual({ id: 'x', updated: 10, deleted: false, purged: false, dirty: true, base: 7, history: [6, 5], imageIds: ['a', 'c'] })
    })

    it('a refused batch changes nothing at all (records and bookkeeping)', async () => {
      await store.putRecipes([{ record: makeRecipe('x', 'one', 10), ifUpdated: null, base: 10, history: [1] }])
      const before = await store.listRecipeHeads()
      const ok = await store.putRecipes([
        { record: makeRecipe('y', 'new', 20), ifUpdated: null, base: null, history: [] },
        { record: makeRecipe('x', 'two', 21), ifUpdated: 9, base: 21, history: [10] },
      ])
      expect(ok).toBe(false)
      expect(await store.getRecipe('y')).toBeNull()
      expect((await store.getRecipe('x'))!.plainText).toBe('one')
      expect(await store.listRecipeHeads()).toEqual(before)
      // ifUpdated null refuses an existing id; the right value succeeds.
      expect(await store.putRecipes([{ record: makeRecipe('x', 'three', 22), ifUpdated: null, base: null, history: [] }])).toBe(false)
      expect(await store.putRecipes([{ record: makeRecipe('x', 'three', 22), ifUpdated: 10, base: 10, history: [1] }])).toBe(true)
    })

    it('values are copies', async () => {
      await store.putRecipes([{ record: makeRecipe('x', 'one', 10), ifUpdated: null, base: null, history: [] }])
      const got = (await store.getRecipe('x'))!
      got.title = 'mutated'
      ;(got.tags as string[]).push('t')
      expect((await store.getRecipe('x'))!.title).toBe('one')
      const h = (await store.listRecipeHeads())[0]
      ;(h.history as number[]).push(99)
      expect((await store.listRecipeHeads())[0].history).toEqual([])
    })

    it('the app path keeps the bookkeeping', async () => {
      await store.putRecipes([{ record: clean(makeRecipe('x', 'one', 10)), ifUpdated: null, base: 10, history: [3] }])
      await s.appPut(makeRecipe('x', 'edited', 11))
      expect((await store.listRecipeHeads())[0]).toMatchObject({ updated: 11, dirty: true, base: 10, history: [3] })
      await s.appPut(makeRecipe('fresh', 'new', 12))
      expect((await store.listRecipeHeads()).find((h) => h.id === 'fresh')).toMatchObject({ base: null, history: [] })
    })

    it('markClean clears dirty only if unchanged, but always records the uploaded version', async () => {
      await store.putRecipes([
        { record: makeRecipe('x', 'one', 10), ifUpdated: null, base: 5, history: [] },
        { record: makeRecipe('y', 'one', 10), ifUpdated: null, base: 5, history: [] },
      ])
      // y is edited while its upload is in flight.
      await s.appPut(makeRecipe('y', 'two', 11))
      await store.markClean([
        { kind: 'recipe', id: 'x', updated: 10, history: [5] },
        { kind: 'recipe', id: 'y', updated: 10, history: [5] },
        { kind: 'recipe', id: 'missing', updated: 1, history: [] },
      ])
      const heads = await store.listRecipeHeads()
      expect(heads.find((h) => h.id === 'x')).toMatchObject({ dirty: false, base: 10, history: [5] })
      expect(heads.find((h) => h.id === 'y')).toMatchObject({ dirty: true, updated: 11, base: 10, history: [5] })
      expect((await store.getRecipe('y'))!.plainText).toBe('two')
      expect(await store.getRecipe('missing')).toBeNull()
    })

    it('images: bytes round-trip, heads, markClean, delete (missing ids ignored)', async () => {
      await store.putImage(image('a', 'x'))
      await store.putImage(image('b', 'x', 6))
      const got = (await store.getImage('a'))!
      expect({ ...got, bytes: [...got.bytes] }).toEqual({ ...image('a', 'x'), bytes: [...image('a', 'x').bytes] })
      expect((await store.listImageHeads()).sort((p, q) => p.id.localeCompare(q.id)))
        .toEqual([{ id: 'a', recipeId: 'x', dirty: true }, { id: 'b', recipeId: 'x', dirty: true }])
      await store.markClean([{ kind: 'image', id: 'a', updated: 5 }, { kind: 'image', id: 'b', updated: 1 }])
      expect((await store.getImage('a'))!.dirty).toBe(false)
      expect((await store.getImage('b'))!.dirty).toBe(true)
      await store.deleteImages(['a', 'nope'])
      expect((await store.listImageHeads()).map((i) => i.id)).toEqual(['b'])
    })

    it('categories and settings: conditional writes and markClean', async () => {
      const cats = { items: [{ id: 'c', name: 'Супи', emoji: '' }], updated: 5, dirty: true }
      expect(await store.putCategories(cats, 1)).toBe(false)
      expect(await store.getCategories()).toBeNull()
      expect(await store.putCategories(cats, null)).toBe(true)
      expect(await store.getCategories()).toEqual(cats)
      expect(await store.putCategories({ ...cats, updated: 6 }, null)).toBe(false)
      await store.markClean([{ kind: 'categories', id: 'categories', updated: 4 }])
      expect((await store.getCategories())!.dirty).toBe(true)
      await store.markClean([{ kind: 'categories', id: 'categories', updated: 5 }])
      expect((await store.getCategories())!.dirty).toBe(false)

      const set = { values: { theme: 'dark' }, updated: 3, dirty: true }
      expect(await store.putSettings(set, null)).toBe(true)
      expect(await store.putSettings({ ...set, updated: 4 }, 2)).toBe(false)
      expect(await store.getSettings()).toEqual(set)
      await store.markClean([{ kind: 'settings', id: 'settings', updated: 3 }])
      expect(await store.getSettings()).toEqual({ ...set, dirty: false })
    })

    it('sync state round-trips', async () => {
      await store.setSyncState({ ownerId: 'anna', cursor: '1.2', lastSyncedAt: 9 })
      expect(await store.getSyncState()).toEqual({ ownerId: 'anna', cursor: '1.2', lastSyncedAt: 9 })
    })

    it('clearAll empties everything, drafts and bookkeeping included', async () => {
      await store.putRecipes([{ record: makeRecipe('x', 'one', 10), ifUpdated: null, base: 4, history: [2] }])
      await store.putImage(image('a', 'x'))
      await store.putCategories({ items: [], updated: 1, dirty: false }, null)
      await store.putSettings({ values: {}, updated: 1, dirty: false }, null)
      await store.setSyncState({ ownerId: 'anna', cursor: 'c', lastSyncedAt: 1 })
      await s.appPutDraft('x')
      expect(await store.countDrafts()).toBe(1)
      await store.clearAll()
      expect(await store.listRecipeHeads()).toEqual([])
      expect(await store.listImageHeads()).toEqual([])
      expect(await store.getCategories()).toBeNull()
      expect(await store.getSettings()).toBeNull()
      expect(await store.countDrafts()).toBe(0)
      expect(await store.getSyncState()).toEqual({ ownerId: null, cursor: null, lastSyncedAt: null })
      // A recipe written again later starts without stale bookkeeping.
      await s.appPut(makeRecipe('x', 'again', 20))
      expect((await store.listRecipeHeads())[0]).toMatchObject({ base: null, history: [] })
    })
  })
}
