import { createEmulatedAuth } from '../auth/emulated'
import { createDisabledAuth } from '../auth/disabled'
import { createSyncEngine, type SyncStatus } from './engine'
import { createMemoryLocal } from './memory-local'
import { createMemoryStorage } from './memory-storage'
import { encodeRecipe, tombstone } from './records'
import { CATEGORIES_FILE, SETTINGS_FILE, imageFileName, recipeFileName } from './storage'
import { conflictTitle, createWorld, makeRecipe, settleAndCheck, type Device, type World } from './test-kit'

async function pair(world = createWorld()): Promise<[World, Device, Device]> {
  return [world, await world.device('A'), await world.device('B')]
}

describe('round trip', () => {
  it('A writes, B receives; both end clean and identical', async () => {
    const [world, A, B] = await pair()
    await A.edit('x', 'Борщ')
    await A.edit('y', 'Вареники')
    const ra = await A.sync()
    expect(ra).toMatchObject({ state: 'synced', uploaded: 2, restoredRemote: false })
    expect([...world.storage.files().keys()].sort()).toEqual([recipeFileName('x'), recipeFileName('y')])
    expect(world.storage.files().get(recipeFileName('x'))!.props).toEqual({ kind: 'recipe', id: 'x', updated: A.get('x')!.updated, deleted: false, purged: false })
    const rb = await B.sync()
    expect(rb).toMatchObject({ state: 'synced', downloaded: 2, uploaded: 0 })
    expect(B.get('x')!.plainText).toBe('Борщ')
    await settleAndCheck(world, [A, B])
  })

  it('cloud files never contain the device-only dirty flag', async () => {
    const [world, A] = await pair()
    await A.edit('x', 'one')
    await A.sync()
    expect(world.storage.files().get(recipeFileName('x'))!.body).not.toContain('dirty')
  })

  it('an edit on A appears on B; nothing re-downloads when nothing changed', async () => {
    const [world, A, B] = await pair()
    await A.edit('x', 'v1')
    await A.sync()
    await B.sync()
    await A.edit('x', 'v2')
    await A.sync()
    world.storage.resetCounts()
    const r = await B.sync()
    expect(r.downloaded).toBe(1)
    expect(B.get('x')!.plainText).toBe('v2')
    world.storage.resetCounts()
    const again = await B.sync()
    expect(again).toMatchObject({ downloaded: 0, uploaded: 0 })
    expect(world.storage.calls).toEqual({ listChanges: 1, read: 0, write: 0, remove: 0 })
    await settleAndCheck(world, [A, B])
  })

  it('a second edit after a sync is not mistaken for a conflict', async () => {
    const [world, A, B] = await pair()
    await A.edit('x', 'v1')
    await A.sync()
    await A.edit('x', 'v2')
    await A.sync()
    await A.edit('x', 'v3')
    const r = await A.sync()
    expect(r.conflictCopies).toBe(0)
    await settleAndCheck(world, [A, B])
    expect(B.local.allRecipes()).toHaveLength(1)
  })
})

describe('conflicts: both sides edited without seeing each other', () => {
  // Every order of "who edits first" × "who syncs first" must keep both texts.
  it.each([
    ['A edits first, A syncs first', 'A', 'A'],
    ['A edits first, B syncs first', 'A', 'B'],
    ['B edits first, A syncs first', 'B', 'A'],
    ['B edits first, B syncs first', 'B', 'B'],
  ])('%s', async (_, firstEditor, firstSyncer) => {
    const [world, A, B] = await pair()
    await A.edit('x', 'original')
    await A.sync()
    await B.sync()
    const [e1, e2] = firstEditor === 'A' ? [A, B] : [B, A]
    await e1.edit('x', `${e1.name}-text`)
    await e2.edit('x', `${e2.name}-text`)
    const [s1, s2] = firstSyncer === 'A' ? [A, B] : [B, A]
    await s1.sync()
    const r = await s2.sync()
    expect(r.conflictCopies).toBe(1)
    await settleAndCheck(world, [A, B])
    // The later edit holds the original id; the other text lives on as a copy.
    expect(A.get('x')!.plainText).toBe(`${e2.name}-text`)
    const copy = A.local.allRecipes().find((x) => x.id !== 'x')!
    expect(copy.plainText).toBe(`${e1.name}-text`)
    const origin = s2 === e1 ? 'this-device' : 'other-device'
    expect(copy.title).toBe(conflictTitle(`${e1.name}-text`, origin))
    expect(A.local.allRecipes()).toHaveLength(2)
  })

  it('the same change on both sides makes no copy', async () => {
    const [world, A, B] = await pair()
    await A.edit('x', 'original')
    await A.sync()
    await B.sync()
    await A.edit('x', 'same')
    await B.edit('x', 'same')
    await A.sync()
    const r = await B.sync()
    expect(r.conflictCopies).toBe(0)
    await settleAndCheck(world, [A, B])
    expect(A.local.allRecipes()).toHaveLength(1)
  })

  it('the very same id written on two never-synced devices (e.g. one backup restored twice) is merged', async () => {
    const [world, A, B] = await pair()
    await A.edit('x', 'from backup')
    B.local.appPut(A.get('x')!)
    await A.sync()
    const r = await B.sync()
    expect(r.conflictCopies).toBe(0)
    await settleAndCheck(world, [A, B])
    expect(B.local.allRecipes()).toHaveLength(1)
  })

  it('the copy takes the photos with new ids, so purging the original cannot take them', async () => {
    const [world, A, B] = await pair()
    await A.edit('x', 'original')
    await A.addImage('x', 'img1')
    await A.sync()
    await B.sync()
    await A.edit('x', 'A-text')
    await B.edit('x', 'B-text')
    await B.sync()
    await A.sync() // A's text loses → copy with re-keyed photo
    const copy = A.local.allRecipes().find((r) => r.id !== 'x')!
    expect(copy.imageIds).toHaveLength(1)
    expect(copy.imageIds[0]).not.toBe('img1')
    await settleAndCheck(world, [A, B])
    await B.purge('x')
    await settleAndCheck(world, [A, B])
    expect(world.storage.files().has(imageFileName(copy.imageIds[0]))).toBe(true)
    expect(world.storage.files().has(imageFileName('img1'))).toBe(false)
    expect(B.local.allImages().map((i) => i.id)).toEqual([copy.imageIds[0]])
  })
})

