// The address of the list as last seen (with its search and filters), so "back" links from the
// recipe and the fridge return to the same list instead of the whole contents. Kept in a module
// variable and in sessionStorage, so it also survives a reload of the recipe page.

import { parseRoute } from '../../router/hash'

const KEY = 'kd.lastList'
const PLAIN = '#/'

/** Only hashes that the router reads as the list are kept; anything else could lead elsewhere. */
const isListHash = (href: unknown): href is string =>
  typeof href === 'string' && href.startsWith('#/') && parseRoute(href).name === 'list'

let last: string | null = null

export function rememberListHref(href: string): void {
  if (!isListHash(href)) return
  last = href
  try {
    sessionStorage.setItem(KEY, href)
  } catch {
    // Storage may be off (private mode, quota): the module variable still serves this session.
  }
}

/** The list hash to go back to; the plain list when nothing (valid) was remembered. */
export function lastListHref(): string {
  if (last !== null) return last
  try {
    const stored = sessionStorage.getItem(KEY)
    if (isListHash(stored)) return (last = stored)
  } catch {
    // ignore: fall back to the plain list
  }
  return PLAIN
}

/** For tests: forget what was remembered. */
export function forgetListHref(): void {
  last = null
  try {
    sessionStorage.removeItem(KEY)
  } catch {
    // ignore
  }
}
