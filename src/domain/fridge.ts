// "What's in the fridge" (architecture §17.5): the user ticks what they have and gets the dishes
// they can cook from it, ordered by how much is already there, with "missing: sour cream, dill".
// A development of the "contains" filter (§9), so ingredients are matched the same way.

import type { Recipe } from '../data/model'
import { PRODUCTS, type CustomProduct } from '../data/nutrition'
import { ingredientMatches, keyCacheFor, resolveIngredients, type createKeyCache, type IngredientEntry } from './search'

/** What is kept between launches (storage is not this module's business). */
export interface FridgeState {
  /** product keys (or names for unknown products) the user has now */
  have: string[]
  /** keys that are always at home: salt, water, oil… */
  alwaysHave: string[]
  updated: number
}

export interface FridgeMatch {
  id: string
  /** ingredients present, including those that are always at home */
  haveCount: number
  /** distinct ingredients of the recipe (empty names ignored) */
  total: number
  /** what is missing, as written in the recipe, in recipe order */
  missing: string[]
  ready: boolean
}

/** The dictionary's staples (salt, water, sunflower oil, flour, sugar, black pepper). */
export function defaultAlwaysHave(): string[] {
  return PRODUCTS.filter((p) => p.staple).map((p) => p.id)
}

export function emptyFridgeState(now = Date.now()): FridgeState {
  return { have: [], alwaysHave: defaultAlwaysHave(), updated: now }
}

export interface FridgeOptions {
  /** for the title tiebreak */
  locale?: string
  extra?: readonly CustomProduct[]
  keys?: ReturnType<typeof createKeyCache>
}

const anyMatch = (item: IngredientEntry, list: readonly IngredientEntry[]) => list.some((w) => ingredientMatches(item, w))

/**
 * Every live recipe with at least one ingredient from `have` (staples alone do not count, or
 * every dish with salt would show up). Order: ready to cook first, then fewer missing, then more
 * ingredients at hand, then by title. Ingredients covered by `alwaysHave` are present and never
 * listed as missing.
 */
export function rankByFridge(
  recipes: readonly Recipe[],
  have: readonly string[],
  alwaysHave: readonly string[],
  options: FridgeOptions = {},
): FridgeMatch[] {
  const haveEntries = resolveIngredients(have, options.extra)
  if (!haveEntries.length) return []
  const staples = resolveIngredients(alwaysHave, options.extra)
  const keys = keyCacheFor(options)
  const rows: { match: FridgeMatch; title: string }[] = []
  for (const r of recipes) {
    if (r.deleted || r.purged) continue
    const entries = keys.entries(r)
    let fromFridge = 0
    let present = 0
    const missingKeys = new Set<string>()
    for (const e of entries) {
      const inFridge = anyMatch(e, haveEntries)
      if (inFridge) fromFridge += 1
      if (inFridge || anyMatch(e, staples)) present += 1
      else missingKeys.add(e.key)
    }
    if (!fromFridge) continue
    rows.push({
      title: r.title,
      match: {
        id: r.id,
        haveCount: present,
        total: entries.length,
        // Entries keep recipe order and the first spelling, once per product.
        missing: entries.filter((e) => missingKeys.has(e.key)).map((e) => e.written),
        ready: missingKeys.size === 0,
      },
    })
  }
  const collator = new Intl.Collator(options.locale, { sensitivity: 'base', numeric: true })
  rows.sort(
    (a, b) =>
      Number(b.match.ready) - Number(a.match.ready) ||
      a.match.missing.length - b.match.missing.length ||
      b.match.haveCount - a.match.haveCount ||
      collator.compare(a.title, b.title) ||
      (a.match.id < b.match.id ? -1 : 1),
  )
  return rows.map((row) => row.match)
}
