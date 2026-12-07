// Regression tests for the defects found in the independent review (numbered as in the review).

import type { Auth, AuthListener, AuthState } from '../auth/types'
import { createSyncEngine, defaultSyncLock, MAX_RETRY_AFTER_MS, SYNC_LOCK_NAME, type SyncLock } from './engine'
import { createMemoryLocal } from './memory-local'
import { createMemoryStorage } from './memory-storage'
import { imageFileName, recipeFileName, type RemoteStorage } from './storage'
import { conflictTitle, createWorld, makeRecipe, settleAndCheck, type Device, type World } from './test-kit'

async function pair(world = createWorld()): Promise<[World, Device, Device]> {
  return [world, await world.device('A'), await world.device('B')]
}

/** Runs `fn` right before the first matching storage write lands (the write then proceeds). */
function beforeFirstWrite(world: World, fn: () => Promise<void>, match: (name: string) => boolean = () => true) {
  const orig = world.storage.write.bind(world.storage)
  let armed = true
  world.storage.write = async (name, body, props) => {
    if (armed && match(name)) {
      armed = false
      await fn()
    }
    return orig(name, body, props)
  }
  return () => void (world.storage.write = orig)
}

/** An auth whose person can be swapped at any moment (another account signs in in another tab). */
function switchableAuth(id: string): Auth & { become(id: string | null): void } {
  let state: AuthState = { status: 'signed-in', user: { id, name: id } }
  const listeners = new Set<AuthListener>()
  return {
    signIn: async () => {},
    signOut: async () => {},
    getToken: async () => 'token',
    getState: () => state,
    subscribe(l) {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    tokenRejected() {},
    become(next) {
      state = next ? { status: 'signed-in', user: { id: next, name: next } } : { status: 'signed-out', user: null }
      for (const l of listeners) l(state)
    },
  }
}

describe('1. two uploads overwriting each other (Drive has no compare-and-swap)', () => {
  // A plans its upload, B syncs completely in between, then A's write lands over B's.
  it.each([
    ['A edit / B edit, A edits first', 'edit', 'edit', true],
    ['A edit / B edit, B edits first', 'edit', 'edit', false],
    ['A delete / B edit, A first', 'delete', 'edit', true],
    ['A delete / B edit, B first', 'delete', 'edit', false],
    ['A edit / B delete, A first', 'edit', 'delete', true],
    ['A edit / B delete, B first', 'edit', 'delete', false],
  ] as const)('%s: no text lost, both devices agree', async (_, aDoes, bDoes, aFirst) => {
    const [world, A, B] = await pair()
    await A.edit('x', 'base')
    await settleAndCheck(world, [A, B])
    const act = async (d: Device, what: 'edit' | 'delete') => {
      if (what === 'edit') await d.edit('x', `${d.name} text`)
      else await d.remove('x')
    }
    if (aFirst) {
      await act(A, aDoes)
      await act(B, bDoes)
    } else {
      await act(B, bDoes)
      await act(A, aDoes)
    }
    const restore = beforeFirstWrite(world, async () => {
      expect((await B.sync()).state).toBe('synced')
    })
    await A.sync()
    restore()
    await settleAndCheck(world, [A, B])
    // The later action decides the original id, exactly as without the race.
    const laterIsDelete = aFirst ? bDoes === 'delete' : aDoes === 'delete'
    expect(A.get('x')!.deleted).toBe(laterIsDelete)
  })

  it('a normal fast-forward (several edits on A between two syncs of B) makes no copy', async () => {
    const [world, A, B] = await pair()
    await A.edit('x', 'v1')
    await settleAndCheck(world, [A, B])
    await A.edit('x', 'v2')
    await A.sync()
    await A.edit('x', 'v3')
    await A.sync()
    const r = await B.sync()
    expect(r.conflictCopies).toBe(0)
    expect(B.get('x')!.plainText).toBe('v3')
    expect(B.local.allRecipes()).toHaveLength(1)
  })

  it('a stale device restoring an older version after a wipe is repaired without a copy', async () => {
    const [world, A, B] = await pair()
    await A.edit('x', 'v1')
    await settleAndCheck(world, [A, B])
    await A.edit('x', 'v2')
    await A.sync()
    world.storage.wipe()
    // B still has v1 (clean) and restores it first.
    expect((await B.sync()).restoredRemote).toBe(true)
    const ra = await A.sync()
    expect(ra.conflictCopies).toBe(0)
    await settleAndCheck(world, [A, B])
    expect(B.get('x')!.plainText).toBe('v2')
    expect(B.local.allRecipes()).toHaveLength(1)
  })

  it('cloud files carry the version history and prev', async () => {
    const [world, A] = await pair()
    await A.edit('x', 'v1')
    await A.sync()
    const v1 = A.get('x')!.updated
    await A.edit('x', 'v2')
    await A.sync()
    const f = world.storage.files().get(recipeFileName('x'))!
    expect(f.props.prev).toBe(v1)
    expect(JSON.parse(f.body as string).history).toEqual([v1])
  })
})

describe('2. clock skew', () => {
  it('an edit stamped below the version it was based on is lifted above it and wins', async () => {
    const [world, A, B] = await pair()
    await A.edit('x', 'v1')
    await settleAndCheck(world, [A, B])
    const cur = B.get('x')!
    world.expected.delete('v1')
    world.expected.add('slow clock edit')
    B.local.appPut({ ...cur, title: 'slow clock edit', plainText: 'slow clock edit', updated: cur.updated - 500, dirty: true })
    const r = await B.sync()
    expect(r.conflictCopies).toBe(0)
    expect(B.get('x')!.updated).toBe(cur.updated + 1)
    await settleAndCheck(world, [A, B])
    expect(A.get('x')!.plainText).toBe('slow clock edit')
    expect(A.local.allRecipes()).toHaveLength(1)
  })
})

describe('3. photos of a conflict copy', () => {
  async function setup() {
    const [world, A, B] = await pair()
    await A.edit('x', 'base')
    await A.addImage('x', 'p1')
    await A.sync()
    // B gets the recipe but its photo download fails (calls: list, read recipe, read photo).
    world.storage.failAtCall(3, 'error')
    await B.sync()
    expect(B.local.allImages()).toHaveLength(0)
    // Concurrent edits; B's (earlier) loses and becomes a copy on B.
    await B.edit('x', 'B text')
    await A.edit('x', 'A text')
    await A.sync()
    return { world, A, B }
  }

  it('a photo not downloaded yet is fetched and re-keyed for the copy, so a purge cannot take it', async () => {
    const { world, A, B } = await setup()
    expect((await B.sync()).conflictCopies).toBe(1)
    const copy = B.local.allRecipes().find((r) => r.id !== 'x')!
    expect(copy.imageIds).toHaveLength(1)
    expect(copy.imageIds[0]).not.toBe('p1')
    expect(B.local.allImages().map((i) => i.id)).toContain(copy.imageIds[0])
    await settleAndCheck(world, [A, B])
    await A.purge('x')
    await settleAndCheck(world, [A, B])
    for (const d of [A, B]) expect(d.local.allImages().map((i) => i.id)).toEqual([copy.imageIds[0]])
    expect(world.storage.files().has(imageFileName(copy.imageIds[0]))).toBe(true)
  })

  it.each(['A', 'B'])('if the photo cannot be fetched the copy shares it, and it survives a purge on %s', async (purger) => {
    const { world, A, B } = await setup()
    const orig = world.storage.read.bind(world.storage)
    world.storage.read = async (name) => (name === imageFileName('p1') ? null : orig(name))
    expect((await B.sync()).conflictCopies).toBe(1)
    world.storage.read = orig
    const copy = B.local.allRecipes().find((r) => r.id !== 'x')!
    expect(copy.imageIds).toEqual(['p1'])
    await settleAndCheck(world, [A, B])
    await (purger === 'A' ? A : B).purge('x')
    await settleAndCheck(world, [A, B])
    expect(world.storage.files().has(imageFileName('p1'))).toBe(true)
    for (const d of [A, B]) expect(d.local.allImages().map((i) => i.id)).toEqual(['p1'])
  })
})

describe('4 and 10. the account changes during a run', () => {
  async function setup() {
    const storage = createMemoryStorage()
    const local = createMemoryLocal()
    for (const id of ['a', 'b', 'c']) local.appPut(makeRecipe(id, `anna ${id}`, 10))
    await local.setSyncState({ ownerId: 'anna', cursor: null, lastSyncedAt: null })
    const auth = switchableAuth('anna')
    const engine = createSyncEngine({ local, storage, auth, conflictTitle })
    return { storage, local, auth, engine }
  }

  it('another person signs in mid-run: no more writes for anyone, then the switch is asked for', async () => {
    const { storage, local, auth, engine } = await setup()
    const orig = storage.write.bind(storage)
    let writesAfterSwitch = 0
    let switched = false
    storage.write = async (n, b, p) => {
      if (switched) writesAfterSwitch++
      const out = await orig(n, b, p)
      if (!switched) {
        switched = true
        auth.become('olena')
      }
      return out
    }
    const r = await engine.syncNow()
    expect(writesAfterSwitch).toBe(0)
    expect(storage.files().size).toBe(1)
    expect(r.state).toBe('account-conflict')
    expect(r.accountConflict).toMatchObject({ recipes: 3 })
    const sync = await local.getSyncState()
    expect(sync).toEqual({ ownerId: 'anna', cursor: null, lastSyncedAt: null })
    // markClean of the landed write was refused too: everything still counts as unsynced.
    expect(local.allRecipes().every((x) => x.dirty)).toBe(true)
  })

  it('signed out mid-run: the run stops and the status is local-only', async () => {
    const { storage, auth, engine } = await setup()
    const orig = storage.write.bind(storage)
    storage.write = async (n, b, p) => {
      const out = await orig(n, b, p)
      auth.become(null)
      return out
    }
    const r = await engine.syncNow()
    expect(r.state).toBe('local-only')
    expect(engine.getStatus().state).toBe('local-only')
    expect(storage.files().size).toBe(1)
  })
})

describe('5. cross-tab lock', () => {
  it('every run (including the clear of an account switch) happens inside the lock', async () => {
    const storage = createMemoryStorage()
    const local = createMemoryLocal()
    local.appPut(makeRecipe('x', 'one', 10))
    let active = 0
    let maxActive = 0
    let tail: Promise<unknown> = Promise.resolve()
    // A real mutex shared by two "tabs".
    const lock: SyncLock = (fn) => {
      const run = tail.then(async () => {
        active++
        maxActive = Math.max(maxActive, active)
        try {
          return await fn()
        } finally {
          active--
        }
      })
      tail = run.catch(() => {})
      return run
    }
    const auth = switchableAuth('anna')
    const tab1 = createSyncEngine({ local, storage, auth, conflictTitle, lock })
    const tab2 = createSyncEngine({ local, storage, auth, conflictTitle, lock })
    const results = await Promise.all([tab1.syncNow(), tab2.syncNow(), tab1.syncNow(), tab2.syncNow()])
    expect(results.every((r) => r.state === 'synced')).toBe(true)
    expect(maxActive).toBe(1)
    expect(local.allRecipes()[0].dirty).toBe(false)
  })

  it('defaultSyncLock uses Web Locks "kd-sync" when present, runs directly otherwise', async () => {
    expect(await defaultSyncLock(async () => 7)).toBe(7)
    const request = vi.fn((_name: string, cb: () => Promise<number>) => cb())
    vi.stubGlobal('navigator', { locks: { request } })
    try {
      expect(await defaultSyncLock(async () => 8)).toBe(8)
      expect(request).toHaveBeenCalledWith(SYNC_LOCK_NAME, expect.any(Function))
      expect(SYNC_LOCK_NAME).toBe('kd-sync')
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('8. the run queue never sticks', () => {
  it('a throwing status listener does not break syncNow', async () => {
    const world = createWorld()
    const A = await world.device('A')
    await A.edit('x', 'one')
    A.engine.subscribe(() => {
      throw new Error('UI bug')
    })
    expect((await A.sync()).state).toBe('synced')
    await A.edit('x', 'two')
    expect((await A.sync()).state).toBe('synced')
    expect(world.storage.files().size).toBe(1)
  })

  it('a throwing tokenRejected still ends in needs-refresh and resolves', async () => {
    const storage = createMemoryStorage()
    const local = createMemoryLocal()
    local.appPut(makeRecipe('x', 'one', 10))
    const auth = switchableAuth('anna')
    auth.tokenRejected = () => {
      throw new Error('auth bug')
    }
    const engine = createSyncEngine({ local, storage, auth, conflictTitle })
    storage.failNext('auth')
    expect((await engine.syncNow()).state).toBe('needs-refresh')
    expect((await engine.syncNow()).state).toBe('synced')
  })

  it('a rejected run (lock failure) resolves as error, and both the queued and later runs still happen', async () => {
    const storage = createMemoryStorage()
    const local = createMemoryLocal()
    local.appPut(makeRecipe('x', 'one', 10))
    let calls = 0
    const lock: SyncLock = async (fn) => {
      calls++
      if (calls === 1) {
        await new Promise((r) => setTimeout(r, 5))
        throw new Error('lock broken')
      }
      return fn()
    }
    const engine = createSyncEngine({ local, storage, auth: switchableAuth('anna'), conflictTitle, lock })
    const p1 = engine.syncNow()
    const p2 = engine.syncNow()
    const r1 = await p1
    expect(r1.state).toBe('error')
    expect(engine.getStatus().state).not.toBe('syncing')
    expect((await p2).state).toBe('synced')
    expect((await engine.syncNow()).state).toBe('synced')
  })
})

describe('9. stalls', () => {
  it('Retry-After is capped', async () => {
    const waits: number[] = []
    const world = createWorld()
    const A = await world.device('A', 'anna', { sleep: async (ms) => void waits.push(ms) })
    world.storage.failNext('rate-limit', { op: 'listChanges', retryAfterMs: 10 * 60_000 })
    expect((await A.sync()).state).toBe('synced')
    expect(waits).toEqual([MAX_RETRY_AFTER_MS])
  })

  it('a storage call that never settles becomes an error; the engine is not stuck', async () => {
    const world = createWorld()
    const A = await world.device('A', 'anna', { callTimeoutMs: 20 })
    await A.edit('x', 'one')
    const storage: RemoteStorage = world.storage
    const orig = storage.listChanges.bind(storage)
    world.storage.listChanges = () => new Promise(() => {})
    const r = await A.sync()
    expect(r.state).toBe('error')
    expect(A.engine.getStatus()).toMatchObject({ state: 'error', message: 'timeout', pending: 1 })
    world.storage.listChanges = orig
    expect((await A.sync()).state).toBe('synced')
  })
})

describe('a rejected token and a person who changed meanwhile', () => {
  it('does not throw away the token of whoever signed in during the run', async () => {
    const world = createWorld()
    const dev = await world.device('phone')
    await dev.edit('r1', 'Деруни')
    let rejected = 0
    let who = 'emu-anna'
    const engine = createSyncEngine({
      local: dev.local, storage: world.storage, conflictTitle: (t) => t,
      auth: {
        ...dev.auth,
        getState: () => ({ status: 'signed-in', user: { id: who, name: who } }),
        tokenRejected: () => void rejected++,
      },
    })
    world.storage.failNext('auth')
    const delay = world.storage.listChanges.bind(world.storage)
    world.storage.listChanges = async (c) => {
      who = 'emu-boris'
      return delay(c)
    }
    const r = await engine.syncNow()
    expect(r.state).not.toBe('synced')
    expect(rejected).toBe(0)
  })
})