describe('deletion', () => {
  it('delete on A moves the recipe to the trash on B', async () => {
    const [world, A, B] = await pair()
    await A.edit('x', 'soup')
    await A.sync()
    await B.sync()
    await A.remove('x')
    await A.sync()
    await B.sync()
    expect(B.get('x')).toMatchObject({ deleted: true, plainText: 'soup' })
    expect(world.storage.files().get(recipeFileName('x'))!.props.deleted).toBe(true)
    await settleAndCheck(world, [A, B])
  })

  // The decision table for "one side deleted, the other edited / deleted", in both sync orders.
  it.each([
    // [what A does, what B does (later), expected deleted on x, copies]
    ['delete', 'edit', false, 0],
    ['edit', 'delete', true, 1],
    ['delete', 'delete', true, 0],
  ] as const)('A %s, then B %s (concurrently)', async (aDoes, bDoes, deleted, copies) => {
    for (const firstSync of ['A', 'B']) {
      const [world, A, B] = await pair()
      await A.edit('x', 'base text')
      await A.sync()
      await B.sync()
      if (aDoes === 'delete') await A.remove('x')
      else await A.edit('x', 'A edit')
      if (bDoes === 'delete') await B.remove('x')
      else await B.edit('x', 'B edit')
      const [s1, s2] = firstSync === 'A' ? [A, B] : [B, A]
      await s1.sync()
      const r = await s2.sync()
      expect(r.conflictCopies).toBe(copies)
      await settleAndCheck(world, [A, B])
      expect(A.get('x')!.deleted).toBe(deleted)
      expect(A.local.allRecipes()).toHaveLength(1 + copies)
      if (aDoes === 'edit' && bDoes === 'delete') {
        // The loser's text is not lost: A's edit lives on as a live copy.
        expect(A.local.allRecipes().find((x) => x.id !== 'x')).toMatchObject({ plainText: 'A edit', deleted: false })
      }
    }
  })

  it('restoring from the trash travels like any edit', async () => {
    const [world, A, B] = await pair()
    await A.edit('x', 'soup')
    await A.remove('x')
    await settleAndCheck(world, [A, B])
    await B.restore('x')
    await settleAndCheck(world, [A, B])
    expect(A.get('x')!.deleted).toBe(false)
  })
})

