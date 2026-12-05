import { createEmulatedAuth } from '../auth/emulated'
import { createSyncScheduler, type SchedulerEvents, type SchedulerTimers } from './scheduler'

// Hand-driven timers and events: the test decides exactly when time passes.
function fakeTimers() {
  let now = 0
  let nextId = 1
  const tasks = new Map<number, { at: number; fn: () => void; every: number | null }>()
  const timers: SchedulerTimers = {
    setTimeout: (fn, ms) => (tasks.set(nextId, { at: now + ms, fn, every: null }), nextId++),
    clearTimeout: (h) => void tasks.delete(h as number),
    setInterval: (fn, ms) => (tasks.set(nextId, { at: now + ms, fn, every: ms }), nextId++),
    clearInterval: (h) => void tasks.delete(h as number),
  }
  function advance(ms: number) {
    const end = now + ms
    for (;;) {
      const due = [...tasks].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0]
      if (!due) break
      const [id, t] = due
      now = t.at
      if (t.every === null) tasks.delete(id)
      else t.at += t.every
      t.fn()
    }
    now = end
  }
  return { timers, advance, pending: () => tasks.size }
}

function fakeEvents() {
  const visible = new Set<() => void>()
  const online = new Set<() => void>()
  const events: SchedulerEvents = {
    onVisible: (cb) => (visible.add(cb), () => visible.delete(cb)),
    onOnline: (cb) => (online.add(cb), () => online.delete(cb)),
  }
  return {
    events,
    fireVisible: () => [...visible].forEach((f) => f()),
    fireOnline: () => [...online].forEach((f) => f()),
    listeners: () => visible.size + online.size,
  }
}

async function setup(signedIn = true) {
  const auth = createEmulatedAuth('anna', null)
  if (signedIn) await auth.signIn()
  const syncNow = vi.fn(async () => ({}) as never)
  const t = fakeTimers()
  const e = fakeEvents()
  const scheduler = createSyncScheduler({
    engine: { syncNow }, auth, timers: t.timers, events: e.events, intervalMs: 300_000, debounceMs: 2000,
  })
  return { auth, syncNow, scheduler, ...t, ...e }
}

describe('sync scheduler', () => {
  it('syncs on start, then every 5 minutes', async () => {
    const { syncNow, scheduler, advance } = await setup()
    scheduler.start()
    expect(syncNow).toHaveBeenCalledTimes(1)
    advance(299_999)
    expect(syncNow).toHaveBeenCalledTimes(1)
    advance(1)
    expect(syncNow).toHaveBeenCalledTimes(2)
    advance(600_000)
    expect(syncNow).toHaveBeenCalledTimes(4)
  })

  it('syncs when the tab becomes visible and when the network returns', async () => {
    const { syncNow, scheduler, fireVisible, fireOnline } = await setup()
    scheduler.start()
    fireVisible()
    fireOnline()
    expect(syncNow).toHaveBeenCalledTimes(3)
  })

  it('debounces local changes: one sync 2 s after the last edit', async () => {
    const { syncNow, scheduler, advance } = await setup()
    scheduler.start()
    syncNow.mockClear()
    scheduler.notifyLocalChange()
    advance(1500)
    scheduler.notifyLocalChange()
    advance(1500)
    scheduler.notifyLocalChange()
    advance(1999)
    expect(syncNow).not.toHaveBeenCalled()
    advance(1)
    expect(syncNow).toHaveBeenCalledTimes(1)
  })

  it('does nothing while not signed in, starts on sign-in, stops on expiry', async () => {
    const { auth, syncNow, scheduler, advance, fireVisible, pending } = await setup(false)
    scheduler.start()
    scheduler.notifyLocalChange()
    fireVisible()
    advance(1_000_000)
    expect(syncNow).not.toHaveBeenCalled()

    await auth.signIn()
    expect(syncNow).toHaveBeenCalledTimes(1)
    scheduler.notifyLocalChange()

    auth.expire()
    expect(pending()).toBe(0)
    fireVisible()
    advance(1_000_000)
    expect(syncNow).toHaveBeenCalledTimes(1)

    await auth.signIn()
    expect(syncNow).toHaveBeenCalledTimes(2)
  })

  it('stop() removes timers and listeners; start() is idempotent', async () => {
    const { syncNow, scheduler, advance, pending, listeners } = await setup()
    scheduler.start()
    scheduler.start()
    expect(syncNow).toHaveBeenCalledTimes(1)
    scheduler.notifyLocalChange()
    scheduler.stop()
    expect(pending()).toBe(0)
    expect(listeners()).toBe(0)
    advance(1_000_000)
    expect(syncNow).toHaveBeenCalledTimes(1)
  })
})
