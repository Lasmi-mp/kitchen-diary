import { describe, expect, it } from 'vitest'
import type { AuthState } from '../auth/types'
import { appToProps, createDriveStorage, driveMapKey, propsToApp } from './drive-storage'
import { createFakeDrive } from './drive-fake'
import { createWorld, settleAndCheck } from './test-kit'
import { AuthRequiredError, OfflineError, RateLimitError, StorageError, type RemoteProps } from './storage'

function memoryStore() {
  const data = new Map<string, string>()
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  }
}

function fakeAuth(id: string | null = 'user-1', token: string | null = 'tok') {
  const state = { id, token }
  return {
    state,
    getToken: async () => state.token,
    getState: (): AuthState => (state.id === null
      ? { status: 'signed-out', user: null }
      : { status: 'signed-in', user: { id: state.id, name: 'Test' } }),
  }
}

function setup(pageSize?: number) {
  const drive = createFakeDrive(pageSize)
  const auth = fakeAuth()
  const store = memoryStore()
  const storage = createDriveStorage(auth, { fetch: drive.fetch, store, online: () => true })
  return { drive, auth, store, storage }
}

const recipe = (id: string, updated: number, extra: Partial<RemoteProps> = {}): RemoteProps => ({ kind: 'recipe', id, updated, ...extra })
const names = (entries: { name: string }[]) => entries.map((e) => e.name).sort()

describe('props ⇄ appProperties', () => {
  it('writes strings, leaves undefined out, and reads them back', () => {
    const props: RemoteProps = { kind: 'image', id: 'i1', updated: 1700000000123, recipeId: 'r1', mime: 'image/webp', width: 800, height: 600 }
    const app = propsToApp(props, false)
    expect(app).toEqual({ kind: 'image', id: 'i1', updated: '1700000000123', recipeId: 'r1', mime: 'image/webp', width: '800', height: '600' })
    expect(appToProps(app as Record<string, string>)).toEqual(props)
  })

  it('an update clears the keys the new version does not have', () => {
    const app = propsToApp(recipe('r1', 5), true)
    expect(app.deleted).toBeNull()
    expect(app.purged).toBeNull()
    expect(app.prev).toBeNull()
  })

  it('booleans survive, and a missing or wrong required key gives null', () => {
    expect(appToProps({ kind: 'recipe', id: 'r1', updated: '7', deleted: 'true', purged: 'false', prev: '3' }))
      .toEqual({ kind: 'recipe', id: 'r1', updated: 7, deleted: true, purged: false, prev: 3 })
    expect(appToProps(undefined)).toBeNull()
    expect(appToProps({ kind: 'recipe', id: 'r1' })).toBeNull()
    expect(appToProps({ kind: 'recipe', id: 'r1', updated: 'soon' })).toBeNull()
    expect(appToProps({ kind: 'movie', id: 'r1', updated: '1' })).toBeNull()
    expect(appToProps({ kind: 'recipe', id: '', updated: '1' })).toBeNull()
  })
})

