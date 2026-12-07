import { describe, expect, it } from 'vitest'
import {
  consumeGoogleReturn, createGoogleRedirectAuth, DRIVE_APPDATA_SCOPE, GOOGLE_AWAY_KEY, GOOGLE_NOTICE_KEY,
  GOOGLE_PENDING_KEY, GOOGLE_SESSION_KEY, GOOGLE_SILENT_KEY, looksLikeGoogleReturn, readSignInNotice,
  startSilentRefreshIfDue, type GoogleEnv,
} from './google'

const CLIENT = 'client-123.apps.googleusercontent.com'
const HOUR = 3600_000

function memoryStore() {
  const data = new Map<string, string>()
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  }
}

function makeEnv(where = '#/settings') {
  const local = memoryStore()
  const session = memoryStore()
  const left: { url: URL; replace: boolean }[] = []
  let n = 0
  const world = { now: 1_800_000_000_000, online: true, where }
  const env: GoogleEnv = {
    local, session,
    now: () => world.now,
    online: () => world.online,
    redirectUri: () => 'https://example.test/kitchen-diary/',
    whereAmI: () => world.where,
    leave: (url, replace) => void left.push({ url: new URL(url), replace }),
    random: () => `rnd${++n}`,
    reachable: async () => true,
  }
  return { env, local, session, left, world }
}

function b64url(value: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(value))
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function idToken(claims: Record<string, unknown>): string {
  return `${b64url({ alg: 'RS256' })}.${b64url(claims)}.signature`
}

/** The fragment Google would send back for the trip recorded in `left`. */
function answer(t: ReturnType<typeof makeEnv>, over: {
  claims?: Record<string, unknown>; scope?: string; params?: Record<string, string>; drop?: string[]
} = {}): string {
  const url = t.left[t.left.length - 1].url
  const claims = {
    iss: 'https://accounts.google.com', aud: CLIENT, sub: '1122334455', name: 'Оксана Тест',
    nonce: url.searchParams.get('nonce'), exp: Math.floor(t.world.now / 1000) + 3600, ...over.claims,
  }
  const p = new URLSearchParams({
    state: url.searchParams.get('state')!,
    access_token: 'ya29.token-A',
    token_type: 'Bearer',
    expires_in: '3599',
    scope: over.scope ?? `openid https://www.googleapis.com/auth/userinfo.profile ${DRIVE_APPDATA_SCOPE}`,
    id_token: idToken(claims),
    ...over.params,
  })
  for (const k of over.drop ?? []) p.delete(k)
  return `#${p.toString()}`
}

async function signedIn(where = '#/settings') {
  const t = makeEnv(where)
  const auth = createGoogleRedirectAuth(CLIENT, t.env)
  void auth.signIn()
  const outcome = consumeGoogleReturn(answer(t), CLIENT, t.env)
  expect(outcome).toEqual({ back: where, result: 'signed-in' })
  auth.dispose()
  return t
}

describe('looksLikeGoogleReturn', () => {
  it.each([
    ['#/settings', false],
    ['#/recipe/abc', false],
    ['', false],
    ['#', false],
    ['#state=x', false],
    ['#access_token=t', false],
    ['#state=x&access_token=t', true],
    ['#error=access_denied&state=x', true],
    ['#/search?state=x&access_token=t', false],
  ])('%s → %s', (hash, expected) => {
    expect(looksLikeGoogleReturn(hash)).toBe(expected)
  })
})

describe('leaving for Google', () => {
  it('a first sign-in asks which account, for the hidden Drive folder only', async () => {
    const t = makeEnv('?device=two#/settings')
    const auth = createGoogleRedirectAuth(CLIENT, t.env)
    expect(auth.getState()).toEqual({ status: 'signed-out', user: null })
    void auth.signIn()
    expect(t.left).toHaveLength(1)
    const { url, replace } = t.left[0]
    // No history entry: "back" after signing in must not land on Google's address.
    expect(replace).toBe(true)
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    const q = url.searchParams
    expect(q.get('client_id')).toBe(CLIENT)
    expect(q.get('redirect_uri')).toBe('https://example.test/kitchen-diary/')
    expect(q.get('response_type')).toBe('id_token token')
    expect(q.get('scope')).toBe(`openid profile ${DRIVE_APPDATA_SCOPE}`)
    expect(q.get('prompt')).toBe('select_account')
    expect(q.has('login_hint')).toBe(false)
    expect(q.get('state')).not.toBe(q.get('nonce'))
    const pending = JSON.parse(t.session.data.get(GOOGLE_PENDING_KEY)!) as Record<string, unknown>
    expect(pending).toMatchObject({ state: q.get('state'), nonce: q.get('nonce'), back: '?device=two#/settings', silent: false })
    // Nothing secret goes into the address: no client secret exists in this flow at all.
    expect(url.search).not.toMatch(/secret/i)
    auth.dispose()
  })

  it('does not leave when offline or when the attempt cannot be remembered', async () => {
    const t = makeEnv()
    const auth = createGoogleRedirectAuth(CLIENT, t.env)
    t.world.online = false
    await expect(auth.signIn()).rejects.toThrow()
    t.world.online = true
    t.session.setItem = () => {
      throw new Error('full')
    }
    await expect(auth.signIn()).rejects.toThrow()
    expect(t.left).toHaveLength(0)
    auth.dispose()
  })

  it('"sign in again" names the known person and shows no account chooser', async () => {
    const t = await signedIn()
    t.world.now += 2 * HOUR
    const auth = createGoogleRedirectAuth(CLIENT, t.env)
    expect(auth.getState().status).toBe('needs-refresh')
    void auth.signIn()
    const q = t.left[t.left.length - 1].url.searchParams
    expect(q.get('login_hint')).toBe('1122334455')
    expect(q.has('prompt')).toBe(false)
    auth.dispose()
  })
})

