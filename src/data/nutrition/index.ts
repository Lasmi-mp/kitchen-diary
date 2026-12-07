// Calories and the ingredient dictionary (architecture §17.1, §17.6). See docs/nutrition-source.md.
export * from './types'
export { PRODUCTS, NUTRITION_SOURCE } from './products'
export { PRODUCT_GROUPS, groupOf, type ProductGroup } from './groups'
export { capitalize, displayName, findProduct, namesOf, normalizeName, productById, productKey, suggestProducts, type Lang } from './dictionary'
export {
  ML_PER_UNIT, NEGLIGIBLE_KCAL, recipeNutrition, toGrams,
  type Grams, type Nutrients, type NutritionItem, type RecipeNutrition, type UncountedReason,
} from './calc'
