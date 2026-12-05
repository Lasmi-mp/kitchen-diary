// Calories of an ingredient, a dish and one serving (architecture §17.1). Pure functions.
// Where an amount cannot be turned into grams we say so ("partly calculated"), never guess.

import { AMOUNTLESS_UNITS, type Ingredient } from '../model'
import { findProduct } from './dictionary'
import { KITCHEN_MEASURES } from './measures'
import { isCustomProduct, type AnyProduct, type CustomProduct } from './types'

/**
 * Kitchen measures in ml (used with the density when a product has no entry in measures.ts, and for
 * ml / l). Metric spoons are 5 / 15 ml. "Cup" is the Ukrainian «склянка»: 250 ml, brim-full (a faceted
 * glass to the line is 200 ml), so cup results are always approximate.
 */
export const ML_PER_UNIT = { ml: 1, l: 1000, tsp: 5, tbsp: 15, cup: 250 } as const

/**
 * Spoons and cups are marked approximate: a spoon of flour may be level or heaped, a cup may be
 * 200 or 250 ml. Millilitres and litres are exact as far as the product's density is.
 */
const SPOON_OR_CUP = new Set(['tsp', 'tbsp', 'cup'])

export interface Grams {
  grams: number
  /** A convention was involved ("≈" in the UI). */
  approx: boolean
}

function hasApprox(p: AnyProduct, what: 'density' | 'piece' | 'clove'): boolean {
  return !isCustomProduct(p) && (p.approx?.includes(what) ?? false)
}

/**
 * The weight of an ingredient in grams, or null when it cannot be known: no amount, an amountless
 * unit (pinch, handful, to taste) or no conversion for this product (no density, no piece weight).
 */
export function toGrams(ingredient: Ingredient, product: AnyProduct): Grams | null {
  const { amount, unit } = ingredient
  if (amount === null || !Number.isFinite(amount) || amount <= 0) return null
  if (unit === 'tsp' || unit === 'tbsp' || unit === 'cup') {
    // Ukrainian kitchen table first (a spoon with a small heap: 1 ст. л. борошна ≈ 25 g), then density
    const table = isCustomProduct(product) ? undefined : KITCHEN_MEASURES[product.id]?.[unit]
    if (table) return { grams: amount * table, approx: true }
  }
  switch (unit) {
    case 'g':
      return { grams: amount, approx: false }
    case 'kg':
      return { grams: amount * 1000, approx: false }
    case 'ml':
    case 'l':
    case 'tsp':
    case 'tbsp':
    case 'cup': {
      if (!product.gPerMl) return null
      const approx = SPOON_OR_CUP.has(unit) || hasApprox(product, 'density')
      return { grams: amount * ML_PER_UNIT[unit] * product.gPerMl, approx }
    }
    case 'pcs':
      if (!product.gPerPiece) return null
      return { grams: amount * product.gPerPiece, approx: hasApprox(product, 'piece') }
    case 'clove': {
      const g = isCustomProduct(product) ? undefined : product.gPerClove
      if (!g) return null
      return { grams: amount * g, approx: hasApprox(product, 'clove') }
    }
    default: // pinch, handful, taste
      return null
  }
}

export interface Nutrients {
  kcal: number
  protein: number
  fat: number
  carbs: number
}

export type UncountedReason = 'unknown-product' | 'no-amount' | 'no-conversion'

export interface NutritionItem {
  /** Position in the recipe's ingredient list. */
  index: number
  productId: string | null
  grams: number | null
  kcal: number | null
  approx: boolean
  /** Why the item is not counted (absent when it is). */
  reason?: UncountedReason
}

export interface RecipeNutrition {
  /** One item per ingredient with a name (blank rows of the editor are skipped). */
  items: NutritionItem[]
  total: Nutrients
  /** null when the number of servings is unknown. */
  perServing: Nutrients | null
  /** Ingredients that were counted. */
  counted: number
  /** Uncounted ingredients whose calories matter (see `matters`). */
  uncountedMeaningful: number
  /** true: show "partly calculated". */
  partial: boolean
}

/** Below this a product is "not calories that matter" when it comes without an amount. */
export const NEGLIGIBLE_KCAL = 30

/**
 * THE "PARTIAL" RULE. An uncounted ingredient makes the result partial unless its calories do
 * not matter:
 * - an unknown product always matters (we cannot tell what it is);
 * - a known product WITHOUT AN AMOUNT (to taste, a pinch, a handful) does not matter when it has
 *   fewer than 30 kcal per 100 g (water, cucumber, lemon juice, vinegar…) or is a seasoning
 *   (salt, pepper, spices, herbs, baking soda: «сіль за смаком»);
 * - a real amount that cannot be weighed (no piece weight / density) matters whatever the product
 *   (see mattersWithoutConversion), except for seasonings: «5 шт. огірків» → partial;
 * - any other known product without an amount does matter: «олія для смаження», «щіпка цукру».
 */
function matters(product: AnyProduct | null): boolean {
  if (!product) return true
  if (product.kcal < NEGLIGIBLE_KCAL) return false
  return !(!isCustomProduct(product) && product.seasoning)
}

/**
 * A real amount we cannot weigh (no piece weight, no density: «5 шт. огірків», «2 склянки макаронів»)
 * always makes the result partial, whatever the product's calories per 100 g — the amount may be
 * large. Only seasonings are exempt («лавровий лист 2 шт.»).
 */
function mattersWithoutConversion(product: AnyProduct): boolean {
  return isCustomProduct(product) || !product.seasoning
}

const ZERO: Nutrients = { kcal: 0, protein: 0, fat: 0, carbs: 0 }

/**
 * Calories and macronutrients of a recipe: per ingredient, the whole dish and one serving.
 * Numbers are not rounded (the UI rounds). Missing macronutrients of a custom product count as 0.
 */
export function recipeNutrition(
  ingredients: readonly Ingredient[],
  servings: number | null,
  extra?: readonly CustomProduct[],
): RecipeNutrition {
  const items: NutritionItem[] = []
  const total = { ...ZERO }
  let counted = 0
  let uncountedMeaningful = 0

  ingredients.forEach((ingredient, index) => {
    if (!ingredient.name.trim()) return
    const product = findProduct(ingredient.name, extra)
    if (!product) {
      items.push({ index, productId: null, grams: null, kcal: null, approx: false, reason: 'unknown-product' })
      uncountedMeaningful++
      return
    }
    const g = toGrams(ingredient, product)
    if (!g) {
      const noAmount =
        ingredient.amount === null || !(ingredient.amount > 0) || AMOUNTLESS_UNITS.includes(ingredient.unit)
      items.push({
        index, productId: product.id, grams: null, kcal: null, approx: false,
        reason: noAmount ? 'no-amount' : 'no-conversion',
      })
      if (noAmount ? matters(product) : mattersWithoutConversion(product)) uncountedMeaningful++
      return
    }
    const f = g.grams / 100
    const kcal = product.kcal * f
    total.kcal += kcal
    total.protein += (product.protein ?? 0) * f
    total.fat += (product.fat ?? 0) * f
    total.carbs += (product.carbs ?? 0) * f
    counted++
    items.push({ index, productId: product.id, grams: g.grams, kcal, approx: g.approx })
  })

  const perServing =
    servings !== null && Number.isFinite(servings) && servings > 0
      ? {
          kcal: total.kcal / servings,
          protein: total.protein / servings,
          fat: total.fat / servings,
          carbs: total.carbs / servings,
        }
      : null

  return { items, total, perServing, counted, uncountedMeaningful, partial: uncountedMeaningful > 0 }
}