describe('purge and resurrection', () => {
  it('a purged tombstone travels, the photos go from the cloud and from B', async () => {
    const [world, A, B] = await pair()
    await A.edit('x', 'cake')
    await A.addImage('x', 'p1')
    await A.addImage('x', 'p2')
    await settleAndCheck(world, [A, B])
    expect(B.local.allImages()).toHaveLength(2)
    await A.remove('x')
    await A.purge('x')
    await A.sync()
    const file = world.storage.files().get(recipeFileName('x'))!
    const body = JSON.parse(file.body as string) as Record<string, unknown>
    expect(Object.keys(body).sort()).toEqual(['deleted', 'history', 'id', 'purged', 'title', 'updated'])
    expect(body).toMatchObject({ id: 'x', title: 'cake', updated: A.get('x')!.updated, deleted: true, purged: true })
    expect(world.storage.files().has(imageFileName('p1'))).toBe(false)
    expect(world.storage.files().has(imageFileName('p2'))).toBe(false)
    expect(A.local.allImages()).toHaveLength(0)
    await B.sync()
    expect(B.get('x')).toMatchObject({ purged: true, deleted: true, plainText: '' })
    expect(B.local.allImages()).toHaveLength(0)
    await settleAndCheck(world, [A, B])
  })

  it('photos of a purged recipe are removed from the cloud even when the device already dropped them', async () => {
    const [world, A, B] = await pair()
    await A.edit('x', 'cake')
    await A.addImage('x', 'p1')
    await settleAndCheck(world, [A, B])
    await A.local.deleteImages(['p1'])
    await A.purge('x')
    await A.sync()
    expect(world.storage.files().has(imageFileName('p1'))).toBe(false)
  })

  it('an old clean device does not resurrect a purged recipe', async () => {
    const [world, A, B] = await pair()
    await A.edit('x', 'cake')
    await A.addImage('x', 'p1')
    await settleAndCheck(world, [A, B])
    // B goes offline for a long time; A deletes and later purges.
    await A.remove('x')
    await A.sync()
    await A.purge('x')
    await A.sync()
    const r = await B.sync()
    expect(r.state).toBe('synced')
    expect(B.get('x')!.purged).toBe(true)
    expect(B.local.allImages()).toHaveLength(0)
    expect(JSON.parse(world.storage.files().get(recipeFileName('x'))!.body as string).purged).toBe(true)
    await settleAndCheck(world, [A, B])
  })

  it('an old device with an unsynced edit keeps its text as a copy, the tombstone stays', async () => {
    const [world, A, B] = await pair()
    await A.edit('x', 'cake')
    await settleAndCheck(world, [A, B])
    await B.edit('x', 'cake, edited offline long ago')
    await A.remove('x')
    await A.purge('x')
    await A.sync()
    const r = await B.sync()
    expect(r.conflictCopies).toBe(1)
    expect(B.get('x')!.purged).toBe(true)
    await settleAndCheck(world, [A, B])
    const copy = A.local.allRecipes().find((x) => x.id !== 'x')!
    expect(copy).toMatchObject({ plainText: 'cake, edited offline long ago', deleted: false, purged: false })
  })

  it('a stale device re-uploading after a wipe cannot resurrect what another device purged', async () => {
    const [world, A, B] = await pair()
    await A.edit('x', 'cake')
    await settleAndCheck(world, [A, B])
    await A.remove('x')
    await A.purge('x')
    await A.sync()
    world.storage.wipe()
    // B (still holding the live recipe) restores the cloud first…
    const rb = await B.sync()
    expect(rb.restoredRemote).toBe(true)
    // …but A's tombstone is newer and wins everywhere.
    await settleAndCheck(world, [A, B])
    expect(B.get('x')!.purged).toBe(true)
  })
})

