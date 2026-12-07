import type { Auth, AuthListener, AuthState } from './types'

// Real Google sign-in by leaving the page and coming back (architecture §19.1–19.2, probe 6a).
//
// The page goes to Google's consent screen and returns to the app's own address with the answer
// in the address fragment: an id token (who the person is) and an access token for the app's
// hidden Drive folder. The access token lives about an hour and cannot be renewed in the
// background by a page without a server, so:
//   - a known person with a dead token is `needs-refresh`, never an error;
//   - once per launch the page may renew it silently (`prompt=none`, ~0.5 s there and back),
//     but never while a recipe is being edited and never offline;
//   - otherwise one tap on "sign in again" does the same trip.
// Nothing here needs a client secret: this flow has none.

const AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth'
export const DRIVE_APPDATA_SCOPE = 'https://www.googleapis.com/auth/drive.appdata'
const SCOPE = `openid profile ${DRIVE_APPDATA_SCOPE}`
const ISSUERS: ReadonlySet<string> = new Set(['https://accounts.google.com', 'accounts.google.com'])

export const GOOGLE_SESSION_KEY = 'kd.google.session'
export const GOOGLE_PENDING_KEY = 'kd.google.pending'
export const GOOGLE_SILENT_KEY = 'kd.google.silent'
export const GOOGLE_NOTICE_KEY = 'kd.google.notice'
/** Set while a silent trip is away; still there at the next launch = that trip never came back. */
export const GOOGLE_AWAY_KEY = 'kd.google.away'
/** Whose silent renewal Google refused: not tried again until that person signs in by hand. */
export const GOOGLE_REFUSED_KEY = 'kd.google.refused'

/** A token this close to its end is treated as dead: a request started now might outlive it. */
const EXPIRY_MARGIN_MS = 60_000
/** At launch a token with less than this left is renewed straight away. */
const RENEW_AHEAD_MS = 5 * 60_000
/** An answer that comes later than this after leaving is not ours any more. */
const PENDING_MAX_AGE_MS = 10 * 60_000
/** A silent trip that never came back stops further silent trips for this long. */
const AWAY_BLOCK_MS = 24 * 60 * 60_000
const REACH_TIMEOUT_MS = 2500

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

/**
 * Why the last trip to Google did not end in a sign-in; shown once on the settings screen.
 * - `no-drive`: the person signed in but left the Drive permission unticked;
 * - `cancelled`: the person closed or refused the consent screen;
 * - `failed`: the answer could not be trusted (wrong app, stale, malformed).
 */
export type SignInNotice = 'no-drive' | 'cancelled' | 'failed'

interface Session {
  sub: string
  name: string
  /** null: the person is known, the token is gone (`needs-refresh`). */
  token: string | null
  /** ms; meaningless when `token` is null. */
  expiresAt: number
}

interface Pending {
  state: string
  nonce: string
  /** Where to put the person back: `location.search + location.hash` at the moment of leaving. */
  back: string
  silent: boolean
  at: number
}

export interface GoogleEnv {
  /** Survives closing the tab: the session. */
  local: Store | null
  /** Lives as long as the tab: the trip in progress and the "tried silently" mark. */
  session: Store | null
  now(): number
  online(): boolean
  /** The app's own address, registered in Google Cloud as the redirect URI. */
  redirectUri(): string
  /** `location.search + location.hash` right now. */
  whereAmI(): string
  /** Leaves the page. `replace`: without a history entry (the silent trip). */
  leave(url: string, replace: boolean): void
  random(bytes: number): string
  /** True when Google's sign-in host answers within a couple of seconds. */
  reachable(): Promise<boolean>
}

function safeStore(get: () => Storage): Store | null {
  try {
    return get()
  } catch {
    return null
  }
}

function browserEnv(): GoogleEnv {
  return {
    local: safeStore(() => localStorage),
    session: safeStore(() => sessionStorage),
    now: () => Date.now(),
    online: () => navigator.onLine !== false,
    redirectUri: () => location.origin + import.meta.env.BASE_URL,
    whereAmI: () => location.search + location.hash,
    leave: (url, replace) => (replace ? location.replace(url) : location.assign(url)),
    random(bytes) {
      const buf = crypto.getRandomValues(new Uint8Array(bytes))
      return Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('')
    },
    async reachable() {
      const abort = new AbortController()
      const timer = setTimeout(() => abort.abort(), REACH_TIMEOUT_MS)
      try {
        // An opaque answer is enough: any answer at all means the host is there.
        await fetch('https://accounts.google.com/favicon.ico', { mode: 'no-cors', cache: 'no-store', signal: abort.signal })
        return true
      } catch {
        return false
      } finally {
        clearTimeout(timer)
      }
    },
  }
}