describe('Drive storage: files', () => {
  it('writes a recipe and a photo, reads them back unchanged', async () => {
    const { storage, drive } = setup()
    const body = JSON.stringify({ id: 'r1', title: 'Борщ із пампушками' })
    const entry = await storage.write('r-r1.json', body, recipe('r1', 10, { prev: 4 }))
    expect(entry).toEqual({ name: 'r-r1.json', props: recipe('r1', 10, { prev: 4 }), removed: false })

    const bytes = Uint8Array.from({ length: 300 }, (_, i) => i % 256)
    await storage.write('i-p1.webp', bytes, { kind: 'image', id: 'p1', updated: 11, recipeId: 'r1', mime: 'image/webp', width: 4, height: 3 })

    const back = await storage.read('r-r1.json')
    expect(back?.body).toBe(body)
    expect(back?.entry.props).toEqual(recipe('r1', 10, { prev: 4 }))
    const photo = await storage.read('i-p1.webp')
    expect(photo?.body).toBeInstanceOf(Uint8Array)
    expect(Array.from(photo!.body as Uint8Array)).toEqual(Array.from(bytes))
    expect(photo?.entry.props?.width).toBe(4)
    expect(drive.byName('i-p1.webp')[0].mime).toBe('image/webp')
    expect(drive.requests.every((r) => r.token === 'Bearer tok')).toBe(true)
  })

  it('a second write updates the same file and clears properties that are gone', async () => {
    const { storage, drive } = setup()
    await storage.write('r-r1.json', '{"v":1}', recipe('r1', 10, { deleted: true, prev: 3 }))
    await storage.write('r-r1.json', '{"v":2}', recipe('r1', 20))
    expect(drive.byName('r-r1.json')).toHaveLength(1)
    expect(drive.byName('r-r1.json')[0].appProperties).toEqual({ kind: 'recipe', id: 'r1', updated: '20' })
    expect((await storage.read('r-r1.json'))?.body).toBe('{"v":2}')
  })

  it('reading or removing a missing file is not an error', async () => {
    const { storage } = setup()
    await storage.listChanges(null)
    expect(await storage.read('r-nope.json')).toBeNull()
    await expect(storage.remove('r-nope.json')).resolves.toBeUndefined()
  })

  it('a file another device removed is recreated by write and gone for read/remove', async () => {
    const { storage, drive } = setup()
    await storage.write('r-r1.json', '{}', recipe('r1', 1))
    drive.deleteById(drive.byName('r-r1.json')[0].id)
    expect(await storage.read('r-r1.json')).toBeNull()
    await storage.write('r-r1.json', '{"again":true}', recipe('r1', 2))
    expect(drive.byName('r-r1.json')).toHaveLength(1)
    drive.deleteById(drive.byName('r-r1.json')[0].id)
    await storage.write('r-r1.json', '{"third":true}', recipe('r1', 3))
    expect(drive.byName('r-r1.json')).toHaveLength(1)
    drive.deleteById(drive.byName('r-r1.json')[0].id)
    await expect(storage.remove('r-r1.json')).resolves.toBeUndefined()
  })

  it('with the map lost, a write finds the existing file instead of creating a twin', async () => {
    const { storage, drive, store, auth } = setup()
    await storage.write('categories.json', '{"v":1}', { kind: 'categories', id: 'categories', updated: 1 })
    store.data.clear()
    const fresh = createDriveStorage(auth, { fetch: drive.fetch, store, online: () => true })
    await fresh.write('categories.json', '{"v":2}', { kind: 'categories', id: 'categories', updated: 2 })
    expect(drive.byName('categories.json')).toHaveLength(1)
    expect((await fresh.read('categories.json'))?.body).toBe('{"v":2}')
  })
})