describe('a missing cloud file is not a deletion (§5, §19.4)', () => {
  it.each([
    ['folder recreated (full listing)', false],
    ['removals reported incrementally', true],
  ])('wiped cloud, %s: data is re-uploaded with restoredRemote', async (_, reportRemovals) => {
    const [world, A, B] = await pair()
    await A.edit('x', 'one')
    await A.edit('y', 'two')
    await A.addImage('x', 'p1')
    await A.local.putCategories({ items: [{ id: 'c', name: 'Супи', emoji: '' }], updated: world.tick(), dirty: true }, null)
    await settleAndCheck(world, [A, B])
    world.storage.wipe({ reportRemovals })
    const r = await A.sync()
    expect(r.restoredRemote).toBe(true)
    expect(r.uploaded).toBe(3)
    expect(r.imagesUploaded).toBe(1)
    expect(A.engine.getStatus().message).toBe('restoring-remote')
    expect([...world.storage.files().keys()].sort()).toEqual(
      [CATEGORIES_FILE, imageFileName('p1'), recipeFileName('x'), recipeFileName('y')].sort(),
    )
    expect(A.local.allRecipes()).toHaveLength(2)
    const rb = await B.sync()
    expect(B.local.allRecipes()).toHaveLength(2)
    expect(rb.state).toBe('synced')
    await settleAndCheck(world, [A, B])
  })

  it('an empty cloud never erases a device, even a device that has synced before', async () => {
    const world = createWorld()
    const A = await world.device('A')
    await A.edit('x', 'one')
    await A.sync()
    world.storage.wipe()
    // Simulate an implementation that also lost track of the cursor.
    await A.local.setSyncState({ ...(await A.local.getSyncState()), cursor: null })
    await A.sync()
    expect(A.get('x')!.plainText).toBe('one')
    expect(world.storage.files().size).toBe(1)
  })

  it('a brand-new device with an empty database and an empty cloud: nothing happens, no error', async () => {
    const world = createWorld()
    const A = await world.device('A')
    const r = await A.sync()
    expect(r).toMatchObject({ state: 'synced', uploaded: 0, downloaded: 0, restoredRemote: false })
    expect(world.storage.files().size).toBe(0)
  })

  it('first upload of never-synced data is not reported as a restore', async () => {
    const world = createWorld()
    const A = await world.device('A')
    await A.edit('x', 'one')
    expect((await A.sync()).restoredRemote).toBe(false)
  })

  it('a single file removed from the cloud is put back', async () => {
    const [world, A, B] = await pair()
    await A.edit('x', 'one')
    await A.edit('y', 'two')
    await settleAndCheck(world, [A, B])
    await world.storage.remove(recipeFileName('y'))
    const r = await B.sync()
    expect(r.restoredRemote).toBe(true)
    expect(world.storage.files().has(recipeFileName('y'))).toBe(true)
    await settleAndCheck(world, [A, B])
  })

  it('a corrupt cloud file is replaced by a local version at least as new', async () => {
    const [world, A, B] = await pair()
    await A.edit('x', 'one')
    await settleAndCheck(world, [A, B])
    const p = world.storage.files().get(recipeFileName('x'))!.props
    await world.storage.write(recipeFileName('x'), '{not json', { ...p, updated: p.updated - 1 })
    await B.sync()
    expect(B.get('x')!.plainText).toBe('one')
    expect(JSON.parse(world.storage.files().get(recipeFileName('x'))!.body as string).plainText).toBe('one')
  })

  it('a corrupt but NEWER cloud file is not overwritten by an older local version; the cursor stays', async () => {
    const [world, A, B] = await pair()
    await A.edit('x', 'one')
    await settleAndCheck(world, [A, B])
    const p = world.storage.files().get(recipeFileName('x'))!.props
    await world.storage.write(recipeFileName('x'), '{not json', { ...p, updated: p.updated + 1 })
    const cursorBefore = (await B.local.getSyncState()).cursor
    const r = await B.sync()
    expect(r.incomplete).toBe(true)
    expect(world.storage.files().get(recipeFileName('x'))!.body).toBe('{not json')
    expect(B.get('x')!.plainText).toBe('one')
    expect((await B.local.getSyncState()).cursor).toBe(cursorBefore)
  })
})

describe('first meeting of a device with an account', () => {
  it('union of both sides', async () => {
    const world = createWorld()
    const A = await world.device('A')
    await A.edit('a1', 'from A')
    await A.sync()
    // B collected recipes without signing in; then the same person signs in there.
    const B = await world.device('B')
    await B.auth.signOut()
    await B.edit('b1', 'from B offline')
    expect((await B.sync()).state).toBe('local-only')
    await B.auth.signIn()
    const r = await B.sync()
    expect(r).toMatchObject({ state: 'synced', uploaded: 1, downloaded: 1 })
    expect((await B.local.getSyncState()).ownerId).toBe('emu-anna')
    await settleAndCheck(world, [A, B])
    expect(A.texts().sort()).toEqual(['from A', 'from B offline'])
  })
})

describe('images', () => {
  it('upload dirty, download missing with at most 3 at a time', async () => {
    const world = createWorld({ delay: () => new Promise((r) => setTimeout(r, 1)) })
    const A = await world.device('A')
    const B = await world.device('B')
    await A.edit('x', 'gallery')
    for (let i = 0; i < 8; i++) await A.addImage('x', `p${i}`, [i, i, i])
    const ra = await A.sync()
    expect(ra.imagesUploaded).toBe(8)
    expect(A.local.allImages().every((i) => !i.dirty)).toBe(true)
    world.storage.resetCounts()
    const rb = await B.sync()
    expect(rb.imagesDownloaded).toBe(8)
    expect(world.storage.maxConcurrentReads()).toBeLessThanOrEqual(3)
    expect(world.storage.maxConcurrentReads()).toBeGreaterThan(1)
    const p3 = B.local.allImages().find((i) => i.id === 'p3')!
    expect(p3).toMatchObject({ recipeId: 'x', mime: 'image/webp', width: 10, height: 10, dirty: false })
    expect([...p3.bytes]).toEqual([3, 3, 3])
  })

  it('a failed photo does not fail the sync and is fetched next time', async () => {
    const [world, A, B] = await pair()
    await A.edit('x', 'gallery')
    await A.addImage('x', 'p1')
    await A.addImage('x', 'p2')
    await A.sync()
    // B's calls: listChanges, read recipe, read photo ← fails, read photo
    world.storage.failAtCall(3, 'error')
    const r1 = await B.sync()
    expect(r1.state).toBe('synced')
    expect(B.get('x')).toBeDefined()
    expect(r1.imagesFailed).toBe(1)
    expect(B.local.allImages()).toHaveLength(1)
    const r2 = await B.sync()
    expect(r2.imagesDownloaded).toBe(1)
    expect(B.local.allImages()).toHaveLength(2)
  })

  it('a photo the other device has not uploaded yet is simply retried later', async () => {
    const [world, A, B] = await pair()
    await A.edit('x', 'gallery')
    await A.addImage('x', 'p1')
    await A.sync()
    await world.storage.remove(imageFileName('p1'))
    const r = await B.sync()
    expect(r.state).toBe('synced')
    expect(r.imagesFailed).toBe(1)
    // A notices the missing photo on its next full look and re-uploads (removal was reported).
    const ra = await A.sync()
    expect(ra.imagesUploaded).toBe(1)
    expect((await B.sync()).imagesDownloaded).toBe(1)
  })

  it('images of purged recipes are never downloaded', async () => {
    const [world, A, B] = await pair()
    await A.edit('x', 'cake')
    await A.addImage('x', 'p1')
    await A.sync()
    // A purges without the cloud learning about the photo removal (simulates the photo lingering).
    const props = world.storage.files().get(imageFileName('p1'))!.props
    await A.purge('x')
    await A.sync()
    await world.storage.write(imageFileName('p1'), new Uint8Array([1]), props)
    world.storage.resetCounts()
    await B.sync()
    expect(B.local.allImages()).toHaveLength(0)
  })

  it('offline during photo downloads keeps the recipes and reports offline', async () => {
    const [world, A, B] = await pair()
    await A.edit('x', 'gallery')
    await A.addImage('x', 'p1')
    await A.sync()
    // B's calls: listChanges, read recipe, read photo ← offline here
    world.storage.failAtCall(3, 'offline')
    const r1 = await B.sync()
    expect(r1.state).toBe('offline')
    expect(B.get('x')!.plainText).toBe('gallery')
    expect(B.local.allImages()).toHaveLength(0)
    expect((await B.sync()).state).toBe('synced')
    expect(B.local.allImages()).toHaveLength(1)
  })
})

