// Types of the ingredient dictionary and nutrition table (architecture §17.1, §17.6).

/** Which conversion of a product row is a generic kitchen convention rather than a USDA portion. */
export type ProductApprox = 'density' | 'piece' | 'clove'

/** One product of the bundled dictionary. Nutrition is per 100 g of the edible part. */
export interface Product {
  /** Stable slug; ingredient keys, the fridge list and filters store it. */
  id: string
  /** USDA FoodData Central id the numbers come from (traceability). */
  fdcId: number
  en: string
  uk: string
  aliasesEn: readonly string[]
  aliasesUk: readonly string[]
  kcal: number
  protein: number
  fat: number
  carbs: number
  /** Density, g per ml: for ml, l, tsp, tbsp, cup. */
  gPerMl?: number
  /** Weight of one piece ("шт."), g. */
  gPerPiece?: number
  /** Weight of one clove ("зубчик"), g. */
  gPerClove?: number
  /** Conversions that are a convention, not measured data ("≈" in the UI). */
  approx?: readonly ProductApprox[]
  /** "Always at home" candidate for the fridge feature: salt, water, oil, sugar, pepper, flour. */
  staple?: boolean
  /** Salt, spices, herbs, vinegar…: "to taste" without an amount is not a calorie that matters. */
  seasoning?: boolean
}

/** A product the user added themselves (stored elsewhere). Nutrition per 100 g. */
export interface CustomProduct {
  id: string
  name: string
  kcal: number
  protein?: number
  fat?: number
  carbs?: number
  gPerMl?: number
  gPerPiece?: number
}

export type AnyProduct = Product | CustomProduct

export function isCustomProduct(p: AnyProduct): p is CustomProduct {
  return !('fdcId' in p)
}
