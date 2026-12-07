import { isLocalDevHost } from '../domain/local-host'
import { GOOGLE_CLIENT_ID } from '../config'
import { createDisabledAuth } from './disabled'
import { createGoogleRedirectAuth, handleGoogleLaunch } from './google'
import { createEmulatedAuth, EMU_NAME_PATTERN, type KeyValueStore } from './emulated'
import type { Auth } from './types'

export type { Auth, AuthState, AuthStatus, AuthUser } from './types'

export interface LocationLike {
  hostname: string
  search: string
}


/**
 * The emulated user's name when test mode is allowed, otherwise null. Allowed ONLY on the
 * developer's own machine: on any other host `?emu=` is ignored, so a crafted link can never
 * put the live site into a fake account.
 */
export function emulatedUserName(loc: LocationLike): string | null {
  if (!isLocalDevHost(loc.hostname)) return null
  const name = new URLSearchParams(loc.search).get('emu')
  return name !== null && EMU_NAME_PATTERN.test(name) ? name : null
}

export interface CreateAuthOptions {
  location?: LocationLike
  clientId?: string | null
  store?: KeyValueStore | null
}

export function createAuth(options: CreateAuthOptions = {}): Auth {
  const loc = options.location ?? globalThis.location
  const clientId = options.clientId === undefined ? GOOGLE_CLIENT_ID : options.clientId

  const emuName = loc ? emulatedUserName(loc) : null
  if (emuName !== null) {
    return options.store === undefined ? createEmulatedAuth(emuName) : createEmulatedAuth(emuName, options.store)
  }

  // Real Google sign-in by page redirect (§19.1, chosen by probe 6a). Without a client id, or
  // without a browser to redirect, the app is simply local-only.
  if (clientId !== null && typeof window !== 'undefined') return createGoogleRedirectAuth(clientId)

  return createDisabledAuth()
}

/**
 * Run once at launch, before the address is read by anything else (§19.2): takes the answer of a
 * sign-in out of the address, or starts the quiet renewal of an expired one. True: the page is
 * leaving, render nothing.
 */
export async function handleSignInLaunch(loc: LocationLike = globalThis.location): Promise<boolean> {
  if (GOOGLE_CLIENT_ID === null || !loc || emulatedUserName(loc) !== null) return false
  try {
    return await handleGoogleLaunch(GOOGLE_CLIENT_ID)
  } catch {
    // Sign-in must never stand between the person and their recipes.
    return false
  }
}