describe('categories and settings', () => {
  it('last write wins in both directions; default categories (updated 0) always lose', async () => {
    const [world, A, B] = await pair()
    await A.local.putCategories({ items: [{ id: 'c1', name: 'Мої супи', emoji: '🍲' }], updated: world.tick(), dirty: true }, null)
    await A.local.putSettings({ values: { theme: 'dark' }, updated: world.tick(), dirty: true }, null)
    await A.sync()
    // B starts with untouched defaults.
    await B.local.putCategories({ items: [{ id: 'd', name: 'Випічка', emoji: '' }], updated: 0, dirty: false }, null)
    await B.sync()
    expect((await B.local.getCategories())!.items[0].name).toBe('Мої супи')
    expect((await B.local.getSettings())!.values).toEqual({ theme: 'dark' })

    // Concurrent edits: the later one wins (no copies for single records).
    const a = (await A.local.getCategories())!
    await A.local.putCategories({ ...a, items: [{ id: 'c1', name: 'A', emoji: '' }], updated: world.tick(), dirty: true }, a.updated)
    const b = (await B.local.getCategories())!
    await B.local.putCategories({ ...b, items: [{ id: 'c1', name: 'B', emoji: '' }], updated: world.tick(), dirty: true }, b.updated)
    await B.sync()
    await A.sync()
    await B.sync()
    expect((await A.local.getCategories())!.items[0].name).toBe('B')
    expect((await B.local.getCategories())!).toMatchObject({ dirty: false })
    expect(world.storage.files().get(CATEGORIES_FILE)!.props.kind).toBe('categories')
    expect(world.storage.files().get(SETTINGS_FILE)!.props.kind).toBe('settings')
  })
})

