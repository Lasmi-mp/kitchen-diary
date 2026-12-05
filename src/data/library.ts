import { useSyncExternalStore } from 'react'
import { readLocal, writeLocal } from '../storage'

// The diary. For now it lives in localStorage on this device; stage 2 moves it to IndexedDB
// and must migrate whatever is stored under STORAGE_KEY.
const STORAGE_KEY = 'kd.library'

export const UNITS = [
  'g', 'kg', 'ml', 'l', 'tsp', 'tbsp', 'cup', 'pcs', 'clove', 'pinch', 'handful', 'taste',
] as const
export type Unit = (typeof UNITS)[number]

export interface Category {
  id: string
  name: string
}

export interface Ingredient {
  name: string
  /** null when the unit alone says it all ("to taste", "a handful") */
  amount: number | null
  unit: Unit
}

export interface Recipe {
  id: string
  title: string
  categoryId: string | null
  minutes: number | null
  servings: number | null
  ingredients: readonly Ingredient[]
  method: string
}

interface Library {
  recipes: readonly Recipe[]
  categories: readonly Category[]
}

function load(): Library {
  try {
    const saved = JSON.parse(readLocal(STORAGE_KEY) ?? 'null') as Partial<Library> | null
    if (saved && Array.isArray(saved.recipes) && Array.isArray(saved.categories)) {
      return { recipes: saved.recipes, categories: saved.categories }
    }
  } catch {
    // A damaged record must not break the app: start with an empty diary.
  }
  return { recipes: [], categories: [] }
}

let library: Library = load()
const listeners = new Set<() => void>()

function commit(next: Library, persist: boolean): void {
  library = next
  if (persist) writeLocal(STORAGE_KEY, JSON.stringify(next))
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Re-renders the caller whenever the diary changes. */
export function useLibrary(): Library {
  return useSyncExternalStore(subscribe, () => library)
}

/** Replaces the diary in memory without touching storage (tests, future import). */
export function setLibrary(recipes: readonly Recipe[], categories: readonly Category[]): void {
  commit({ recipes, categories }, false)
}

export const allRecipes = (): readonly Recipe[] => library.recipes
export const allCategories = (): readonly Category[] => library.categories

export function findRecipe(id: string): Recipe | undefined {
  return library.recipes.find((recipe) => recipe.id === id)
}

export function categoryName(id: string | null): string {
  return library.categories.find((item) => item.id === id)?.name ?? ''
}

const fold = (text: string) => text.trim().toLocaleLowerCase()

export function newId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

/** Adds the recipe or replaces the one with the same id. `category` is a name typed by the user:
    an existing category is reused (case does not matter), a new name creates one. */
export function saveRecipe(recipe: Omit<Recipe, 'categoryId'>, category: string): Recipe {
  let categories = library.categories
  let categoryId: string | null = null
  if (fold(category)) {
    const existing = categories.find((item) => fold(item.name) === fold(category))
    if (existing) {
      categoryId = existing.id
    } else {
      categoryId = newId()
      categories = [...categories, { id: categoryId, name: category.trim() }]
    }
  }
  const saved: Recipe = { ...recipe, categoryId }
  const exists = library.recipes.some((item) => item.id === saved.id)
  const recipes = exists
    ? library.recipes.map((item) => (item.id === saved.id ? saved : item))
    : [...library.recipes, saved]
  commit({ recipes, categories }, true)
  return saved
}

export function deleteRecipe(id: string): void {
  commit({ ...library, recipes: library.recipes.filter((recipe) => recipe.id !== id) }, true)
}

/** Title or any ingredient contains the query; an empty query matches everything. */
export function filterRecipes(query: string, categoryId: string | null): Recipe[] {
  const needle = fold(query)
  return library.recipes.filter((recipe) => {
    if (categoryId && recipe.categoryId !== categoryId) return false
    if (!needle) return true
    return fold(recipe.title).includes(needle) || recipe.ingredients.some((item) => fold(item.name).includes(needle))
  })
}

/** Categories whose name starts with the query: offered as a quick filter under the search box. */
export function suggestCategories(query: string): Category[] {
  const needle = fold(query)
  if (needle.length < 2) return []
  return library.categories.filter((category) => fold(category.name).startsWith(needle))
}