describe('coming back from Google', () => {
  it('a good answer signs the person in and puts them back where they were', async () => {
    const t = await signedIn('?device=two#/settings')
    const auth = createGoogleRedirectAuth(CLIENT, t.env)
    expect(auth.getState()).toEqual({ status: 'signed-in', user: { id: '1122334455', name: 'Оксана Тест' } })
    expect(await auth.getToken()).toBe('ya29.token-A')
    expect(t.session.data.has(GOOGLE_PENDING_KEY)).toBe(false)
    auth.dispose()
  })

  it('an answer nobody asked for changes nothing (no saved state, wrong state, too old)', () => {
    const t = makeEnv()
    const auth = createGoogleRedirectAuth(CLIENT, t.env)
    void auth.signIn()
    const good = answer(t)

    const stranger = makeEnv()
    expect(consumeGoogleReturn(good, CLIENT, stranger.env)).toEqual({ back: '', result: 'ignored' })
    expect(stranger.local.data.size).toBe(0)
    // Nothing is trusted, but the screen must not stay silent after a trip to Google.
    expect(readSignInNotice(stranger.session)).toBe('failed')

    const pending = t.session.data.get(GOOGLE_PENDING_KEY)!
    expect(consumeGoogleReturn(good.replace(/state=[^&]+/, 'state=forged'), CLIENT, t.env)).toEqual({ back: '', result: 'ignored' })
    expect(t.local.data.has(GOOGLE_SESSION_KEY)).toBe(false)
    // The saved attempt is used up by any answer: the real one cannot be replayed after it.
    expect(consumeGoogleReturn(good, CLIENT, t.env)?.result).toBe('ignored')

    // Our own attempt that took too long is not trusted either, but the person is told.
    t.session.data.set(GOOGLE_PENDING_KEY, pending)
    t.world.now += 11 * 60_000
    expect(consumeGoogleReturn(good, CLIENT, t.env)).toEqual({ back: '#/settings', result: 'failed' })
    expect(t.local.data.has(GOOGLE_SESSION_KEY)).toBe(false)
    expect(readSignInNotice(t.session)).toBe('failed')
    auth.dispose()
  })

  it.each([
    ['a token for another app', { claims: { aud: 'other.apps.googleusercontent.com' } }],
    ['a wrong nonce', { claims: { nonce: 'replayed' } }],
    ['a foreign issuer', { claims: { iss: 'https://evil.example' } }],
    ['an expired id token', { claims: { exp: 1_000_000 } }],
    ['no person id', { claims: { sub: '' } }],
    ['no id token', { drop: ['id_token'] }],
    ['a broken id token', { params: { id_token: 'not.a-jwt.x' } }],
    ['no access token', { params: { access_token: '' } }],
    ['no lifetime', { drop: ['expires_in'] }],
  ])('refuses %s', (_label, over) => {
    const t = makeEnv()
    const auth = createGoogleRedirectAuth(CLIENT, t.env)
    void auth.signIn()
    expect(consumeGoogleReturn(answer(t, over), CLIENT, t.env)).toEqual({ back: '#/settings', result: 'failed' })
    expect(t.local.data.has(GOOGLE_SESSION_KEY)).toBe(false)
    expect(readSignInNotice(t.session)).toBe('failed')
    auth.dispose()
  })

  it('a sign-in without the Drive permission is not a sign-in, and says why', () => {
    const t = makeEnv()
    const auth = createGoogleRedirectAuth(CLIENT, t.env)
    void auth.signIn()
    const out = consumeGoogleReturn(answer(t, { scope: 'openid https://www.googleapis.com/auth/userinfo.profile' }), CLIENT, t.env)
    expect(out).toEqual({ back: '#/settings', result: 'no-drive' })
    expect(t.local.data.has(GOOGLE_SESSION_KEY)).toBe(false)
    expect(readSignInNotice(t.session)).toBe('no-drive')
    // The note goes away with the next attempt.
    void auth.signIn()
    expect(readSignInNotice(t.session)).toBeNull()
    auth.dispose()
  })

  it('a closed consent screen leaves the person signed out with a gentle note', () => {
    const t = makeEnv()
    const auth = createGoogleRedirectAuth(CLIENT, t.env)
    void auth.signIn()
    const state = t.left[0].url.searchParams.get('state')!
    expect(consumeGoogleReturn(`#error=access_denied&state=${state}`, CLIENT, t.env)?.result).toBe('cancelled')
    expect(readSignInNotice(t.session)).toBe('cancelled')
    expect(t.session.data.has(GOOGLE_NOTICE_KEY)).toBe(true)
    auth.dispose()
  })

  it('a missing name still signs in', () => {
    const t = makeEnv()
    const auth = createGoogleRedirectAuth(CLIENT, t.env)
    void auth.signIn()
    expect(consumeGoogleReturn(answer(t, { claims: { name: undefined } }), CLIENT, t.env)?.result).toBe('signed-in')
    expect(createGoogleRedirectAuth(CLIENT, t.env).getState().user).toEqual({ id: '1122334455', name: 'Google' })
    auth.dispose()
  })
})