describe('Drive storage: listChanges', () => {
  it('first call lists everything over several pages with reset', async () => {
    const { storage, drive } = setup(2)
    for (let i = 1; i <= 5; i++) drive.put(`r-r${i}.json`, recipe(`r${i}`, i))
    const page = await storage.listChanges(null)
    expect(page.reset).toBe(true)
    expect(names(page.entries)).toEqual(['r-r1.json', 'r-r2.json', 'r-r3.json', 'r-r4.json', 'r-r5.json'])
    expect(page.entries.every((e) => !e.removed && e.props?.kind === 'recipe')).toBe(true)
    // The token is taken before the files are listed.
    const paths = drive.requests.map((r) => r.url.pathname)
    expect(paths.indexOf('/drive/v3/changes/startPageToken')).toBeLessThan(paths.indexOf('/drive/v3/files'))
  })

  it('then reports only what changed, including removals by name, over several pages', async () => {
    const { storage, drive } = setup(2)
    const a = drive.put('r-a.json', recipe('a', 1))
    drive.put('r-b.json', recipe('b', 1))
    const first = await storage.listChanges(null)

    drive.put('r-c.json', recipe('c', 2))
    drive.put('r-d.json', recipe('d', 2))
    drive.deleteById(a)
    await storage.write('r-b.json', '{}', recipe('b', 3))
    const page = await storage.listChanges(first.cursor)
    expect(page.reset).toBe(false)
    expect(names(page.entries)).toEqual(['r-a.json', 'r-b.json', 'r-c.json', 'r-d.json'])
    expect(page.entries.find((e) => e.name === 'r-a.json')).toEqual({ name: 'r-a.json', props: null, removed: true })
    expect(page.entries.find((e) => e.name === 'r-b.json')?.props?.updated).toBe(3)

    const quiet = await storage.listChanges(page.cursor)
    expect(quiet).toEqual({ entries: [], cursor: page.cursor, reset: false })
  })

  it('its own removal comes back as a removal, not as a reason to list everything', async () => {
    const { storage } = setup()
    await storage.write('r-a.json', '{}', recipe('a', 1))
    const first = await storage.listChanges(null)
    await storage.remove('r-a.json')
    const page = await storage.listChanges(first.cursor)
    expect(page).toMatchObject({ reset: false, entries: [{ name: 'r-a.json', props: null, removed: true }] })
    // Replaying the same cursor (the engine failed before saving it) gives the same answer.
    expect((await storage.listChanges(first.cursor)).reset).toBe(false)
  })

  it('a file removed and written again is reported as existing', async () => {
    const { storage } = setup()
    await storage.write('r-a.json', '{}', recipe('a', 1))
    const first = await storage.listChanges(null)
    await storage.remove('r-a.json')
    await storage.write('r-a.json', '{}', recipe('a', 5))
    const page = await storage.listChanges(first.cursor)
    expect(page.reset).toBe(false)
    expect(page.entries).toEqual([{ name: 'r-a.json', props: recipe('a', 5), removed: false }])
  })

  it('a removal it cannot name turns into a full listing', async () => {
    const { storage, drive } = setup()
    drive.put('r-a.json', recipe('a', 1))
    const first = await storage.listChanges(null)
    // Created and removed by another device between two looks.
    drive.deleteById(drive.put('r-ghost.json', recipe('ghost', 2)))
    const page = await storage.listChanges(first.cursor)
    expect(page.reset).toBe(true)
    expect(names(page.entries)).toEqual(['r-a.json'])
  })

  it('an expired or foreign cursor turns into a full listing', async () => {
    const { storage, drive } = setup()
    drive.put('r-a.json', recipe('a', 1))
    const first = await storage.listChanges(null)
    drive.expireTokens()
    expect((await storage.listChanges(first.cursor)).reset).toBe(true)
    expect((await storage.listChanges('not-a-token')).reset).toBe(true)
  })

  it('a wiped cloud is seen as an empty full listing', async () => {
    const { storage, drive } = setup()
    drive.put('r-a.json', recipe('a', 1))
    const first = await storage.listChanges(null)
    drive.files.clear()
    drive.expireTokens()
    expect(await storage.listChanges(first.cursor)).toMatchObject({ entries: [], reset: true })
  })

  it('a lost map makes the next listing full even with a valid cursor', async () => {
    const { storage, drive, store, auth } = setup()
    drive.put('r-a.json', recipe('a', 1))
    const first = await storage.listChanges(null)
    store.data.clear()
    const fresh = createDriveStorage(auth, { fetch: drive.fetch, store, online: () => true })
    expect((await fresh.listChanges(first.cursor)).reset).toBe(true)
  })

  it('twins with one name: the highest `updated` stands, the others are deleted', async () => {
    const { storage, drive } = setup()
    drive.put('categories.json', { kind: 'categories', id: 'categories', updated: 5 }, '{"old":true}')
    drive.put('categories.json', { kind: 'categories', id: 'categories', updated: 9 }, '{"new":true}')
    drive.put('categories.json', { kind: 'categories', id: 'categories', updated: 7 }, '{"mid":true}')
    const page = await storage.listChanges(null)
    expect(page.entries).toEqual([{ name: 'categories.json', props: { kind: 'categories', id: 'categories', updated: 9 }, removed: false }])
    expect(drive.byName('categories.json')).toHaveLength(1)
    expect((await storage.read('categories.json'))?.body).toBe('{"new":true}')
    // Its own clean-up does not force another full listing.
    expect((await storage.listChanges(page.cursor)).reset).toBe(false)
  })

  it('a twin that appears later is settled by a full listing', async () => {
    const { storage, drive } = setup()
    await storage.write('settings.json', '{"mine":1}', { kind: 'settings', id: 'settings', updated: 3 })
    const first = await storage.listChanges(null)
    drive.put('settings.json', { kind: 'settings', id: 'settings', updated: 8 }, '{"theirs":1}')
    const page = await storage.listChanges(first.cursor)
    expect(page.reset).toBe(true)
    expect(page.entries).toHaveLength(1)
    expect(page.entries[0].props?.updated).toBe(8)
    expect(drive.byName('settings.json')).toHaveLength(1)
  })

  it('a file without usable properties is listed with props null', async () => {
    const { storage, drive } = setup()
    drive.put('r-odd.json', recipe('odd', 1))
    drive.byName('r-odd.json')[0].appProperties = { kind: 'recipe' }
    const page = await storage.listChanges(null)
    expect(page.entries).toEqual([{ name: 'r-odd.json', props: null, removed: false }])
  })
})

