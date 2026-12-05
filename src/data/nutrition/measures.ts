// Kitchen measures of the common spoon-measured products — HAND-WRITTEN, not USDA data.
//
// The USDA tables measure a US tablespoon (14.8 ml) levelled off; a Ukrainian recipe means a
// столова ложка with a small heap («з гіркою»), so «1 ст. л. борошна» is about 25 g, not 8 g
// (architecture §17.1). These are the ordinary published kitchen-measure tables ("таблиця мір
// продуктів"): grams per 1 ст. л., 1 ч. л. and one склянка (250 ml, brim-full). They are approximate;
// toGrams always marks spoons and cups "≈". Products that are not listed fall back to the density
// of the USDA table (ml × g/ml) — see docs/nutrition-source.md.

export interface KitchenMeasure {
  /** grams in 1 ст. л. */
  tbsp?: number
  /** grams in 1 ч. л. */
  tsp?: number
  /** grams in 1 склянка (250 ml) */
  cup?: number
}

const OIL: KitchenMeasure = { tbsp: 17, tsp: 5 }
const WATERY: KitchenMeasure = { tbsp: 15, tsp: 5, cup: 250 }
const GRAIN: KitchenMeasure = { tbsp: 25, tsp: 8 }

/** Keyed by product id (products.ts). */
export const KITCHEN_MEASURES: Readonly<Record<string, KitchenMeasure>> = {
  'wheat-flour': { tbsp: 25, tsp: 8, cup: 160 },
  'wholewheat-flour': { tbsp: 25, tsp: 8, cup: 160 },
  sugar: { tbsp: 25, tsp: 8, cup: 200 },
  'vanilla-sugar': { tbsp: 25, tsp: 8, cup: 200 },
  'brown-sugar': { tbsp: 25, tsp: 8 },
  'powdered-sugar': { tbsp: 25, tsp: 10 },
  salt: { tbsp: 30, tsp: 10, cup: 325 },
  cornstarch: { tbsp: 30, tsp: 10, cup: 160 },
  cocoa: { tbsp: 20, tsp: 7 },
  'sour-cream': { tbsp: 25, tsp: 10 },
  'sour-cream-light': { tbsp: 25, tsp: 10 },
  butter: { tbsp: 20, tsp: 5 },
  'salted-butter': { tbsp: 20, tsp: 5 },
  margarine: { tbsp: 20, tsp: 5 },
  'sunflower-oil': OIL,
  'olive-oil': OIL,
  'corn-oil': OIL,
  'canola-oil': OIL,
  'sesame-oil': OIL,
  'flaxseed-oil': OIL,
  honey: { tbsp: 30, tsp: 9 },
  'condensed-milk': { tbsp: 30, tsp: 12 },
  jam: { tbsp: 40, tsp: 13 },
  milk: WATERY,
  'skim-milk': WATERY,
  'milk-lowfat': WATERY,
  water: WATERY,
  'mineral-water': WATERY,
  kefir: WATERY,
  cream: { tbsp: 15, tsp: 5 },
  'tomato-paste': { tbsp: 30, tsp: 10 },
  mayonnaise: { tbsp: 25, tsp: 10 },
  ketchup: { tbsp: 25, tsp: 8 },
  farina: { ...GRAIN, cup: 200 },
  semolina: { ...GRAIN, cup: 200 },
  rice: { ...GRAIN, cup: 230 },
  'round-rice': { ...GRAIN, cup: 230 },
  'brown-rice': { ...GRAIN, cup: 230 },
  buckwheat: { ...GRAIN, cup: 210 },
  millet: { ...GRAIN, cup: 220 },
  oats: { tbsp: 12, tsp: 4, cup: 90 },
  breadcrumbs: { tbsp: 15, tsp: 5 },
  'baking-powder': { tbsp: 12, tsp: 4 },
  'baking-soda': { tbsp: 20, tsp: 7 },
  'dry-yeast': { tbsp: 9, tsp: 3 },
  vinegar: { tbsp: 15, tsp: 5 },
  'cider-vinegar': { tbsp: 15, tsp: 5 },
  'wine-vinegar': { tbsp: 15, tsp: 5 },
  balsamic: { tbsp: 15, tsp: 5 },
  'soy-sauce': { tbsp: 18, tsp: 6 },
  mustard: { tbsp: 20, tsp: 7 },
  'lemon-juice': { tbsp: 15, tsp: 5 },
}