describe('account switch (§5)', () => {
  async function setup() {
    const world = createWorld()
    const anna = await world.device('A', 'anna')
    await anna.edit('x', 'Anna recipe')
    await anna.sync()
    // Olena has her own cloud data.
    const other = createMemoryStorage()
    return { world, anna, other }
  }

  it('data gathered without sign-in goes to the first who signs in', async () => {
    const world = createWorld()
    const local = createMemoryLocal()
    local.appPut(makeRecipe('x', 'offline', 5))
    const auth = createEmulatedAuth('olena', null)
    await auth.signIn()
    const engine = createSyncEngine({ local, storage: world.storage, auth, conflictTitle })
    await engine.syncNow()
    expect((await local.getSyncState()).ownerId).toBe('emu-olena')
    expect(world.storage.files().has(recipeFileName('x'))).toBe(true)
  })

  it('another person signs in, everything synced but recipes on the device: still asks (§19.4), then switches', async () => {
    const { anna, other } = await setup()
    const olenaCloud = other
    await olenaCloud.write(recipeFileName('o'), encodeRecipe({ ...makeRecipe('o', 'Olena recipe', 10), dirty: false }, []), { kind: 'recipe', id: 'o', updated: 10, deleted: false, purged: false })
    const olena = createEmulatedAuth('olena', null)
    await olena.signIn()
    const engine = createSyncEngine({ local: anna.local, storage: olenaCloud, auth: olena, conflictTitle })
    const r = await engine.syncNow()
    expect(r.state).toBe('account-conflict')
    expect(r.accountConflict).toEqual({ pending: 0, recipes: 1, drafts: 0 })
    expect(engine.getStatus().accountConflict).toEqual({ pending: 0, recipes: 1, drafts: 0 })
    expect(olenaCloud.totalCalls()).toBe(1) // only the setup write
    const s = await engine.switchAccount()
    expect(s.state).toBe('synced')
    expect(anna.local.allRecipes().map((x) => x.plainText)).toEqual(['Olena recipe'])
    expect((await anna.local.getSyncState()).ownerId).toBe('emu-olena')
    // Anna's cloud was not touched.
    expect(olenaCloud.files().has(recipeFileName('x'))).toBe(false)
  })

  it('another person signs in on a device holding nothing of value (only tombstones): switches automatically', async () => {
    const { anna, other } = await setup()
    await anna.purge('x')
    await anna.sync()
    const olena = createEmulatedAuth('olena', null)
    await olena.signIn()
    const engine = createSyncEngine({ local: anna.local, storage: other, auth: olena, conflictTitle })
    expect((await engine.syncNow()).state).toBe('synced')
    expect(anna.local.allRecipes()).toHaveLength(0)
    expect((await anna.local.getSyncState()).ownerId).toBe('emu-olena')
  })

  it('drafts alone are enough to ask before switching', async () => {
    const world = createWorld()
    const anna = await world.device('A', 'anna')
    await anna.sync()
    anna.local.appPutDraft('new')
    const olena = createEmulatedAuth('olena', null)
    await olena.signIn()
    const engine = createSyncEngine({ local: anna.local, storage: createMemoryStorage(), auth: olena, conflictTitle })
    const r = await engine.syncNow()
    expect(r).toMatchObject({ state: 'account-conflict', accountConflict: { pending: 0, recipes: 0, drafts: 1 } })
    await engine.switchAccount()
    expect(await anna.local.countDrafts()).toBe(0)
  })

  it('another person signs in while there are unsynced changes: stops and reports, then switchAccount()', async () => {
    const { anna, other } = await setup()
    await anna.edit('x', 'Anna unsynced edit')
    await anna.edit('y', 'Anna unsynced new')
    const olena = createEmulatedAuth('olena', null)
    await olena.signIn()
    const engine = createSyncEngine({ local: anna.local, storage: other, auth: olena, conflictTitle })
    const r = await engine.syncNow()
    expect(r.state).toBe('account-conflict')
    expect(engine.getStatus()).toMatchObject({ state: 'account-conflict', pending: 2 })
    expect(other.totalCalls()).toBe(0)
    expect(anna.local.allRecipes()).toHaveLength(2)
    // Repeated syncs keep refusing.
    expect((await engine.syncNow()).state).toBe('account-conflict')
    const s = await engine.switchAccount()
    expect(s.state).toBe('synced')
    expect(anna.local.allRecipes()).toHaveLength(0)
    expect((await anna.local.getSyncState()).ownerId).toBe('emu-olena')
    expect(other.files().size).toBe(0)
  })

  it('the same person signing in again just syncs', async () => {
    const { anna } = await setup()
    await anna.auth.signOut()
    await anna.edit('y', 'while signed out')
    await anna.auth.signIn()
    expect((await anna.sync()).state).toBe('synced')
    expect(anna.local.allRecipes()).toHaveLength(2)
  })
})

