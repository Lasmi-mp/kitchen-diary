// The narrow sign-in interface (architecture §19.1). Synchronisation knows only this, so the way
// of signing in (page redirect, Google Identity Services, code flow) can be swapped by replacing
// one module. Nothing here may assume Google.

export type AuthStatus = 'disabled' | 'signed-out' | 'signed-in' | 'needs-refresh'

export interface AuthUser {
  /** Stable account id: decides whose data sits on this device (§5 "account switch"). */
  id: string
  /** For display only. */
  name: string
}

export interface AuthState {
  /**
   * - `disabled`: no cloud at all (`GOOGLE_CLIENT_ID === null`), the app is local-only;
   * - `signed-out`: cloud available, nobody signed in;
   * - `signed-in`: a usable token is believed to exist;
   * - `needs-refresh`: the person is known but the token died; one tap on "refresh sign-in"
   *   (`signIn()`) fixes it. Not an error (§19.2).
   */
  status: AuthStatus
  /** Present for `signed-in` and `needs-refresh` (the last known person), otherwise null. */
  user: AuthUser | null
}

export type AuthListener = (state: AuthState) => void

export interface Auth {
  /**
   * Starts sign-in, or refreshes an expired one. Must only be called from a user action:
   * a real implementation may leave the page (redirect) and never resolve.
   */
  signIn(): Promise<void>
  /** Forgets the token and the person. Local data is not touched (that is the engine's call). */
  signOut(): Promise<void>
  /** A valid token, or null when there is none. Never prompts the person, never redirects. */
  getToken(): Promise<string | null>
  getState(): AuthState
  /** Called with the new state after every change. Returns the unsubscribe function. */
  subscribe(listener: AuthListener): () => void
  /**
   * The cloud rejected the token (HTTP 401). The implementation drops it and moves to
   * `needs-refresh` (if someone was signed in). Called by the sync engine.
   */
  tokenRejected(): void
}

export const SIGNED_OUT: AuthState = { status: 'signed-out', user: null }
export const DISABLED: AuthState = { status: 'disabled', user: null }
