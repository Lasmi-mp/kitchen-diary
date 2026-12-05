// Recalculating a recipe for another amount of one ingredient or another number of servings
// (architecture 17.2). Pure functions: the saved recipe is never changed, new values are returned.
import type { Ingredient, Unit } from '../data/model'

export interface ScaledIngredient {
  /** index in the original list */
  index: number
  name: string
  unit: Unit
  group?: string
  /** amount as written in the recipe */
  original: number | null
  /** exact scaled amount (null when original is null or the unit is not scalable) */
  exact: number | null
  /** friendly value to show */
  shown: number | null
  /** true when `shown` differs noticeably from `exact` (e.g. 0.8 egg -> 1 egg) */
  rounded: boolean
  /** false for "to taste" and for missing amounts: shown as in the recipe */
  scalable: boolean
}

/** Relative difference above which a friendly value counts as "rounded" (3 %). */
const ROUNDED_THRESHOLD = 0.03
/** Factors above this are clamped, so absurd input cannot produce absurd numbers. */
const MAX_FACTOR = 1_000_000

function isPositiveFinite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

/** Removes float noise: 0.1 + 0.2 -> 0.3, 0.7999999999999999 -> 0.8. */
function clean(value: number): number {
  return Number(value.toPrecision(10))
}

/** Rounds to the nearest multiple of `step` (halves go up), never below `min`. */
function roundToStep(value: number, step: number, min: number): number {
  const rounded = Math.floor(value / step + 0.5 + 1e-9) * step
  return clean(Math.max(rounded, min))
}

/** Invalid, zero, negative or non-finite factors are treated as 1; huge ones are clamped. */
function sanitizeFactor(factor: number): number {
  if (!isPositiveFinite(factor)) return 1
  return Math.min(factor, MAX_FACTOR)
}

/**
 * Friendly value for an exact scaled amount. Units are never converted (g stays g).
 *
 * | unit          | band                | step                       | minimum |
 * |---------------|---------------------|----------------------------|---------|
 * | g, ml         | < 10                | 0.5                        | 0.5     |
 * |               | 10 .. < 50          | 1                          |         |
 * |               | 50 .. < 1000        | 5                          |         |
 * |               | 1000 .. < 5000      | 25                         |         |
 * |               | >= 5000             | 50                         |         |
 * | kg, l         | < 1                 | 0.01                       | 0.01    |
 * |               | >= 1                | 0.05                       | 0.05    |
 * | tsp,tbsp,cup  | any                 | 0.25                       | 0.25    |
 * | pcs, clove    | < 3                 | 0.5                        | 0.5     |
 * |               | >= 3                | 1                          | 1       |
 * | pinch,handful | any (with amount)   | 1                          | 1       |
 */
function friendly(value: number, unit: Unit): number {
  switch (unit) {
    case 'g':
    case 'ml':
      if (value < 10) return roundToStep(value, 0.5, 0.5)
      if (value < 50) return roundToStep(value, 1, 1)
      if (value < 1000) return roundToStep(value, 5, 5)
      if (value < 5000) return roundToStep(value, 25, 25)
      return roundToStep(value, 50, 50)
    case 'kg':
    case 'l':
      if (value < 1) return roundToStep(value, 0.01, 0.01)
      return roundToStep(value, 0.05, 0.05)
    case 'tsp':
    case 'tbsp':
    case 'cup':
      return roundToStep(value, 0.25, 0.25)
    case 'pcs':
    case 'clove':
      if (value < 3) return roundToStep(value, 0.5, 0.5)
      return roundToStep(value, 1, 1)
    case 'pinch':
    case 'handful':
      return roundToStep(value, 1, 1)
    default:
      return clean(value)
  }
}

/** An ingredient takes part in scaling when it has a positive amount and a unit that counts. */
function isScalable(ingredient: Ingredient): boolean {
  return ingredient.unit !== 'taste' && isPositiveFinite(ingredient.amount)
}

export function scaleIngredients(
  ingredients: readonly Ingredient[],
  factor: number,
): ScaledIngredient[] {
  const f = sanitizeFactor(factor)
  return ingredients.map((ingredient, index) => {
    const base = {
      index,
      name: ingredient.name,
      unit: ingredient.unit,
      ...(ingredient.group !== undefined ? { group: ingredient.group } : {}),
      original: ingredient.amount,
    }
    if (!isScalable(ingredient)) {
      return { ...base, exact: null, shown: ingredient.amount, rounded: false, scalable: false }
    }
    const original = ingredient.amount as number
    if (f === 1) {
      return { ...base, exact: original, shown: original, rounded: false, scalable: true }
    }
    const exact = clean(original * f)
    const shown = friendly(exact, ingredient.unit)
    const rounded = Math.abs(shown - exact) / exact > ROUNDED_THRESHOLD
    return { ...base, exact, shown, rounded, scalable: true }
  })
}

/**
 * Factor that makes ingredient `index` come out as `newAmount`.
 * Null when the ingredient does not exist, has no amount, is not scalable,
 * or `newAmount` is not a positive finite number.
 */
export function factorFromIngredient(
  ingredients: readonly Ingredient[],
  index: number,
  newAmount: number,
): number | null {
  const ingredient = ingredients[index]
  if (!ingredient || !isScalable(ingredient) || !isPositiveFinite(newAmount)) return null
  return clean(newAmount / (ingredient.amount as number))
}

/** Factor for a new number of servings; null when either number is missing or not positive. */
export function factorFromServings(
  originalServings: number | null,
  newServings: number,
): number | null {
  if (!isPositiveFinite(originalServings) || !isPositiveFinite(newServings)) return null
  return clean(newServings / originalServings)
}

/** Servings for a factor, one decimal at most (never below 0.1). Null when servings are unknown. */
export function scaleServings(originalServings: number | null, factor: number): number | null {
  if (!isPositiveFinite(originalServings)) return null
  const value = originalServings * sanitizeFactor(factor)
  return clean(Math.max(Math.round(value * 10 + 1e-9) / 10, 0.1))
}

/** "0.5" / "0,5": up to 2 decimals, no trailing zeros, no thousands separators. */
export function formatAmountNumber(value: number, locale: string): string {
  if (!Number.isFinite(value)) return ''
  return new Intl.NumberFormat(locale, {
    maximumFractionDigits: 2,
    useGrouping: false,
  }).format(value)
}
