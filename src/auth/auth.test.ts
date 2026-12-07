import { createAuth, emulatedUserName } from './index'
import { createDisabledAuth } from './disabled'
import { createEmulatedAuth, emulatedAuthKey, type KeyValueStore } from './emulated'
import type { AuthState } from './types'

function memoryStore(): KeyValueStore & { data: Map<string, string> } {
  const data = new Map<string, string>()
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  }
}

describe('emulatedUserName: test mode only on the developer machine', () => {
  it.each([
    ['localhost', '?emu=anna', 'anna'],
    ['127.0.0.1', '?emu=Bob_2-x', 'Bob_2-x'],
    ['localhost', '?x=1&emu=anna', 'anna'],
    ['localhost', '', null],
    ['localhost', '?emu=', null],
    ['localhost', '?emu=an%20na', null],
    ['localhost', '?emu=анна', null],
    ['localhost', `?emu=${'a'.repeat(41)}`, null],
    ['localhost', `?emu=${'a'.repeat(40)}`, 'a'.repeat(40)],
    ['lasmi-mp.github.io', '?emu=anna', null],
    ['localhost.evil.com', '?emu=anna', null],
    ['evil-localhost', '?emu=anna', null],
    ['127.0.0.2', '?emu=anna', null],
    ['0.0.0.0', '?emu=anna', null],
    ['[::1]', '?emu=anna', null],
    ['192.168.1.5', '?emu=anna', null],
  ])('%s %s → %s', (hostname, search, expected) => {
    expect(emulatedUserName({ hostname, search })).toBe(expected)
  })
})

describe('createAuth', () => {
  it('is disabled without a client id and without emulation', () => {
    const auth = createAuth({ location: { hostname: 'localhost', search: '' }, clientId: null })
    expect(auth.getState()).toEqual({ status: 'disabled', user: null })
  })

  it('never emulates on the live host, even with ?emu=', () => {
    const none = createAuth({ location: { hostname: 'lasmi-mp.github.io', search: '?emu=anna' }, clientId: null, store: null })
    expect(none.getState().status).toBe('disabled')
    // With a client id the live host gets the real sign-in, never the made-up person.
    const real = createAuth({ location: { hostname: 'lasmi-mp.github.io', search: '?emu=anna' }, clientId: 'some-client-id', store: null })
    expect(real.getState()).toEqual({ status: 'signed-out', user: null })
  })

  it('emulates on localhost with ?emu=<name>', async () => {
    const auth = createAuth({ location: { hostname: 'localhost', search: '?emu=anna' }, clientId: null, store: null })
    expect(auth.getState().status).toBe('signed-out')
    await auth.signIn()
    expect(auth.getState()).toEqual({ status: 'signed-in', user: { id: 'emu-anna', name: 'anna' } })
  })

  it('a configured client id means real sign-in: available, nobody signed in yet', () => {
    const auth = createAuth({ location: { hostname: 'localhost', search: '' }, clientId: 'x' })
    expect(auth.getState()).toEqual({ status: 'signed-out', user: null })
  })
})

describe('disabled auth', () => {
  it('does nothing and has no token', async () => {
    const auth = createDisabledAuth()
    const seen: AuthState[] = []
    const off = auth.subscribe((s) => seen.push(s))
    await auth.signIn()
    await auth.signOut()
    auth.tokenRejected()
    expect(await auth.getToken()).toBeNull()
    expect(auth.getState().status).toBe('disabled')
    expect(seen).toEqual([])
    off()
  })
})

describe('emulated auth', () => {
  it('signs in, gives a token, expires and refreshes with a new token', async () => {
    const auth = createEmulatedAuth('anna', null)
    const seen: string[] = []
    auth.subscribe((s) => seen.push(s.status))
    expect(await auth.getToken()).toBeNull()

    await auth.signIn()
    const t1 = await auth.getToken()
    expect(t1).toMatch(/^emu-token-anna-/)

    auth.expire()
    expect(auth.getState()).toEqual({ status: 'needs-refresh', user: { id: 'emu-anna', name: 'anna' } })
    expect(await auth.getToken()).toBeNull()

    await auth.signIn()
    const t2 = await auth.getToken()
    expect(t2).not.toBeNull()
    expect(t2).not.toBe(t1)

    auth.tokenRejected()
    expect(auth.getState().status).toBe('needs-refresh')

    await auth.signOut()
    expect(auth.getState()).toEqual({ status: 'signed-out', user: null })
    expect(seen).toEqual(['signed-in', 'needs-refresh', 'signed-in', 'needs-refresh', 'signed-out'])
  })

  it('expire/tokenRejected do nothing when signed out', () => {
    const auth = createEmulatedAuth('anna', null)
    auth.expire()
    auth.tokenRejected()
    expect(auth.getState().status).toBe('signed-out')
  })

  it('survives a reload through kd.emu.* keys, per name', async () => {
    const store = memoryStore()
    const first = createEmulatedAuth('anna', store)
    await first.signIn()
    expect([...store.data.keys()]).toEqual([emulatedAuthKey('anna')])
    expect(emulatedAuthKey('anna').startsWith('kd.emu.')).toBe(true)

    const reloaded = createEmulatedAuth('anna', store)
    expect(reloaded.getState().status).toBe('signed-in')
    expect(await reloaded.getToken()).toBe(await first.getToken())

    reloaded.expire()
    expect(createEmulatedAuth('anna', store).getState().status).toBe('needs-refresh')
    expect(createEmulatedAuth('bob', store).getState().status).toBe('signed-out')
  })

  it('treats a broken saved record as signed out', () => {
    const store = memoryStore()
    store.setItem(emulatedAuthKey('anna'), '{nope')
    expect(createEmulatedAuth('anna', store).getState().status).toBe('signed-out')
    store.setItem(emulatedAuthKey('anna'), JSON.stringify({ status: 'admin', serial: 1 }))
    expect(createEmulatedAuth('anna', store).getState().status).toBe('signed-out')
  })

  it('rejects names outside the allowed pattern', () => {
    expect(() => createEmulatedAuth('a b', null)).toThrow()
  })

  it('unsubscribe stops notifications', async () => {
    const auth = createEmulatedAuth('anna', null)
    const fn = vi.fn()
    const off = auth.subscribe(fn)
    off()
    await auth.signIn()
    expect(fn).not.toHaveBeenCalled()
  })
})