describe('Drive storage: errors', () => {
  const errorRes = (status: number, reason: string, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify({ error: { message: reason, errors: [{ reason }] } }), { status, headers })

  it('no token → AuthRequiredError without any request', async () => {
    const { storage, drive, auth } = setup()
    auth.state.token = null
    await expect(storage.listChanges(null)).rejects.toBeInstanceOf(AuthRequiredError)
    expect(drive.requests).toHaveLength(0)
  })

  it('nobody signed in → AuthRequiredError', async () => {
    const { storage, auth } = setup()
    auth.state.id = null
    await expect(storage.read('r-a.json')).rejects.toBeInstanceOf(AuthRequiredError)
  })

  it('401 → AuthRequiredError', async () => {
    const { storage, drive } = setup()
    drive.failWith(() => errorRes(401, 'authError'))
    await expect(storage.listChanges(null)).rejects.toBeInstanceOf(AuthRequiredError)
  })

  it('429 and 403 rate limits → RateLimitError with Retry-After in ms', async () => {
    const { storage, drive } = setup()
    drive.failWith(() => errorRes(429, 'rateLimitExceeded', { 'Retry-After': '7' }))
    await expect(storage.listChanges(null)).rejects.toMatchObject({ name: 'RateLimitError', retryAfterMs: 7000 })
    drive.failWith(() => errorRes(403, 'userRateLimitExceeded'))
    const e = await storage.listChanges(null).catch((x: unknown) => x)
    expect(e).toBeInstanceOf(RateLimitError)
    expect((e as RateLimitError).retryAfterMs).toBeNull()
  })

  it('quota, permission and server errors → plain StorageError', async () => {
    const { storage, drive } = setup()
    for (const [status, reason] of [[403, 'storageQuotaExceeded'], [403, 'insufficientPermissions'], [500, 'backendError'], [503, 'x']] as const) {
      drive.failWith(() => errorRes(status, reason))
      const e = await storage.write('r-a.json', '{}', recipe('a', 1)).catch((x: unknown) => x)
      expect(e).toBeInstanceOf(StorageError)
      expect(e).not.toBeInstanceOf(RateLimitError)
      expect(e).not.toBeInstanceOf(AuthRequiredError)
      expect(e).not.toBeInstanceOf(OfflineError)
    }
  })

  it('a failed fetch, a hung request and an offline browser → OfflineError', async () => {
    const { storage, drive, auth } = setup()
    drive.failWith(() => 'network')
    await expect(storage.listChanges(null)).rejects.toBeInstanceOf(OfflineError)

    const hung = createDriveStorage(auth, {
      store: null, online: () => true, timeoutMs: 20,
      fetch: ((_u: RequestInfo | URL, init?: RequestInit) => new Promise((_res, rej) => {
        init!.signal!.addEventListener('abort', () => rej(new DOMException('Aborted', 'AbortError')))
      })) as typeof fetch,
    })
    await expect(hung.listChanges(null)).rejects.toBeInstanceOf(OfflineError)

    const before = drive.requests.length
    const offline = createDriveStorage(auth, { fetch: drive.fetch, store: null, online: () => false })
    await expect(offline.read('r-a.json')).rejects.toBeInstanceOf(OfflineError)
    expect(drive.requests.length).toBe(before)
  })

  it('an unreadable answer → StorageError', async () => {
    const { storage, drive } = setup()
    drive.failWith(() => new Response('<html>', { status: 200 }))
    const e = await storage.listChanges(null).catch((x: unknown) => x)
    expect(e).toBeInstanceOf(StorageError)
    expect(e).not.toBeInstanceOf(OfflineError)
  })
})

