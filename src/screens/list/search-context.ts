// What the list and the fridge screens share: one search index and one ingredient-key cache for
// the whole session (rebuilding them on every visit to the list would redo the work for nothing),
// the user's own products, and the label of an ingredient key in the current language.

import { useMemo } from 'react'
import { useSetting, type Recipe } from '../../data/library'
import { displayName, productById, type CustomProduct, type Lang } from '../../data/nutrition'
import { createKeyCache, createRecipeIndex } from '../../domain/search'

const index = createRecipeIndex()

/** Shared by the list filters and the fridge; cached by recipe id + `updated`. */
export const keyCache = createKeyCache()

/** Ids matching the query by relevance, or null without a query. Syncing is cheap when nothing changed. */
export function searchRecipes(recipes: readonly Recipe[], query: string): string[] | null {
  index.sync(recipes)
  return index.search(query)
}

const NO_PRODUCTS: readonly unknown[] = []

const isCustomProduct = (value: unknown): value is CustomProduct =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as CustomProduct).id === 'string' &&
  typeof (value as CustomProduct).name === 'string'

/** The user's own products (setting `customProducts`), the same array while it is unchanged. */
export function useCustomProducts(): readonly CustomProduct[] | undefined {
  const raw = useSetting<readonly unknown[]>('customProducts', NO_PRODUCTS)
  return useMemo(() => {
    const list = Array.isArray(raw) ? raw.filter(isCustomProduct) : []
    return list.length ? list : undefined
  }, [raw])
}

/** A filter or fridge value (a product id or a name) as the user reads it in `lang`. */
export function ingredientLabel(key: string, lang: Lang, extra?: readonly CustomProduct[]): string {
  const product = productById(key, extra)
  return product ? displayName(product, lang) : key
}