describe('errors', () => {
  it('token dies mid-sync: needs-refresh, auth informed, nothing lost, continues after refresh', async () => {
    const [world, A, B] = await pair()
    for (let i = 0; i < 5; i++) await A.edit(`r${i}`, `text ${i}`)
    world.storage.failAtCall(3, 'auth')
    const r = await A.sync()
    expect(r.state).toBe('needs-refresh')
    expect(A.auth.getState().status).toBe('needs-refresh')
    expect(A.engine.getStatus().state).toBe('needs-refresh')
    expect(A.engine.getStatus().pending).toBeGreaterThan(0)
    // While the token is dead nothing is attempted.
    world.storage.resetCounts()
    expect((await A.sync()).state).toBe('needs-refresh')
    expect(world.storage.totalCalls()).toBe(0)
    await A.auth.signIn()
    expect((await A.sync()).state).toBe('synced')
    expect(A.engine.getStatus().pending).toBe(0)
    await settleAndCheck(world, [A, B])
  })

  it('offline: state offline with the pending count, then recovers', async () => {
    const [world, A, B] = await pair()
    await A.edit('x', 'one')
    await A.edit('y', 'two')
    world.storage.failNext('offline')
    const r = await A.sync()
    expect(r.state).toBe('offline')
    expect(A.engine.getStatus()).toMatchObject({ state: 'offline', pending: 2 })
    await settleAndCheck(world, [A, B])
  })

  it('rate limit: pauses with backoff (or Retry-After) and retries', async () => {
    const waits: number[] = []
    const world = createWorld()
    const A = await world.device('A', 'anna', { sleep: async (ms) => void waits.push(ms) })
    await A.edit('x', 'one')
    world.storage.failNext('rate-limit', { op: 'write', times: 3 })
    world.storage.failNext('rate-limit', { op: 'listChanges', times: 1, retryAfterMs: 7000 })
    const r = await A.sync()
    expect(r.state).toBe('synced')
    expect(waits).toEqual([7000, 1000, 2000, 4000])
    expect(world.storage.files().has(recipeFileName('x'))).toBe(true)
  })

  it('rate limit that never ends: bounded retries, error, next sync fine', async () => {
    const waits: number[] = []
    const world = createWorld()
    const A = await world.device('A', 'anna', { sleep: async (ms) => void waits.push(ms), maxRetries: 3 })
    await A.edit('x', 'one')
    world.storage.failNext('rate-limit', { op: 'write', times: 100 })
    const r = await A.sync()
    expect(r.state).toBe('error')
    expect(A.engine.getStatus()).toMatchObject({ state: 'error', message: 'rate-limited', pending: 1 })
    expect(waits).toHaveLength(3)
    world.storage.clearFailures()
    expect((await A.sync()).state).toBe('synced')
  })

  it('generic failure: error state with message, nothing lost', async () => {
    const [world, A, B] = await pair()
    await A.edit('x', 'one')
    world.storage.failNext('error', { op: 'write' })
    const r = await A.sync()
    expect(r.state).toBe('error')
    expect(A.engine.getStatus().message).toBe('Injected failure')
    await settleAndCheck(world, [A, B])
  })
})

describe('crash in the middle at every step, then resume', () => {
  // A rich two-device scenario; we count its storage calls in a clean run, then fail at each
  // call index (before and after the effect) and check that the next runs repair everything.
  async function scenario(world: World) {
    const A = await world.device('A')
    const B = await world.device('B')
    await A.edit('k', 'kept')
    await A.edit('d', 'to delete')
    await A.edit('p', 'to purge')
    await A.addImage('p', 'pp')
    await A.edit('c', 'conflicted base')
    await A.addImage('c', 'cp')
    await A.sync()
    await B.sync()
    // Offline work on both devices.
    await A.edit('c', 'A conflict text')
    await A.remove('d')
    await A.purge('p')
    await A.edit('n', 'new on A')
    await A.addImage('n', 'np')
    await A.local.putCategories({ items: [{ id: 'z', name: 'Z', emoji: '' }], updated: world.tick(), dirty: true }, null)
    await B.edit('c', 'B conflict text')
    await B.edit('m', 'new on B')
    await B.addImage('m', 'mp')
    await B.sync()
    return { A, B }
  }

  async function countCalls(): Promise<number> {
    const world = createWorld()
    const { A } = await scenario(world)
    world.storage.resetCounts()
    await A.sync()
    return world.storage.totalCalls()
  }

  it('fails at each call, before and after the effect, and always converges without loss', async () => {
    const n = await countCalls()
    expect(n).toBeGreaterThan(8)
    for (const afterEffect of [false, true]) {
      for (let k = 1; k <= n; k++) {
        const world = createWorld()
        const { A, B } = await scenario(world)
        world.storage.failAtCall(k, 'error', { afterEffect })
        const r = await A.sync()
        // A failed photo download is the one failure that does not fail the run.
        if (r.state === 'synced') expect(r.imagesFailed, `k=${k}`).toBeGreaterThan(0)
        else expect(r.state, `k=${k} afterEffect=${afterEffect}`).toBe('error')
        try {
          await settleAndCheck(world, [A, B])
        } catch (err) {
          throw new Error(`k=${k} afterEffect=${afterEffect}: ${(err as Error).message}`)
        }
        // Exactly one conflict copy, never duplicated by the retry.
        expect(A.local.allRecipes().filter((x) => x.title.includes('[copy')).length, `k=${k}`).toBe(1)
        expect(A.get('p')!.purged).toBe(true)
        expect(world.storage.files().has(imageFileName('pp'))).toBe(false)
        expect(A.local.allImages().map((i) => i.id).sort()).toEqual(B.local.allImages().map((i) => i.id).sort())
      }
    }
  })

  it('a crash after an upload but before marking clean does not create a copy', async () => {
    const [world, A, B] = await pair()
    await A.edit('x', 'one')
    // listChanges = call 1, write = call 2 (succeeds on the server, answer lost)
    world.storage.failAtCall(2, 'offline', { afterEffect: true })
    expect((await A.sync()).state).toBe('offline')
    expect(A.get('x')!.dirty).toBe(true)
    const r = await A.sync()
    expect(r.conflictCopies).toBe(0)
    expect(A.get('x')!.dirty).toBe(false)
    await settleAndCheck(world, [A, B])
    expect(A.local.allRecipes()).toHaveLength(1)
  })
})

