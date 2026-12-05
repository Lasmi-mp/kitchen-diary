import { GOOGLE_CLIENT_ID } from '../config'
import { createDisabledAuth } from './disabled'
import { createEmulatedAuth, EMU_NAME_PATTERN, type KeyValueStore } from './emulated'
import type { Auth } from './types'

export type { Auth, AuthState, AuthStatus, AuthUser } from './types'

export interface LocationLike {
  hostname: string
  search: string
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1'])

/**
 * The emulated user's name when test mode is allowed, otherwise null. Allowed ONLY on the
 * developer's own machine: on any other host `?emu=` is ignored, so a crafted link can never
 * put the live site into a fake account.
 */
export function emulatedUserName(loc: LocationLike): string | null {
  if (!LOCAL_HOSTS.has(loc.hostname)) return null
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

  if (clientId !== null) {
    // ─── THE ONE PLACE WHERE REAL GOOGLE SIGN-IN WILL BE CHOSEN (stage 7, §19.1) ───
    // Replace this line with the implementation picked by probe 6a, e.g.
    // `return createGoogleRedirectAuth(clientId)`. Until then a configured client id still
    // means "no cloud", so the app stays fully usable locally.
    return createDisabledAuth()
  }

  return createDisabledAuth()
}