describe('the hour-long token', () => {
  it('runs out by itself: needs-refresh, never an error, the person stays known', async () => {
    const t = await signedIn()
    const auth = createGoogleRedirectAuth(CLIENT, t.env)
    const seen: string[] = []
    auth.subscribe((s) => seen.push(s.status))
    t.world.now += 3599_000 - 30_000
    // Within the last minute it is already treated as dead: a request might outlive it.
    expect(await auth.getToken()).toBeNull()
    expect(auth.getState()).toEqual({ status: 'needs-refresh', user: { id: '1122334455', name: 'Оксана Тест' } })
    expect(seen).toEqual(['needs-refresh'])
    auth.dispose()
  })

  it('a token Drive rejected is dropped at once', async () => {
    const t = await signedIn()
    const auth = createGoogleRedirectAuth(CLIENT, t.env)
    expect(await auth.getToken()).toBe('ya29.token-A')
    auth.tokenRejected()
    expect(auth.getState().status).toBe('needs-refresh')
    expect(await auth.getToken()).toBeNull()
    expect(createGoogleRedirectAuth(CLIENT, t.env).getState().status).toBe('needs-refresh')
    auth.dispose()
  })

  it('a token renewed by another tab is picked up, and a stale rejection does not drop it', async () => {
    const t = await signedIn()
    const auth = createGoogleRedirectAuth(CLIENT, t.env)
    expect(await auth.getToken()).toBe('ya29.token-A')
    const saved = JSON.parse(t.local.data.get(GOOGLE_SESSION_KEY)!) as Record<string, unknown>
    t.local.data.set(GOOGLE_SESSION_KEY, JSON.stringify({ ...saved, token: 'ya29.token-B', expiresAt: t.world.now + HOUR }))
    auth.tokenRejected()
    expect(auth.getState().status).toBe('signed-in')
    expect(await auth.getToken()).toBe('ya29.token-B')
    auth.dispose()
  })

  it('signing out forgets the person and the token, and nothing else', async () => {
    const t = await signedIn()
    t.local.data.set('kd.other', 'kept')
    const auth = createGoogleRedirectAuth(CLIENT, t.env)
    await auth.signOut()
    expect(auth.getState()).toEqual({ status: 'signed-out', user: null })
    expect(await auth.getToken()).toBeNull()
    expect(t.local.data.has(GOOGLE_SESSION_KEY)).toBe(false)
    expect(t.local.data.get('kd.other')).toBe('kept')
    auth.dispose()
  })

  it('a damaged saved session is nobody signed in', () => {
    const t = makeEnv()
    for (const raw of ['{', '[]', '{"sub":""}', '{"sub":5,"name":"x"}', 'null']) {
      t.local.data.set(GOOGLE_SESSION_KEY, raw)
      expect(createGoogleRedirectAuth(CLIENT, t.env).getState().status).toBe('signed-out')
    }
  })
})