describe('Drive storage: accounts', () => {
  it('keeps one map per account and never mixes them', async () => {
    const { storage, drive, auth, store } = setup()
    await storage.write('r-a.json', '{}', recipe('a', 1))
    expect(store.data.has(driveMapKey('user-1'))).toBe(true)
    const idOfA = drive.byName('r-a.json')[0].id

    auth.state.id = 'user-2'
    // (The fake drive is one folder; a real second account would see none of these files.)
    drive.files.clear()
    await storage.write('r-a.json', '{}', recipe('a', 2))
    const map2 = JSON.parse(store.data.get(driveMapKey('user-2'))!) as { files: Record<string, string> }
    expect(Object.keys(map2.files)).not.toContain(idOfA)
    const map1 = JSON.parse(store.data.get(driveMapKey('user-1'))!) as { files: Record<string, string> }
    expect(Object.keys(map1.files)).toEqual([idOfA])
  })

  it('a person change in the middle of a call is refused, and nothing is recorded for either', async () => {
    const drive = createFakeDrive()
    const auth = fakeAuth()
    const store = memoryStore()
    const switching = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const res = await drive.fetch(input, init)
      auth.state.id = 'user-2'
      return res
    }) as typeof fetch
    const storage = createDriveStorage(auth, { fetch: switching, store, online: () => true })
    await expect(storage.listChanges(null)).rejects.toBeInstanceOf(AuthRequiredError)
    expect(store.data.size).toBe(0)
  })
})

describe('Drive storage under the real sync engine', () => {
  async function twoDevices() {
    const drive = createFakeDrive(3)
    const world = createWorld()
    const adapter = () => createDriveStorage(fakeAuth('emu-anna'), { fetch: drive.fetch, store: memoryStore(), online: () => true })
    const phone = await world.device('phone', 'anna', { storage: adapter() })
    const laptop = await world.device('laptop', 'anna', { storage: adapter() })
    return { drive, world, phone, laptop }
  }

  it('two devices exchange recipes, photos, edits and removals through one folder', async () => {
    const { drive, world, phone, laptop } = await twoDevices()
    for (let i = 1; i <= 7; i++) await phone.edit(`r${i}`, `Рецепт ${i}`)
    await phone.addImage('r1', 'img1', [9, 8, 7, 6, 255, 0])
    await settleAndCheck(world, [phone, laptop])
    expect(laptop.texts().sort()).toEqual(phone.texts().sort())
    expect(Array.from((await laptop.local.getImage('img1'))!.bytes)).toEqual([9, 8, 7, 6, 255, 0])

    await laptop.edit('r2', 'Рецепт 2, виправлений на ноутбуці')
    await laptop.remove('r3')
    await phone.edit('r8', 'Новий із телефона')
    await settleAndCheck(world, [phone, laptop])
    expect(phone.get('r2')?.plainText).toBe('Рецепт 2, виправлений на ноутбуці')
    expect(phone.get('r3')?.deleted).toBe(true)
    expect(laptop.get('r8')?.plainText).toBe('Новий із телефона')

    // Later syncs ask only for changes, never for the whole folder again.
    const before = drive.requests.length
    await settleAndCheck(world, [phone, laptop])
    const later = drive.requests.slice(before).map((r) => r.url.pathname)
    expect(later).not.toContain('/drive/v3/files')
    expect(new Set(drive.files.values()).size).toBe(new Set([...drive.files.values()].map((f) => f.name)).size)
  })

  it('both devices editing one recipe at once lose nothing', async () => {
    const { world, phone, laptop } = await twoDevices()
    await phone.edit('r1', 'Спільний рецепт')
    await settleAndCheck(world, [phone, laptop])
    await phone.edit('r1', 'Версія з телефона')
    await laptop.edit('r1', 'Версія з ноутбука')
    world.expected.add('Версія з телефона')
    await settleAndCheck(world, [phone, laptop])
    const all = phone.texts().join(' | ')
    expect(all).toContain('Версія з телефона')
    expect(all).toContain('Версія з ноутбука')
  })

  it('a wiped folder is filled again from the device, not the other way round', async () => {
    const { drive, world, phone, laptop } = await twoDevices()
    await phone.edit('r1', 'Мамин пиріг')
    await settleAndCheck(world, [phone, laptop])
    drive.files.clear()
    drive.expireTokens()
    await phone.sync()
    await settleAndCheck(world, [phone, laptop])
    expect(phone.texts()).toContain('Мамин пиріг')
    expect(laptop.texts()).toContain('Мамин пиріг')
    expect(drive.byName('r-r1.json')).toHaveLength(1)
  })
})

