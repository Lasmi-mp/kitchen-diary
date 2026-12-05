import {
  base64ToBytes, bytesToBase64, createMemoryStorage, createPersistentMemoryStorage, emulatedDriveKey,
} from './memory-storage'
import {
  AuthRequiredError, OfflineError, RateLimitError, StorageError, imageFileName, parseName, recipeFileName,
  type RemoteProps,
} from './storage'
import type { KeyValueStore } from '../auth/emulated'

const props = (id: string, updated = 1): RemoteProps => ({ kind: 'recipe', id, updated })

function memoryStore(): KeyValueStore & { data: Map<string, string> } {
  const data = new Map<string, string>()
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  }
}

describe('file names', () => {
  it.each([
    ['r-abc.json', { kind: 'recipe', id: 'abc' }],
    ['i-x1.webp', { kind: 'image', id: 'x1' }],
    ['categories.json', { kind: 'categories', id: 'categories' }],
    ['settings.json', { kind: 'settings', id: 'settings' }],
    ['other.txt', null],
    ['r-.json', null],
  ])('%s', (name, expected) => {
    expect(parseName(name)).toEqual(expected)
  })
  it('round-trips', () => {
    expect(parseName(recipeFileName('a-b'))).toEqual({ kind: 'recipe', id: 'a-b' })
    expect(parseName(imageFileName('q'))).toEqual({ kind: 'image', id: 'q' })
  })
})

describe('memory storage', () => {
  it('full listing, then only changes, with removals', async () => {
    const s = createMemoryStorage()
    await s.write('r-a.json', '{}', props('a'))
    await s.write('r-b.json', '{}', props('b'))
    const first = await s.listChanges(null)
    expect(first.reset).toBe(true)
    expect(first.entries.map((e) => e.name).sort()).toEqual(['r-a.json', 'r-b.json'])

    const none = await s.listChanges(first.cursor)
    expect(none).toEqual({ entries: [], cursor: first.cursor, reset: false })

    await s.write('r-a.json', '{"v":2}', props('a', 2))
    await s.remove('r-b.json')
    await s.remove('r-missing.json')
    const delta = await s.listChanges(first.cursor)
    expect(delta.reset).toBe(false)
    expect(delta.entries).toEqual([
      { name: 'r-a.json', props: props('a', 2), removed: false },
      { name: 'r-b.json', props: null, removed: true },
    ])
  })

  it('a garbage cursor gives a full listing', async () => {
    const s = createMemoryStorage()
    await s.write('r-a.json', '{}', props('a'))
    expect((await s.listChanges('nonsense')).reset).toBe(true)
    expect((await s.listChanges('1.999')).reset).toBe(true)
  })

  it('wipe invalidates cursors (full, empty listing) or reports removals', async () => {
    const s = createMemoryStorage()
    await s.write('r-a.json', '{}', props('a'))
    const c = (await s.listChanges(null)).cursor
    s.wipe()
    expect(await s.listChanges(c)).toMatchObject({ entries: [], reset: true })

    const t = createMemoryStorage()
    await t.write('r-a.json', '{}', props('a'))
    const c2 = (await t.listChanges(null)).cursor
    t.wipe({ reportRemovals: true })
    expect(await t.listChanges(c2)).toMatchObject({ entries: [{ name: 'r-a.json', removed: true }], reset: false })
  })

  it('reads return copies of bytes and props', async () => {
    const s = createMemoryStorage()
    const bytes = new Uint8Array([1, 2, 3])
    await s.write('i-x.webp', bytes, { kind: 'image', id: 'x', updated: 1, recipeId: 'r' })
    bytes[0] = 9
    const f = await s.read('i-x.webp')
    expect(f!.body).toEqual(new Uint8Array([1, 2, 3]))
    expect(f!.entry.props).toMatchObject({ recipeId: 'r' })
    expect(await s.read('i-none.webp')).toBeNull()
  })

  it.each([
    ['offline', OfflineError],
    ['auth', AuthRequiredError],
    ['rate-limit', RateLimitError],
    ['error', StorageError],
  ] as const)('failNext(%s) throws the typed error and has no effect', async (kind, type) => {
    const s = createMemoryStorage()
    s.failNext(kind, { op: 'write' })
    await expect(s.write('r-a.json', '{}', props('a'))).rejects.toBeInstanceOf(type)
    expect(s.files().size).toBe(0)
    await s.write('r-a.json', '{}', props('a'))
    expect(s.files().size).toBe(1)
  })

  it('failNext respects times and op filter; rate limit carries Retry-After', async () => {
    const s = createMemoryStorage()
    s.failNext('rate-limit', { times: 2, op: 'read', retryAfterMs: 1234 })
    await s.listChanges(null)
    const err = await s.read('x').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(RateLimitError)
    expect((err as RateLimitError).retryAfterMs).toBe(1234)
    await expect(s.read('x')).rejects.toBeInstanceOf(RateLimitError)
    await expect(s.read('x')).resolves.toBeNull()
  })

  it('failAtCall counts from now; afterEffect applies the change, then fails', async () => {
    const s = createMemoryStorage()
    s.failAtCall(2, 'error', { afterEffect: true })
    await s.write('r-a.json', '{}', props('a'))
    await expect(s.write('r-b.json', '{}', props('b'))).rejects.toBeInstanceOf(StorageError)
    expect([...s.files().keys()].sort()).toEqual(['r-a.json', 'r-b.json'])
    expect(s.calls.write).toBe(2)
    expect(s.totalCalls()).toBe(2)
  })
})

describe('persistent memory storage (emulation)', () => {
  it('two instances on the same name share the drive; bytes survive via base64', async () => {
    const store = memoryStore()
    const tab1 = createPersistentMemoryStorage('anna', store)
    const tab2 = createPersistentMemoryStorage('anna', store)
    await tab1.write('i-x.webp', new Uint8Array([0, 255, 7]), { kind: 'image', id: 'x', updated: 1 })
    await tab1.write('r-a.json', '{"t":"борщ"}', props('a'))
    const f = await tab2.read('i-x.webp')
    expect(f!.body).toEqual(new Uint8Array([0, 255, 7]))
    expect((await tab2.read('r-a.json'))!.body).toBe('{"t":"борщ"}')
    const c = (await tab2.listChanges(null)).cursor
    await tab1.remove('r-a.json')
    expect((await tab2.listChanges(c)).entries).toEqual([{ name: 'r-a.json', props: null, removed: true }])
    expect(store.data.has(emulatedDriveKey('anna'))).toBe(true)
    expect(createPersistentMemoryStorage('bob', store).files().size).toBe(0)
  })

  it('refuses writes over the size guard without changing anything', async () => {
    const store = memoryStore()
    const s = createPersistentMemoryStorage('anna', store, { maxBytes: 200 })
    await s.write('r-a.json', 'x', props('a'))
    await expect(s.write('i-big.webp', new Uint8Array(500), { kind: 'image', id: 'big', updated: 1 }))
      .rejects.toBeInstanceOf(StorageError)
    expect([...s.files().keys()]).toEqual(['r-a.json'])
  })

  it('a corrupt saved drive behaves like a wiped one', async () => {
    const store = memoryStore()
    store.setItem(emulatedDriveKey('anna'), '{broken')
    const s = createPersistentMemoryStorage('anna', store)
    expect(await s.listChanges('1.1')).toMatchObject({ entries: [], reset: true })
  })

  it('base64 helpers round-trip large arrays', () => {
    const big = new Uint8Array(100_000).map((_, i) => i % 256)
    expect(base64ToBytes(bytesToBase64(big))).toEqual(big)
  })
})