describe('the quiet renewal at launch', () => {
  async function expired(where = '#/') {
    const t = await signedIn()
    t.world.now += 2 * HOUR
    t.world.where = where
    t.left.length = 0
    return t
  }

  it('goes once, silently, naming the person, without a history entry', async () => {
    const t = await expired('#/recipe/abc')
    expect(startSilentRefreshIfDue(CLIENT, t.env)).toBe(true)
    const { url, replace } = t.left[0]
    expect(replace).toBe(true)
    expect(url.searchParams.get('prompt')).toBe('none')
    expect(url.searchParams.get('login_hint')).toBe('1122334455')
    // The answer brings a fresh token and the same page.
    expect(consumeGoogleReturn(answer(t, { params: { access_token: 'ya29.token-B' } }), CLIENT, t.env))
      .toEqual({ back: '#/recipe/abc', result: 'signed-in' })
    const auth = createGoogleRedirectAuth(CLIENT, t.env)
    expect(await auth.getToken()).toBe('ya29.token-B')
    expect(startSilentRefreshIfDue(CLIENT, t.env)).toBe(false)
    auth.dispose()
  })

  it('is also due when the token has only minutes left, not when it has plenty', async () => {
    const t = await signedIn()
    t.left.length = 0
    t.world.now += 30 * 60_000
    expect(startSilentRefreshIfDue(CLIENT, t.env)).toBe(false)
    t.world.now += 27 * 60_000
    expect(startSilentRefreshIfDue(CLIENT, t.env)).toBe(true)
  })

  it('a refusal leaves "needs refresh" and is not tried again in this launch', async () => {
    const t = await expired()
    expect(startSilentRefreshIfDue(CLIENT, t.env)).toBe(true)
    const state = t.left[0].url.searchParams.get('state')!
    expect(consumeGoogleReturn(`#error=interaction_required&state=${state}`, CLIENT, t.env))
      .toEqual({ back: '#/', result: 'silent-failed' })
    expect(readSignInNotice(t.session)).toBeNull()
    const auth = createGoogleRedirectAuth(CLIENT, t.env)
    expect(auth.getState()).toEqual({ status: 'needs-refresh', user: { id: '1122334455', name: 'Оксана Тест' } })
    expect(startSilentRefreshIfDue(CLIENT, t.env)).toBe(false)
    // Nor at any later launch (new tab, days later): no bouncing through Google by itself.
    t.session.data.clear()
    t.world.now += 3 * 24 * HOUR
    expect(startSilentRefreshIfDue(CLIENT, t.env)).toBe(false)
    expect(t.left).toHaveLength(1)
    // A tap on "sign in again" works and re-arms the quiet renewal.
    void auth.signIn()
    expect(consumeGoogleReturn(answer(t), CLIENT, t.env)?.result).toBe('signed-in')
    expect(t.session.data.has(GOOGLE_SILENT_KEY)).toBe(false)
    t.world.now += 2 * HOUR
    expect(startSilentRefreshIfDue(CLIENT, t.env)).toBe(true)
    auth.dispose()
  })

  it('never switches to another account by itself', async () => {
    const t = await expired()
    expect(startSilentRefreshIfDue(CLIENT, t.env)).toBe(true)
    expect(consumeGoogleReturn(answer(t, { claims: { sub: '999', name: 'Хтось інший' } }), CLIENT, t.env)?.result).toBe('silent-failed')
    expect(createGoogleRedirectAuth(CLIENT, t.env).getState()).toEqual({ status: 'needs-refresh', user: { id: '1122334455', name: 'Оксана Тест' } })
  })

  it.each([
    ['nobody is known', (t: ReturnType<typeof makeEnv>) => t.local.data.delete(GOOGLE_SESSION_KEY)],
    ['the browser is offline', (t: ReturnType<typeof makeEnv>) => void (t.world.online = false)],
    ['a new recipe is being written', (t: ReturnType<typeof makeEnv>) => void (t.world.where = '#/new')],
    ['a recipe is being edited', (t: ReturnType<typeof makeEnv>) => void (t.world.where = '?device=x#/recipe/abc/edit')],
  ])('does not go when %s', async (_label, arrange) => {
    const t = await expired()
    arrange(t)
    expect(startSilentRefreshIfDue(CLIENT, t.env)).toBe(false)
    expect(t.left).toHaveLength(0)
  })

  it('a trip that never came back is not repeated at the next launch for a day', async () => {
    const t = await expired()
    expect(startSilentRefreshIfDue(CLIENT, t.env)).toBe(true)
    // A new launch in a new tab: the tab-scoped marks are gone, the page never got an answer.
    t.session.data.clear()
    expect(t.local.data.has(GOOGLE_AWAY_KEY)).toBe(true)
    expect(startSilentRefreshIfDue(CLIENT, t.env)).toBe(false)
    expect(createGoogleRedirectAuth(CLIENT, t.env).getState().status).toBe('needs-refresh')
    t.world.now += 25 * HOUR
    expect(startSilentRefreshIfDue(CLIENT, t.env)).toBe(true)
  })
})
