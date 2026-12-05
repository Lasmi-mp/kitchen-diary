import type { Lang } from '../i18n'

// In-memory diary. It starts empty; stage 2 fills it from IndexedDB.
export type Pair = readonly [en: string, uk: string]

export const loc = (pair: Pair, lang: Lang): string => pair[lang === 'uk' ? 1 : 0]

export interface Category {
  id: string
  name: Pair
}

export interface Recipe {
  id: string
  title: Pair
  categoryId: string
  minutes: number
  servings: number
  ingredients: readonly { name: Pair; amount: Pair }[]
  method: Pair
}

let recipes: readonly Recipe[] = []
let categories: readonly Category[] = []

export function setLibrary(nextRecipes: readonly Recipe[], nextCategories: readonly Category[]): void {
  recipes = nextRecipes
  categories = nextCategories
}

export const allRecipes = (): readonly Recipe[] => recipes
export const allCategories = (): readonly Category[] => categories

export function findRecipe(id: string): Recipe | undefined {
  return recipes.find((recipe) => recipe.id === id)
}

export function categoryName(id: string, lang: Lang): string {
  const category = categories.find((item) => item.id === id)
  return category ? loc(category.name, lang) : ''
}

const fold = (text: string) => text.toLocaleLowerCase()

/** Title or any ingredient contains the query; an empty query matches everything. */
export function filterRecipes(query: string, categoryId: string | null, lang: Lang): Recipe[] {
  const needle = fold(query.trim())
  return recipes.filter((recipe) => {
    if (categoryId && recipe.categoryId !== categoryId) return false
    if (!needle) return true
    return (
      fold(loc(recipe.title, lang)).includes(needle) ||
      recipe.ingredients.some((item) => fold(loc(item.name, lang)).includes(needle))
    )
  })
}

/** Categories whose name starts with the query: offered as a quick filter under the search box. */
export function suggestCategories(query: string, lang: Lang): Category[] {
  const needle = fold(query.trim())
  if (needle.length < 2) return []
  return categories.filter((category) => fold(loc(category.name, lang)).startsWith(needle))
}