describe('Drive storage: after the independent review', () => {
  it('sends nothing once the signed-in person is not the one the call was started for', async () => {
    const drive = createFakeDrive()
    const auth = fakeAuth()
    const store = memoryStore()
    // The map is unknown, so `write` first looks the name up; the person changes during that.
    const switching = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const res = await drive.fetch(input, init)
      auth.state.id = 'user-2'
      return res
    }) as typeof fetch
    const storage = createDriveStorage(auth, { fetch: switching, store, online: () => true })
    await expect(storage.write('r-a.json', '{"mine":true}', recipe('a', 1))).rejects.toBeInstanceOf(AuthRequiredError)
    expect(drive.files.size).toBe(0)
    expect(drive.requests.filter((r) => r.method !== 'GET')).toHaveLength(0)
  })

  it('lists everything again once a day, so a silently emptied folder is noticed', async () => {
    const drive = createFakeDrive()
    let clock = Date.UTC(2026, 5, 1)
    const storage = createDriveStorage(fakeAuth(), { fetch: drive.fetch, store: memoryStore(), online: () => true, now: () => clock })
    drive.put('r-a.json', recipe('a', 1))
    const first = await storage.listChanges(null)
    // The folder is emptied and the change feed says nothing about it.
    drive.files.clear()
    clock += 23 * 3600_000
    expect(await storage.listChanges(first.cursor)).toMatchObject({ entries: [], reset: false })
    clock += 2 * 3600_000
    expect(await storage.listChanges(first.cursor)).toMatchObject({ entries: [], reset: true })
  })

  it('a twin written to a moment ago is left alone', async () => {
    const { storage, drive } = setup()
    const older = drive.put('categories.json', { kind: 'categories', id: 'categories', updated: 5 })
    drive.put('categories.json', { kind: 'categories', id: 'categories', updated: 9 })
    drive.touch(older)
    const page = await storage.listChanges(null)
    expect(page.entries).toHaveLength(1)
    expect(page.entries[0].props?.updated).toBe(9)
    expect(drive.byName('categories.json')).toHaveLength(2)
  })

  it('a map changed by another tab is read again before listing', async () => {
    const { storage, drive, store, auth } = setup()
    const first = await storage.listChanges(null)
    const otherTab = createDriveStorage(auth, { fetch: drive.fetch, store, online: () => true })
    await otherTab.write('r-a.json', '{}', recipe('a', 1))
    await storage.listChanges(first.cursor)
    await storage.write('r-a.json', '{"v":2}', recipe('a', 2))
    expect(drive.byName('r-a.json')).toHaveLength(1)
  })
})
