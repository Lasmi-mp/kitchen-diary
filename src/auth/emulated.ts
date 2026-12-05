import type { Auth, AuthListener, AuthState, AuthStatus } from './types'

// Test mode (§6): a made-up person instead of Google, only on localhost with `?emu=<name>`.
// It behaves like the real thing where the sync engine can tell the difference: a token that
// can die (`expire()`), a `needs-refresh` state, and a person that survives a reload.

export type KeyValueStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export interface EmulatedAuth extends Auth {
  readonly name: string
  /** Simulates the hour-long token running out: `signed-in` → `needs-refresh`. */
  expire(): void
}

interface Saved {
  status: Exclude<AuthStatus, 'disabled'>
  /** Bumped on every sign-in so each refresh gives a different token, like the real one. */
  serial: number
}

export const EMU_NAME_PATTERN = /^[A-Za-z0-9_-]{1,40}$/

export function emulatedAuthKey(name: string): string {
  return `kd.emu.auth.${name}`
}

/** The made-up account id: prefixed so it can never collide with a real Google id. */
export function emulatedUserId(name: string): string {
  return `emu-${name}`
}

function browserStore(): KeyValueStore | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    // Storage may throw in private modes; the emulation then simply forgets on reload.
    return null
  }
}

export function createEmulatedAuth(name: string, store: KeyValueStore | null = browserStore()): EmulatedAuth {
  if (!EMU_NAME_PATTERN.test(name)) throw new Error(`Bad emulated user name: ${name}`)
  const key = emulatedAuthKey(name)
  const listeners = new Set<AuthListener>()
  let saved: Saved = load()

  function load(): Saved {
    try {
      const raw = store?.getItem(key)
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<Saved>
        const ok = parsed.status === 'signed-in' || parsed.status === 'signed-out' || parsed.status === 'needs-refresh'
        if (ok && typeof parsed.serial === 'number') return { status: parsed.status!, serial: parsed.serial }
      }
    } catch {
      // A broken record is treated as "nobody signed in", never as an error.
    }
    return { status: 'signed-out', serial: 0 }
  }

  function state(): AuthState {
    if (saved.status === 'signed-out') return { status: 'signed-out', user: null }
    return { status: saved.status, user: { id: emulatedUserId(name), name } }
  }

  let current = state()

  function set(next: Saved) {
    saved = next
    try {
      store?.setItem(key, JSON.stringify(saved))
    } catch {
      // Keeping the state in memory is enough for the current tab.
    }
    current = state()
    for (const l of [...listeners]) l(current)
  }

  return {
    name,
    signIn: async () => set({ status: 'signed-in', serial: saved.serial + 1 }),
    signOut: async () => set({ status: 'signed-out', serial: saved.serial }),
    getToken: async () => (saved.status === 'signed-in' ? `emu-token-${name}-${saved.serial}` : null),
    getState: () => current,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    tokenRejected() {
      if (saved.status === 'signed-in') set({ status: 'needs-refresh', serial: saved.serial })
    },
    expire() {
      if (saved.status === 'signed-in') set({ status: 'needs-refresh', serial: saved.serial })
    },
  }
}
