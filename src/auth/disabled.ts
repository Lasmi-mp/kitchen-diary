import { DISABLED, type Auth } from './types'

/**
 * The auth used when there is no cloud (`GOOGLE_CLIENT_ID === null`, §6): a fork runs without any
 * Google project. Every method is a harmless no-op so callers need no special case.
 */
export function createDisabledAuth(): Auth {
  return {
    signIn: () => Promise.resolve(),
    signOut: () => Promise.resolve(),
    getToken: () => Promise.resolve(null),
    getState: () => DISABLED,
    // The state never changes, so there is nothing to notify about.
    subscribe: () => () => {},
    tokenRejected: () => {},
  }
}