function readJson<T>(store: Store | null, key: string): T | null {
  try {
    const raw = store?.getItem(key)
    return raw ? (JSON.parse(raw) as T) : null
  } catch {
    return null
  }
}

function writeJson(store: Store | null, key: string, value: unknown): boolean {
  try {
    if (!store) return false
    store.setItem(key, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}

function drop(store: Store | null, key: string): void {
  try {
    store?.removeItem(key)
  } catch {
    // Nothing to forget then.
  }
}

function loadSession(env: GoogleEnv): Session | null {
  const s = readJson<Partial<Session>>(env.local, GOOGLE_SESSION_KEY)
  if (!s || typeof s.sub !== 'string' || s.sub === '' || typeof s.name !== 'string') return null
  const token = typeof s.token === 'string' && s.token !== '' ? s.token : null
  const expiresAt = typeof s.expiresAt === 'number' && Number.isFinite(s.expiresAt) ? s.expiresAt : 0
  return { sub: s.sub, name: s.name, token, expiresAt }
}

function tokenAlive(s: Session, now: number, margin = EXPIRY_MARGIN_MS): boolean {
  return s.token !== null && now < s.expiresAt - margin
}

function stateOf(s: Session | null, now: number): AuthState {
  if (!s) return { status: 'signed-out', user: null }
  return { status: tokenAlive(s, now) ? 'signed-in' : 'needs-refresh', user: { id: s.sub, name: s.name } }
}

function authUrl(clientId: string, env: GoogleEnv, pending: Pending, hint: string | null): string {
  const p = new URLSearchParams({
    client_id: clientId,
    redirect_uri: env.redirectUri(),
    response_type: 'id_token token',
    scope: SCOPE,
    include_granted_scopes: 'true',
    state: pending.state,
    nonce: pending.nonce,
  })
  if (pending.silent) p.set('prompt', 'none')
  else if (hint === null) p.set('prompt', 'select_account')
  if (hint !== null) p.set('login_hint', hint)
  return `${AUTH_ENDPOINT}?${p.toString()}`
}

/** Remembers the trip and leaves. False when the trip could not even be remembered. */
function depart(clientId: string, env: GoogleEnv, silent: boolean, hint: string | null): boolean {
  const pending: Pending = {
    state: env.random(16), nonce: env.random(16), back: env.whereAmI(), silent, at: env.now(),
  }
  // Without the saved state the answer could not be checked on return: do not go at all.
  if (!writeJson(env.session, GOOGLE_PENDING_KEY, pending)) return false
  drop(env.session, GOOGLE_NOTICE_KEY)
  // Always without a history entry: otherwise "back" after signing in lands on Google's address,
  // which only bounces forward into the app again.
  env.leave(authUrl(clientId, env, pending, hint), true)
  return true
}

// ─── Coming back ───

function decodeJwtPayload(jwt: string): Record<string, unknown> | null {
  try {
    const part = jwt.split('.')[1]
    if (!part) return null
    const b64 = part.replace(/-/g, '+').replace(/_/g, '/')
    const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4))
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0))
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes))
    return parsed !== null && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** True when the fragment is Google's answer rather than one of the app's own `#/…` routes. */
export function looksLikeGoogleReturn(hash: string): boolean {
  if (hash.startsWith('#/') || hash.length < 2) return false
  const p = new URLSearchParams(hash.slice(1))
  return p.has('state') && (p.has('access_token') || p.has('error'))
}

export interface ReturnOutcome {
  /** Put this into the address instead of Google's answer (`search + hash`). */
  back: string
  result: 'signed-in' | 'silent-failed' | SignInNotice | 'ignored'
}

/**
 * Reads Google's answer from the address fragment and stores what follows from it. Returns null
 * when the fragment is not such an answer. Trusts the answer only when its `state` is the one
 * this very tab saved before leaving, the id token was issued for this app with the saved
 * `nonce`, and the Drive permission was really granted.
 */
