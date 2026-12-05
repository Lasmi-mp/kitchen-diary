// Search, filters, sorting and suggestions for the recipe list (architecture §9, §17.3, §17.4).
// All recipes are already in memory, so everything here is synchronous and works offline.
// Pure logic: no React, no texts; the screen owns the index object and the list state.

import MiniSearch, { type QueryCombination } from 'minisearch'
import type { Category, Recipe } from '../data/model'
import {
  displayName,
  findProduct,
  namesOf,
  normalizeName,
  productById,
  suggestProducts,
  type AnyProduct,
  type CustomProduct,
  type Lang,
} from '../data/nutrition'
import { NO_CATEGORY, type ListState, type SortKey } from './list-state'

// ── Text normalisation and tokens ───────────────────────────────────────────────────────────

/** Every apostrophe people type in "м'ясо": modifier letter, quotes, grave, acute, prime, ASCII. */
const APOSTROPHES = /[ʼ’‘`´′']/g
const DASHES = /[‐‑‒–—]/g
/** Anything that is not a letter, a digit, an apostrophe or a hyphen separates words. */
const SEPARATORS = /[^\p{L}\p{M}\p{N}'-]+/u

/** Lower case, NFC, one kind of apostrophe, one kind of hyphen. */
export function normalizeSearchText(text: string): string {
  return text.normalize('NFC').toLowerCase().replace(APOSTROPHES, "'").replace(DASHES, '-')
}

/** Whole words, as typed: "м'ясо" and "будь-який" stay one word each. */
function words(text: string): string[] {
  const out: string[] = []
  for (const raw of normalizeSearchText(text).split(SEPARATORS)) {
    const word = raw.replace(/^['-]+|['-]+$/g, '')
    if (word) out.push(word)
  }
  return out
}

/**
 * Terms for the index: every whole word, and for words with an apostrophe or a hyphen also their
 * parts, so "м'ясо" is found by "м'ясо" and by "ясо", "сирно-вершковий" by "вершковий".
 * One-letter parts ("м" of "м'ясо") would match everything by prefix, so they are skipped.
 */
export function tokenize(text: string): string[] {
  const out: string[] = []
  for (const word of words(text)) {
    out.push(word)
    if (!/['-]/.test(word)) continue
    for (const part of word.split(/['-]+/)) if (part.length > 1) out.push(part)
  }
  return out
}

// Ukrainian case and number endings, longest first. Stripping them gives a stem that is searched
// by prefix, so «морквою» also finds «морква» and «моркви» (fuzziness alone cannot bridge two
// letters on a six-letter word without matching far too much).
const UK_ENDINGS = [
  'ами', 'ями', 'ові', 'еві', 'ого', 'ому', 'ими', 'ою', 'ею', 'єю', 'ах', 'ях', 'ів', 'їв', 'ом',
  'ем', 'ам', 'ям', 'ий', 'ій', 'их', 'им', 'а', 'я', 'у', 'ю', 'і', 'ї', 'и', 'е', 'є', 'о', 'ь',
]
/** A stem shorter than this is too broad a prefix to be worth an extra query. */
const MIN_STEM = 4

function stem(term: string): string | null {
  if (!/[а-яіїєґ]/.test(term)) return null
  for (const ending of UK_ENDINGS) {
    if (term.endsWith(ending) && term.length - ending.length >= MIN_STEM) return term.slice(0, -ending.length)
  }
  return null
}

/** Edit distance allowed for a query term: none below 4 letters ("рис" must not find "ріс"). */
export function fuzziness(term: string): number {
  const n = Array.from(term).length
  if (n < 4) return 0
  return n < 7 ? 1 : 2
}

// ── The index ───────────────────────────────────────────────────────────────────────────────

type Field = 'title' | 'ingredients' | 'tags' | 'plainText'
const FIELDS: Field[] = ['title', 'ingredients', 'tags', 'plainText']

/** Title first; ingredients and tags are short and deliberate; the method text is long and noisy. */
export const FIELD_BOOST: Record<Field, number> = { title: 5, ingredients: 2, tags: 2, plainText: 1 }

function extractField(recipe: Recipe, field: string): string {
  switch (field) {
    case 'id': return recipe.id
    case 'title': return recipe.title
    case 'ingredients': return recipe.ingredients.map((i) => i.name).join(' \n ')
    case 'tags': return recipe.tags.join(' \n ')
    case 'plainText': return recipe.plainText
    default: return ''
  }
}

export interface RecipeIndex {
  /**
   * Brings the index in line with the library: adds new recipes, re-indexes those whose `updated`
   * changed, drops those that are gone or in the trash. Unchanged recipes cost one map lookup, so
   * it is meant to be called after every library change.
   */
  sync(recipes: readonly Recipe[]): void
  /** Ids by relevance; null for an empty query, meaning "no text filter". */
  search(query: string): string[] | null
  /** Number of indexed recipes (for tests and diagnostics). */
  readonly size: number
}

export function createRecipeIndex(): RecipeIndex {
  const mini = new MiniSearch<Recipe>({
    idField: 'id',
    fields: FIELDS,
    storeFields: [],
    extractField: (doc, field) => extractField(doc, field),
    tokenize: (text) => tokenize(text),
    // Terms are already normalised by tokenize; an empty one is dropped.
    processTerm: (term) => term || null,
  })
  /** id → `updated` of the indexed version */
  const indexed = new Map<string, number>()

  function sync(recipes: readonly Recipe[]): void {
    const seen = new Set<string>()
    for (const r of recipes) {
      if (r.deleted || r.purged || seen.has(r.id)) continue
      seen.add(r.id)
      const version = indexed.get(r.id)
      if (version === r.updated) continue
      if (version === undefined) mini.add(r)
      else mini.replace(r)
      indexed.set(r.id, r.updated)
    }
    for (const id of indexed.keys()) {
      if (seen.has(id)) continue
      // discard needs only the id (remove would need the exact indexed document, which may be gone).
      mini.discard(id)
      indexed.delete(id)
    }
  }

  function search(query: string): string[] | null {
    const terms = words(query)
    if (!terms.length) return null
    // Every word of the query must match (the list narrows as one types), each either itself —
    // by prefix or with a typo — or through its stem by prefix.
    const results = mini.search(
      {
        combineWith: 'AND',
        queries: terms.map((term): QueryCombination => {
          const s = stem(term)
          const self: QueryCombination = { queries: [term], prefix: true, fuzzy: fuzziness(term) }
          return s ? { combineWith: 'OR', queries: [self, { queries: [s], prefix: true, fuzzy: false }] } : self
        }),
      },
      {
        boost: FIELD_BOOST,
        // The query is split by our own rules above; inside the tree each leaf is one word.
        tokenize: (text) => [text],
        processTerm: (term) => term || null,
      },
    )
    return results.map((r) => String(r.id))
  }

  return {
    sync,
    search,
    get size() {
      return indexed.size
    },
  }
}

// ── Ingredient keys ─────────────────────────────────────────────────────────────────────────

/** One ingredient (or one filter value) as the filters see it. */
export interface IngredientEntry {
  /** product id, or the normalised name for products the dictionary does not know */
  key: string
  /** the normalised name, for the prefix fallback */
  name: string
  known: boolean
  /** as written (trimmed): the first spelling in the recipe, or the filter value */
  written: string
}

/** Shortest name the prefix fallback works with: "рис" yes, "ри" no. */
const MIN_PREFIX = 3

function entryOf(value: string, extra?: readonly CustomProduct[]): IngredientEntry | null {
  const name = normalizeName(value)
  if (!name) return null
  // A filter value may already be a key (a suggestion's product id) or a name as typed.
  const product = productById(value, extra) ?? findProduct(name, extra)
  const written = value.trim()
  return product ? { key: product.id, name, known: true, written } : { key: name, name, known: false, written }
}

/** Turns filter values (keys or names) into entries; empty ones are dropped. */
export function resolveIngredients(values: readonly string[], extra?: readonly CustomProduct[]): IngredientEntry[] {
  return values.map((v) => entryOf(v, extra)).filter((e): e is IngredientEntry => e !== null)
}

const prefixEither = (a: string, b: string): boolean =>
  Math.min(a.length, b.length) >= MIN_PREFIX && (a.startsWith(b) || b.startsWith(a))

/**
 * Whether a recipe ingredient is what a filter value asks for: the same product key; or, when
 * the dictionary does not know one of them, names that start one with the other («гарбуз» /
 * «гарбуза», «топінамбур» / «топінамбури»). Two known products never match by name, so «рис»
 * does not find «рисове борошно».
 */
export function ingredientMatches(item: IngredientEntry, wanted: IngredientEntry): boolean {
  if (item.key === wanted.key) return true
  if (item.known && wanted.known) return false
  return prefixEither(item.name, wanted.name)
}

export interface KeyCache {
  /** The entries of a recipe's ingredients (unique by key, empty names skipped), cached. */
  entries(recipe: Recipe): readonly IngredientEntry[]
}

/**
 * Per-recipe ingredient entries, cached by id + `updated` so filtering a long list on every
 * keystroke does not run the dictionary again. The user's own products change what a name
 * means, so a different `extra` array empties the cache.
 */
export function createKeyCache(): KeyCache & { forExtra(extra?: readonly CustomProduct[]): KeyCache } {
  let lastExtra: readonly CustomProduct[] | undefined
  const cache = new Map<string, { updated: number; entries: IngredientEntry[] }>()
  const entries = (recipe: Recipe): IngredientEntry[] => {
    const hit = cache.get(recipe.id)
    if (hit && hit.updated === recipe.updated) return hit.entries
    const seen = new Set<string>()
    const list: IngredientEntry[] = []
    for (const ing of recipe.ingredients) {
      const e = entryOf(ing.name, lastExtra)
      if (!e || seen.has(e.key)) continue
      seen.add(e.key)
      list.push(e)
    }
    cache.set(recipe.id, { updated: recipe.updated, entries: list })
    return list
  }
  const self = {
    entries,
    forExtra(extra?: readonly CustomProduct[]): KeyCache {
      if (extra !== lastExtra) {
        lastExtra = extra
        cache.clear()
      }
      return self
    },
  }
  return self
}

/** Shared by default, so callers that pass no cache still get one. */
const defaultKeyCache = createKeyCache()

/** The cache to use for a context: the given one or the shared one, bound to `extra`. */
export function keyCacheFor(ctx: { keys?: ReturnType<typeof createKeyCache>; extra?: readonly CustomProduct[] }): KeyCache {
  return (ctx.keys ?? defaultKeyCache).forExtra(ctx.extra)
}

// ── Filters and sorting ─────────────────────────────────────────────────────────────────────

export interface FilterContext {
  /** Ids from `RecipeIndex.search` by relevance; null (or absent) means no text filter. */
  matches?: readonly string[] | null
  /** For the title order, e.g. 'uk' or 'en'. */
  locale?: string
  /** Existing categories: with them, an id that no longer exists counts as "no category". */
  categories?: readonly Category[]
  /** The user's own products, passed to the dictionary. */
  extra?: readonly CustomProduct[]
  /** A cache from createKeyCache(); a shared one is used when absent. */
  keys?: ReturnType<typeof createKeyCache>
}

/** The filter part of the list state; `q` and `sort` are not needed here. */
export type FilterState = Pick<
  ListState,
  'category' | 'tags' | 'has' | 'without' | 'fav' | 'photo' | 'imported' | 'minDifficulty' | 'maxDifficulty' | 'minTaste'
> &
  Partial<Pick<ListState, 'sort'>>

export const hasPhoto = (r: Recipe): boolean => r.coverImageId !== null || r.imageIds.length > 0

/**
 * The recipes the list shows: not deleted, matching the search (when there is one) and every
 * filter, sorted by `state.sort`. Ratings that are not set never pass a rating filter.
 */
export function applyFilters(recipes: readonly Recipe[], state: FilterState, ctx: FilterContext = {}): Recipe[] {
  const matches = ctx.matches ?? null
  const matchSet = matches ? new Set(matches) : null
  const known = ctx.categories ? new Set(ctx.categories.map((c) => c.id)) : null
  const categoriesOf = (r: Recipe) => (known ? r.categoryIds.filter((id) => known.has(id)) : r.categoryIds)
  const tags = state.tags.map((t) => t.trim().toLowerCase()).filter(Boolean)
  const has = resolveIngredients(state.has, ctx.extra)
  const without = resolveIngredients(state.without, ctx.extra)
  const keys = has.length || without.length ? keyCacheFor(ctx) : null

  const out = recipes.filter((r) => {
    if (r.deleted || r.purged) return false
    if (matchSet && !matchSet.has(r.id)) return false
    if (state.category) {
      const ids = categoriesOf(r)
      if (state.category === NO_CATEGORY ? ids.length > 0 : !ids.includes(state.category)) return false
    }
    if (state.fav && !r.favorite) return false
    if (state.photo && !hasPhoto(r)) return false
    if (state.imported && r.source.kind !== 'imported') return false
    if (state.minDifficulty !== null && (r.difficulty === null || r.difficulty < state.minDifficulty)) return false
    if (state.maxDifficulty !== null && (r.difficulty === null || r.difficulty > state.maxDifficulty)) return false
    if (state.minTaste !== null && (r.taste === null || r.taste < state.minTaste)) return false
    if (tags.length) {
      const own = new Set(r.tags.map((t) => t.trim().toLowerCase()))
      if (!tags.every((t) => own.has(t))) return false
    }
    if (keys) {
      const items = keys.entries(r)
      if (!has.every((w) => items.some((i) => ingredientMatches(i, w)))) return false
      if (without.some((w) => items.some((i) => ingredientMatches(i, w)))) return false
    }
    return true
  })
  return sortRecipes(out, state.sort ?? 'auto', { matches, locale: ctx.locale })
}

/** Unrated last, whatever the direction. */
const byRating = (a: number | null, b: number | null, dir: 1 | -1): number => {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1
  return (a - b) * dir
}

/**
 * Sorts a copy. `auto`: by relevance when there are search matches, else recently changed.
 * Title: alphabetical by the locale's rules (Ukrainian: …г ґ д е є ж з и і ї й…), numbers in
 * natural order. Difficulty: easiest first; taste: best first; unrated last in both. Ties go to
 * the more recently changed recipe, then the id, so the order is stable between renders.
 */
export function sortRecipes(
  recipes: readonly Recipe[],
  sort: SortKey,
  ctx: { matches?: readonly string[] | null; locale?: string } = {},
): Recipe[] {
  const list = [...recipes]
  const tie = (a: Recipe, b: Recipe) => b.updated - a.updated || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  const matches = ctx.matches ?? null
  if (sort === 'auto' && matches) {
    const rank = new Map(matches.map((id, i) => [id, i]))
    const at = (r: Recipe) => rank.get(r.id) ?? Number.MAX_SAFE_INTEGER
    return list.sort((a, b) => at(a) - at(b) || tie(a, b))
  }
  switch (sort) {
    case 'title': {
      const collator = new Intl.Collator(ctx.locale, { sensitivity: 'base', numeric: true })
      return list.sort((a, b) => collator.compare(a.title.trim(), b.title.trim()) || tie(a, b))
    }
    case 'created':
      return list.sort((a, b) => b.created - a.created || tie(a, b))
    case 'difficulty':
      return list.sort((a, b) => byRating(a.difficulty, b.difficulty, 1) || tie(a, b))
    case 'taste':
      return list.sort((a, b) => byRating(a.taste, b.taste, -1) || tie(a, b))
    default:
      return list.sort(tie)
  }
}

// ── Suggestions ─────────────────────────────────────────────────────────────────────────────

export interface IngredientSuggestion {
  /** what goes into the filter / fridge list: a product id or a normalised name */
  key: string
  /** what the user sees */
  label: string
}

const startsAtWord = (text: string, q: string): boolean =>
  text.startsWith(q) || text.includes(' ' + q) || text.includes('-' + q)

/**
 * Autocomplete for "contains", "without" and the fridge. First the products of the user's own
 * recipes (more recipes first), then the dictionary (`suggestProducts`), without repeating a key.
 * A known product is labelled with its dictionary name in `lang` («огірки свіжі» → «огірок»),
 * an unknown one as first written. An empty query lists the user's most used ingredients.
 */
export function suggestIngredients(
  query: string,
  recipes: readonly Recipe[],
  lang: Lang,
  limit = 8,
  extra?: readonly CustomProduct[],
): IngredientSuggestion[] {
  if (limit <= 0) return []
  const q = normalizeName(query)
  const keys = keyCacheFor({ extra })
  const own = new Map<string, { label: string; count: number; names: Set<string>; product: AnyProduct | null }>()
  for (const r of recipes) {
    if (r.deleted || r.purged) continue
    for (const e of keys.entries(r)) {
      let item = own.get(e.key)
      if (!item) {
        const product = e.known ? productById(e.key, extra) : null
        item = { label: product ? displayName(product, lang) : e.written, count: 0, names: new Set(), product }
        own.set(e.key, item)
      }
      item.count += 1
      item.names.add(e.name)
    }
  }
  const collator = new Intl.Collator(lang)
  const matching = [...own.entries()].filter(([, item]) => {
    if (!q) return true
    const names = [...item.names, normalizeName(item.label)]
    if (item.product) names.push(...('name' in item.product ? [item.product.name] : namesOf(item.product)).map(normalizeName))
    return names.some((n) => startsAtWord(n, q))
  })
  matching.sort(([, a], [, b]) => b.count - a.count || collator.compare(a.label, b.label))
  const out: IngredientSuggestion[] = []
  const used = new Set<string>()
  for (const [key, item] of matching) {
    if (out.length >= limit) return out
    used.add(key)
    out.push({ key, label: item.label })
  }
  if (!q) return out
  for (const p of suggestProducts(q, lang, limit + used.size, extra)) {
    if (out.length >= limit) break
    if (used.has(p.id)) continue
    used.add(p.id)
    out.push({ key: p.id, label: displayName(p, lang) })
  }
  return out
}

export interface TagCount {
  /** the spelling used most often (the first one seen on a tie) */
  tag: string
  count: number
}

/** Every tag of the live recipes, merged without regard to case; most used first, then A–Z. */
export function allTags(recipes: readonly Recipe[], locale?: string): TagCount[] {
  const merged = new Map<string, { count: number; spellings: Map<string, number> }>()
  for (const r of recipes) {
    if (r.deleted || r.purged) continue
    const seen = new Set<string>()
    for (const raw of r.tags) {
      const tag = raw.trim()
      const id = tag.toLowerCase()
      if (!tag || seen.has(id)) continue
      seen.add(id)
      let item = merged.get(id)
      if (!item) merged.set(id, (item = { count: 0, spellings: new Map() }))
      item.count += 1
      item.spellings.set(tag, (item.spellings.get(tag) ?? 0) + 1)
    }
  }
  const collator = new Intl.Collator(locale, { sensitivity: 'base' })
  return [...merged.values()]
    .map((item) => {
      let best = ''
      let most = 0
      for (const [spelling, n] of item.spellings) if (n > most) [best, most] = [spelling, n]
      return { tag: best, count: item.count }
    })
    .sort((a, b) => b.count - a.count || collator.compare(a.tag, b.tag))
}
