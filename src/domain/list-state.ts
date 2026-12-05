// The state of the recipe list (search, filters, sorting) kept in the URL hash (architecture §9:
// "back" returns to the same list). Pure functions: the router wires them up elsewhere.
//
// Format, appended to the list hash: `#/?q=борщ&c=<id>&tag=швидко&has=курка,рис&no=гриби&fav=1`.
// Every key and value is percent-encoded with encodeURIComponent, so `&`, `=`, `,`, `%`, `/` and
// `?` inside values never clash with the separators; list items are joined with a bare comma.
// Keys come in a fixed order and defaults are left out, so one state has exactly one spelling.

export type SortKey = 'auto' | 'updated' | 'title' | 'created' | 'difficulty' | 'taste'

/** `auto` is relevance when there is a query, otherwise recently changed. */
export const SORT_KEYS: readonly SortKey[] = ['auto', 'updated', 'title', 'created', 'difficulty', 'taste']

/** The category filter value meaning "recipes without a category". */
export const NO_CATEGORY = 'none'

export interface ListState {
  /** The search text as typed (not trimmed: the search box is bound to it). */
  q: string
  /** A category id, NO_CATEGORY, or null for "all". */
  category: string | null
  /** All of them must be present (case-insensitive). */
  tags: string[]
  /** Ingredients that must all be present: product keys or names as typed. */
  has: string[]
  /** Ingredients none of which may be present. */
  without: string[]
  fav: boolean
  photo: boolean
  imported: boolean
  /** 1–5 or null: difficulty at least / at most, taste at least. */
  minDifficulty: number | null
  maxDifficulty: number | null
  minTaste: number | null
  sort: SortKey
}

export const MAX_QUERY_LENGTH = 100
export const MAX_LIST_ITEMS = 20
/** Longest single list item or category id; anything longer is garbage, not a tag. */
export const MAX_ITEM_LENGTH = 100

export function emptyListState(): ListState {
  return {
    q: '',
    category: null,
    tags: [],
    has: [],
    without: [],
    fav: false,
    photo: false,
    imported: false,
    minDifficulty: null,
    maxDifficulty: null,
    minTaste: null,
    sort: 'auto',
  }
}

/** True when nothing narrows or reorders the list. */
export const isDefaultListState = (state: ListState): boolean => encodeListState(state) === ''

// Lengths are counted in code points, so a cut never splits an emoji or a surrogate pair.
const cut = (text: string, max: number): string => {
  const chars = Array.from(text)
  return chars.length > max ? chars.slice(0, max).join('') : text
}

function cleanList(items: readonly string[], caseless: boolean): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of items) {
    if (typeof raw !== 'string') continue
    const item = cut(raw.trim(), MAX_ITEM_LENGTH).trim()
    const id = caseless ? item.toLowerCase() : item
    if (!item || seen.has(id)) continue
    seen.add(id)
    out.push(item)
    if (out.length >= MAX_LIST_ITEMS) break
  }
  return out
}

const rating = (value: unknown): number | null =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 5 ? value : null

/**
 * The canonical form of a state: what `decodeListState(encodeListState(state))` gives back.
 * Trims and dedupes list items (tags without regard to case), applies the caps, drops ratings
 * outside 1–5 and unknown sort keys.
 */
export function normalizeListState(state: Partial<ListState>): ListState {
  const category = typeof state.category === 'string' ? cut(state.category.trim(), MAX_ITEM_LENGTH).trim() : ''
  return {
    q: typeof state.q === 'string' ? cut(state.q, MAX_QUERY_LENGTH) : '',
    category: category || null,
    tags: cleanList(state.tags ?? [], true),
    has: cleanList(state.has ?? [], false),
    without: cleanList(state.without ?? [], false),
    fav: state.fav === true,
    photo: state.photo === true,
    imported: state.imported === true,
    minDifficulty: rating(state.minDifficulty),
    maxDifficulty: rating(state.maxDifficulty),
    minTaste: rating(state.minTaste),
    sort: SORT_KEYS.includes(state.sort as SortKey) ? (state.sort as SortKey) : 'auto',
  }
}

const enc = encodeURIComponent

/** `?q=…&c=…` (with the leading `?`), or `''` for the default state. */
export function encodeListState(input: ListState): string {
  const s = normalizeListState(input)
  const parts: string[] = []
  const list = (key: string, items: string[]) => {
    if (items.length) parts.push(`${key}=${items.map(enc).join(',')}`)
  }
  if (s.q) parts.push(`q=${enc(s.q)}`)
  if (s.category) parts.push(`c=${enc(s.category)}`)
  list('tag', s.tags)
  list('has', s.has)
  list('no', s.without)
  if (s.fav) parts.push('fav=1')
  if (s.photo) parts.push('photo=1')
  if (s.imported) parts.push('imp=1')
  if (s.minDifficulty !== null) parts.push(`dmin=${s.minDifficulty}`)
  if (s.maxDifficulty !== null) parts.push(`dmax=${s.maxDifficulty}`)
  if (s.minTaste !== null) parts.push(`tmin=${s.minTaste}`)
  if (s.sort !== 'auto') parts.push(`sort=${s.sort}`)
  return parts.length ? '?' + parts.join('&') : ''
}

/** Percent-decoding that never throws; `+` is a space as in form-encoded URLs typed by hand. */
function dec(raw: string): string | null {
  try {
    return decodeURIComponent(raw.replace(/\+/g, ' '))
  } catch {
    return null
  }
}

const decList = (raw: string): string[] =>
  raw
    .split(',')
    .slice(0, MAX_LIST_ITEMS * 4) // a cap before decoding, so a giant list costs nothing
    .map(dec)
    .filter((item): item is string => item !== null)

const decRating = (raw: string): number | null => (/^[1-5]$/.test(raw) ? Number(raw) : null)

/**
 * Reads the state from what follows `?` in the hash. Accepts the string with or without the `?`
 * and a whole hash such as `#/?q=…`. Never throws: unknown keys and undecodable values are
 * ignored, repeated keys — the last one wins, lengths are capped.
 */
export function decodeListState(query: string): ListState {
  const state = emptyListState()
  if (typeof query !== 'string') return state
  const at = query.indexOf('?')
  const body = at >= 0 ? query.slice(at + 1) : query.startsWith('#') ? '' : query
  const partial: Partial<ListState> = {}
  for (const pair of body.split('&').slice(0, 64)) {
    if (!pair) continue
    const eq = pair.indexOf('=')
    const key = eq >= 0 ? pair.slice(0, eq) : pair
    const raw = eq >= 0 ? pair.slice(eq + 1) : ''
    switch (key) {
      case 'q': {
        const q = dec(raw)
        if (q !== null) partial.q = q
        break
      }
      case 'c': {
        const c = dec(raw)
        if (c !== null) partial.category = c
        break
      }
      case 'tag': partial.tags = decList(raw); break
      case 'has': partial.has = decList(raw); break
      case 'no': partial.without = decList(raw); break
      case 'fav': partial.fav = raw === '1'; break
      case 'photo': partial.photo = raw === '1'; break
      case 'imp': partial.imported = raw === '1'; break
      case 'dmin': partial.minDifficulty = decRating(raw); break
      case 'dmax': partial.maxDifficulty = decRating(raw); break
      case 'tmin': partial.minTaste = decRating(raw); break
      case 'sort': partial.sort = raw as SortKey; break
    }
  }
  return normalizeListState(partial)
}