export function consumeGoogleReturn(
  hash: string, clientId: string, env: GoogleEnv = browserEnv(),
): ReturnOutcome | null {
  if (!looksLikeGoogleReturn(hash)) return null
  const p = new URLSearchParams(hash.slice(1))
  const pending = readJson<Partial<Pending>>(env.session, GOOGLE_PENDING_KEY)
  drop(env.session, GOOGLE_PENDING_KEY)
  const now = env.now()
  const ours = pending !== null && typeof pending.state === 'string' && pending.state !== ''
    && p.get('state') === pending.state
  // Not an answer this tab can trust: an old or crafted link, or the browser lost what the tab
  // remembered before leaving. The session is not touched, but the person is told: coming back
  // from Google to a screen that says nothing looks like a broken button.
  if (!ours) {
    if (!loadSession(env)) writeJson(env.session, GOOGLE_NOTICE_KEY, 'failed' satisfies SignInNotice)
    return { back: '', result: 'ignored' }
  }
  const back = typeof pending.back === 'string' ? pending.back : ''
  const silent = pending.silent === true
  if (silent) drop(env.local, GOOGLE_AWAY_KEY)

  const fail = (notice: SignInNotice): ReturnOutcome => {
    if (silent) {
      // The quiet attempt did not work (Google wants to ask something): the person stays known,
      // the token is gone, and the mark stops another attempt in this launch.
      // Nor in later launches: it waits for a tap on "sign in again" (§19.2).
      const s = loadSession(env)
      if (s) {
        writeJson(env.local, GOOGLE_SESSION_KEY, { ...s, token: null, expiresAt: 0 })
        writeJson(env.local, GOOGLE_REFUSED_KEY, s.sub)
      }
      return { back, result: 'silent-failed' }
    }
    writeJson(env.session, GOOGLE_NOTICE_KEY, notice)
    return { back, result: notice }
  }

  // Our own attempt, but it took too long to be trusted (and the screen may be somebody else's by now).
  if (typeof pending.at !== 'number' || now - pending.at > PENDING_MAX_AGE_MS) return fail('failed')
  if (p.has('error')) return fail(p.get('error') === 'access_denied' ? 'cancelled' : 'failed')

  const token = p.get('access_token')
  const expiresIn = Number(p.get('expires_in'))
  const claims = decodeJwtPayload(p.get('id_token') ?? '')
  const idOk = claims !== null
    && claims.aud === clientId
    && typeof claims.iss === 'string' && ISSUERS.has(claims.iss)
    && claims.nonce === pending.nonce
    && typeof claims.sub === 'string' && claims.sub !== ''
    && typeof claims.exp === 'number' && claims.exp * 1000 > now - 5 * 60_000
  if (!token || !idOk || !Number.isFinite(expiresIn) || expiresIn <= 0) return fail('failed')
  // Google lets the person untick single permissions; without the Drive one sync cannot work.
  if (!(p.get('scope') ?? '').split(/[\s+]+/).includes(DRIVE_APPDATA_SCOPE)) return fail('no-drive')

  const sub = claims.sub as string
  // The quiet renewal is for the known person only; it must never switch accounts by itself.
  if (silent && loadSession(env)?.sub !== sub) return fail('failed')
  const name = typeof claims.name === 'string' && claims.name.trim() !== '' ? claims.name.trim() : 'Google'
  const stored = writeJson(env.local, GOOGLE_SESSION_KEY, {
    sub, name, token, expiresAt: now + expiresIn * 1000,
  } satisfies Session)
  if (!stored) return fail('failed')
  // A fresh token: the next launch may renew quietly again.
  drop(env.session, GOOGLE_SILENT_KEY)
  drop(env.session, GOOGLE_NOTICE_KEY)
  drop(env.local, GOOGLE_AWAY_KEY)
  drop(env.local, GOOGLE_REFUSED_KEY)
  return { back, result: 'signed-in' }
}

/**
 * The quiet renewal at launch (§19.2). Leaves the page and returns true when: somebody is known,
 * their token is dead or about to die, the browser is online, the person is not in the editor,
 * and it has not been tried since the last successful sign-in in this tab.
 */
export function startSilentRefreshIfDue(clientId: string, env: GoogleEnv = browserEnv()): boolean {
  const s = silentRefreshDue(env)
  if (!s) return false
  if (!writeJson(env.session, GOOGLE_SILENT_KEY, env.now())) return false
  if (!writeJson(env.local, GOOGLE_AWAY_KEY, env.now())) return false
  return depart(clientId, env, true, s.sub)
}