describe('edits during a sync', () => {
  it('a change made while the upload is in flight stays dirty and goes up next time', async () => {
    const [world, A, B] = await pair()
    await A.edit('x', 'v1')
    await A.sync()
    await A.edit('x', 'v1b')
    const origWrite = world.storage.write.bind(world.storage)
    let first = true
    world.storage.write = async (...args) => {
      if (first) {
        first = false
        await A.edit('x', 'v2 typed during sync')
      }
      return origWrite(...args)
    }
    await A.sync()
    expect(A.get('x')).toMatchObject({ plainText: 'v2 typed during sync', dirty: true })
    world.storage.write = origWrite
    await settleAndCheck(world, [A, B])
    expect(B.get('x')!.plainText).toBe('v2 typed during sync')
    expect(B.local.allRecipes()).toHaveLength(1)
  })

  it('a change made while a download is in flight is not overwritten', async () => {
    const [world, A, B] = await pair()
    await A.edit('x', 'v1')
    await settleAndCheck(world, [A, B])
    await A.edit('x', 'v2 from A')
    await A.sync()
    const origRead = world.storage.read.bind(world.storage)
    let once = true
    world.storage.read = async (name) => {
      const out = await origRead(name)
      if (once) {
        once = false
        await B.edit('x', 'B typed during download')
      }
      return out
    }
    const r = await B.sync()
    world.storage.read = origRead
    expect(r.incomplete).toBe(true)
    expect(B.get('x')!.plainText).toBe('B typed during download')
    await settleAndCheck(world, [A, B])
  })
})

describe('runs and status', () => {
  it('no parallel runs: calls during a run are coalesced into one follow-up', async () => {
    let release: () => void = () => {}
    let gate: Promise<void> | null = null
    const world = createWorld({ delay: () => gate ?? Promise.resolve() })
    const A = await world.device('A')
    await A.edit('x', 'one')
    gate = new Promise((r) => (release = r))
    const p1 = A.sync()
    const p2 = A.sync()
    const p3 = A.sync()
    expect(p2).toBe(p3)
    await Promise.resolve()
    gate = null
    release()
    const [r1, r2] = await Promise.all([p1, p2, p3])
    expect(r1.state).toBe('synced')
    expect(r2.state).toBe('synced')
    expect(world.storage.calls.listChanges).toBe(2)
  })

  it('reports syncing with progress, then synced with lastSyncedAt and pending 0', async () => {
    const world = createWorld()
    const A = await world.device('A')
    await A.edit('x', 'one')
    const seen: SyncStatus[] = []
    A.engine.subscribe((s) => seen.push(s))
    expect((await A.engine.refreshStatus()).pending).toBe(1)
    await A.sync()
    expect(seen.some((s) => s.state === 'syncing' && s.progress !== undefined)).toBe(true)
    const last = A.engine.getStatus()
    expect(last).toMatchObject({ state: 'synced', pending: 0 })
    expect(last.lastSyncedAt).not.toBeNull()
    expect(last.progress).toBeUndefined()
  })

  it('local-only when the cloud is disabled or nobody is signed in', async () => {
    const local = createMemoryLocal()
    local.appPut(makeRecipe('x', 'one', 5))
    const storage = createMemoryStorage()
    const engine = createSyncEngine({ local, storage, auth: createDisabledAuth(), conflictTitle })
    expect(engine.getStatus().state).toBe('local-only')
    const r = await engine.syncNow()
    expect(r.state).toBe('local-only')
    expect(engine.getStatus()).toMatchObject({ state: 'local-only', pending: 1 })
    expect(storage.totalCalls()).toBe(0)
  })

  it('follows sign-in changes between runs', async () => {
    const world = createWorld()
    const A = await world.device('A')
    A.auth.expire()
    expect(A.engine.getStatus().state).toBe('needs-refresh')
    await A.auth.signOut()
    expect(A.engine.getStatus().state).toBe('local-only')
  })

  it('a tombstone downloaded first is complete enough to be re-uploaded later', async () => {
    const world = createWorld()
    const A = await world.device('A')
    const t = world.tick()
    await world.storage.write(recipeFileName('g'), encodeRecipe({ ...tombstone('g', 'gone', t), dirty: false }, []), { kind: 'recipe', id: 'g', updated: t, deleted: true, purged: true })
    await A.sync()
    expect(A.get('g')).toMatchObject({ purged: true, title: 'gone' })
    world.storage.wipe()
    await A.sync()
    expect(JSON.parse(world.storage.files().get(recipeFileName('g'))!.body as string)).toMatchObject({ purged: true, title: 'gone' })
  })
})