/** The person whose token should be renewed quietly right now, or null. Changes nothing. */
function silentRefreshDue(env: GoogleEnv): Session | null {
  const s = loadSession(env)
  if (!s || tokenAlive(s, env.now(), RENEW_AHEAD_MS)) return null
  if (!env.online() || !env.session) return null
  if (env.session.getItem(GOOGLE_SILENT_KEY) !== null) return null
  if (readJson<string>(env.local, GOOGLE_REFUSED_KEY) === s.sub) return null
  const where = env.whereAmI()
  const hash = where.includes('#') ? where.slice(where.indexOf('#')) : ''
  if (hash === '#/new' || /^#\/recipe\/[^/]+\/edit$/.test(hash)) return null
  // If Google ever keeps the person on its own page instead of sending them back (the app was
  // removed from the account, the address is no longer registered), the next launch must not
  // walk into the same wall: it finds this mark and waits for a tap on "sign in again".
  const away = readJson<number>(env.local, GOOGLE_AWAY_KEY)
  if (typeof away === 'number' && env.now() - away < AWAY_BLOCK_MS) return null
  return s
}

/** The note about the last failed sign-in of this tab; it goes away with the next attempt. */
export function readSignInNotice(session: Store | null = safeStore(() => sessionStorage)): SignInNotice | null {
  const notice = readJson<string>(session, GOOGLE_NOTICE_KEY)
  return notice === 'no-drive' || notice === 'cancelled' || notice === 'failed' ? notice : null
}

/**
 * Run once at launch, before anything else reads the address. Takes Google's answer out of the
 * address (putting the person back where they were), or starts the quiet renewal. Returns true
 * when the page is leaving for Google: nothing should be rendered then.
 */
export async function handleGoogleLaunch(clientId: string, env: GoogleEnv = browserEnv()): Promise<boolean> {
  // The address is settled before the first `await`: nothing else has read it yet.
  const outcome = consumeGoogleReturn(location.hash, clientId, env)
  if (outcome) {
    const back = /^$|^[?#]/.test(outcome.back) ? outcome.back : ''
    history.replaceState(null, '', location.pathname + back)
    return false
  }
  if (!silentRefreshDue(env)) return false
  // "Online" may be a hotel Wi-Fi page: leaving for an unreachable Google would strand the
  // person on a browser error instead of their recipes.
  if (!(await env.reachable())) return false
  return startSilentRefreshIfDue(clientId, env)
}

// ─── The Auth implementation ───

export interface GoogleAuth extends Auth {
  /** Stops listening to other tabs (tests, and when sync is rebuilt). */
  dispose(): void
}

export function createGoogleRedirectAuth(clientId: string, env: GoogleEnv = browserEnv()): GoogleAuth {
  const listeners = new Set<AuthListener>()
  let session = loadSession(env)
  let current = stateOf(session, env.now())

  function refresh() {
    const next = stateOf(session, env.now())
    if (next.status === current.status && next.user?.id === current.user?.id && next.user?.name === current.user?.name) return
    current = next
    for (const l of [...listeners]) l(current)
  }

  function save(next: Session | null) {
    session = next
    if (next) writeJson(env.local, GOOGLE_SESSION_KEY, next)
    else drop(env.local, GOOGLE_SESSION_KEY)
    refresh()
  }

  // Another tab signed in, out or renewed the token: follow it.
  const onStorage = (e: StorageEvent) => {
    if (e.key !== null && e.key !== GOOGLE_SESSION_KEY) return
    session = loadSession(env)
    refresh()
  }
  const canListen = typeof window !== 'undefined' && typeof window.addEventListener === 'function'
  if (canListen) window.addEventListener('storage', onStorage)

  return {
    signIn() {
      if (!env.online()) return Promise.reject(new Error('Offline'))
      if (!depart(clientId, env, false, session?.sub ?? null)) {
        return Promise.reject(new Error('Cannot remember the sign-in attempt'))
      }
      // The page is leaving. If the browser brings it back from its cache instead ("back" on
      // Google's screen), settle so the button does not stay busy for ever.
      return new Promise<void>((resolve) => {
        if (canListen) window.addEventListener('pageshow', () => resolve(), { once: true })
      })
    },
    async signOut() {
      drop(env.session, GOOGLE_SILENT_KEY)
      drop(env.session, GOOGLE_NOTICE_KEY)
      drop(env.local, GOOGLE_AWAY_KEY)
      drop(env.local, GOOGLE_REFUSED_KEY)
      save(null)
    },
    async getToken() {
      // Read again: another tab may have renewed it, and time has passed since the last look.
      session = loadSession(env)
      refresh()
      return session && tokenAlive(session, env.now()) ? session.token : null
    },
    getState: () => current,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    tokenRejected() {
      // Only the token this tab was using is dropped; a newer one from another tab stays.
      const latest = loadSession(env)
      if (latest && session && latest.token !== session.token && tokenAlive(latest, env.now())) {
        session = latest
        refresh()
        return
      }
      if (session) save({ ...session, token: null, expiresAt: 0 })
    },
    dispose() {
      if (canListen) window.removeEventListener('storage', onStorage)
    },
  }
}
