import type { Ingredient, Unit } from '../model'
import { recipeNutrition, toGrams } from './calc'
import { productById } from './dictionary'
import type { CustomProduct, Product } from './types'

const ing = (name: string, amount: number | null, unit: Unit): Ingredient => ({ name, amount, unit })
const product = (id: string) => productById(id) as Product

describe('toGrams', () => {
  const flour = product('wheat-flour') // 0.528 g/ml (USDA: 1 cup = 125 g)
  const milk = product('milk') // 1.031 g/ml (USDA: 1 cup = 244 g)
  const egg = product('egg') // 50 g per piece (USDA: 1 large)
  const garlic = product('garlic') // 3 g per clove

  it('takes grams and kilograms as they are', () => {
    expect(toGrams(ing('борошно', 250, 'g'), flour)).toEqual({ grams: 250, approx: false })
    expect(toGrams(ing('борошно', 1.5, 'kg'), flour)).toEqual({ grams: 1500, approx: false })
  })

  it('turns volumes into grams through the density', () => {
    expect(toGrams(ing('молоко', 500, 'ml'), milk)!.grams).toBeCloseTo(515.5, 6)
    expect(toGrams(ing('молоко', 500, 'ml'), milk)!.approx).toBe(false)
    expect(toGrams(ing('молоко', 1, 'l'), milk)!.grams).toBeCloseTo(1031, 6)
  })

  it('takes spoons and the cup from the Ukrainian kitchen table, marked approximate', () => {
    // architecture §17.1: «1 ст. л. борошна ≈ 25 г» (a spoon with a small heap, not the US 7.9 g)
    expect(toGrams(ing('борошно', 1, 'tsp'), flour)).toEqual({ grams: 8, approx: true })
    expect(toGrams(ing('борошно', 1, 'tbsp'), flour)).toEqual({ grams: 25, approx: true })
    expect(toGrams(ing('борошно', 2, 'tbsp'), flour)).toEqual({ grams: 50, approx: true })
    expect(toGrams(ing('борошно', 1, 'cup'), flour)).toEqual({ grams: 160, approx: true })
    expect(toGrams(ing('цукор', 1, 'tbsp'), product('sugar'))).toEqual({ grams: 25, approx: true })
    expect(toGrams(ing('сіль', 1, 'tbsp'), product('salt'))).toEqual({ grams: 30, approx: true })
    expect(toGrams(ing('олія', 1, 'tbsp'), product('sunflower-oil'))).toEqual({ grams: 17, approx: true })
    expect(toGrams(ing('вода', 1, 'cup'), product('water'))).toEqual({ grams: 250, approx: true })
    expect(toGrams(ing('вівсянка', 1, 'cup'), product('oats'))).toEqual({ grams: 90, approx: true })
    expect(toGrams(ing('гречка', 1, 'cup'), product('buckwheat'))).toEqual({ grams: 210, approx: true })
  })

  it('falls back to 5 / 15 / 250 ml × density for products outside the kitchen table', () => {
    const pb = product('peanut-butter') // 1.091 g/ml, not in measures.ts
    expect(toGrams(ing('арахісова паста', 1, 'tsp'), pb)).toEqual({ grams: 5 * 1.091, approx: true })
    expect(toGrams(ing('арахісова паста', 2, 'tbsp'), pb)).toEqual({ grams: 30 * 1.091, approx: true })
    expect(toGrams(ing('арахісова паста', 1, 'cup'), pb)).toEqual({ grams: 250 * 1.091, approx: true })
  })

  it('keeps millilitres and litres on the density of the table', () => {
    expect(toGrams(ing('борошно', 100, 'ml'), flour)!.grams).toBeCloseTo(52.8, 6)
    expect(toGrams(ing('борошно', 100, 'ml'), flour)!.approx).toBe(false)
  })

  it('uses density for a custom product even if its id looks like a table id', () => {
    const mine: CustomProduct = { id: 'wheat-flour', name: 'Моє борошно', kcal: 300, gPerMl: 0.6 }
    expect(toGrams(ing('моє борошно', 1, 'tbsp'), mine)).toEqual({ grams: 15 * 0.6, approx: true })
  })

  it('weighs pieces and cloves', () => {
    expect(toGrams(ing('яйця', 3, 'pcs'), egg)).toEqual({ grams: 150, approx: false })
    expect(toGrams(ing('часник', 4, 'clove'), garlic)).toEqual({ grams: 12, approx: false })
  })

  it('marks a conventional density as approximate', () => {
    const greek = product('greek-yogurt')
    expect(greek.approx).toContain('density')
    expect(toGrams(ing('грецький йогурт', 100, 'ml'), greek)!.approx).toBe(true)
  })

  it('returns null when there is nothing to convert', () => {
    expect(toGrams(ing('сіль', null, 'g'), product('salt'))).toBeNull()
    expect(toGrams(ing('сіль', 1, 'pinch'), product('salt'))).toBeNull()
    expect(toGrams(ing('ягоди', 1, 'handful'), product('raspberries'))).toBeNull()
    expect(toGrams(ing('перець', null, 'taste'), product('black-pepper'))).toBeNull()
    expect(toGrams(ing('борошно', 2, 'pcs'), flour)).toBeNull() // no piece weight
    expect(toGrams(ing('борошно', 2, 'clove'), flour)).toBeNull()
    expect(toGrams(ing('огірок', 1, 'ml'), product('cucumber'))).toBeNull() // no density
    expect(toGrams(ing('борошно', 0, 'g'), flour)).toBeNull()
    expect(toGrams(ing('борошно', Number.NaN, 'g'), flour)).toBeNull()
  })

  it('works with custom products', () => {
    const mine: CustomProduct = { id: 'custom:x', name: 'Соус', kcal: 100, gPerMl: 1.1, gPerPiece: 20 }
    expect(toGrams(ing('соус', 100, 'ml'), mine)).toEqual({ grams: 110.00000000000001, approx: false })
    expect(toGrams(ing('соус', 2, 'pcs'), mine)).toEqual({ grams: 40, approx: false })
    expect(toGrams(ing('соус', 2, 'clove'), mine)).toBeNull()
  })
})

describe('recipeNutrition: pancakes, checked by hand', () => {
  // Table values per 100 g (USDA SR Legacy), copied here for the hand calculation:
  //   flour 364 kcal, P 10.33, F 0.98, C 76.31           250 g
  //   milk 61 kcal, P 3.15, F 3.25, C 4.8; 1.031 g/ml    500 ml  = 515.5 g
  //   egg 143 kcal, P 12.56, F 9.51, C 0.72; 50 g/pc      2 pcs  = 100 g
  //   sugar 387 kcal, C 99.98                             2 tbsp = 2 × 25 g = 50 g (kitchen table)
  //   salt — a pinch: not counted, a seasoning → not "partial"
  //   sunflower oil 884 kcal, F 100                       2 tbsp = 2 × 17 g = 34 g (kitchen table)
  // kcal    = 910 + 314.455 + 143 + 193.5 + 300.56    = 1861.515
  // protein = 25.825 + 16.23825 + 12.56               =   54.62325
  // fat     = 2.45 + 16.75375 + 9.51 + 34             =   62.71375
  // carbs   = 190.775 + 24.744 + 0.72 + 49.99         =  266.229
  const pancakes: Ingredient[] = [
    ing('Борошно', 250, 'g'),
    ing('молоко', 500, 'ml'),
    ing('яйця', 2, 'pcs'),
    ing('цукор', 2, 'tbsp'),
    ing('сіль', 1, 'pinch'),
    ing('олія', 2, 'tbsp'),
  ]
  const r = recipeNutrition(pancakes, 4)

  it('totals the dish', () => {
    expect(r.total.kcal).toBeCloseTo(1861.515, 3)
    expect(r.total.protein).toBeCloseTo(54.62325, 3)
    expect(r.total.fat).toBeCloseTo(62.71375, 3)
    expect(r.total.carbs).toBeCloseTo(266.229, 3)
  })

  it('divides by servings', () => {
    expect(r.perServing!.kcal).toBeCloseTo(1861.515 / 4, 3)
    expect(r.perServing!.fat).toBeCloseTo(62.71375 / 4, 3)
  })

  it('reports every ingredient', () => {
    expect(r.items.map((i) => i.productId)).toEqual(['wheat-flour', 'milk', 'egg', 'sugar', 'salt', 'sunflower-oil'])
    expect(r.items[0]).toEqual({ index: 0, productId: 'wheat-flour', grams: 250, kcal: 910, approx: false })
    expect(r.items[3].approx).toBe(true) // spoons
    expect(r.items[4]).toMatchObject({ productId: 'salt', grams: null, kcal: null, reason: 'no-amount' })
    expect(r.counted).toBe(5)
    expect(r.uncountedMeaningful).toBe(0)
    expect(r.partial).toBe(false)
  })

  it('has no per-serving value without servings', () => {
    expect(recipeNutrition(pancakes, null).perServing).toBeNull()
    expect(recipeNutrition(pancakes, 0).perServing).toBeNull()
  })
})

describe('recipeNutrition: the "partial" rule', () => {
  const base = [ing('борошно', 100, 'g')]

  it('ignores seasonings, and near-zero products without an amount', () => {
    const r = recipeNutrition(
      [
        ...base,
        ing('сіль', null, 'taste'),
        ing('чорний перець', null, 'taste'),
        ing('лавровий лист', 2, 'pcs'), // a seasoning without a piece weight
        ing('кріп', 1, 'handful'),
        ing('вода', null, 'taste'),
        ing('огірок', null, 'taste'), // 15 kcal / 100 g, no amount
        ing('лимонний сік', null, 'taste'),
      ],
      2,
    )
    expect(r.partial).toBe(false)
    expect(r.uncountedMeaningful).toBe(0)
    expect(r.counted).toBe(1)
    expect(r.items.find((i) => i.productId === 'bay-leaf')?.reason).toBe('no-conversion')
  })

  it('counts an amount that cannot be weighed as missing, however few kcal the product has', () => {
    // cucumber: 15 kcal / 100 g but no piece weight — 5 of them are not "nothing"
    for (const [name, amount, unit] of [
      ['огірок', 5, 'pcs'], ['огірок', 2, 'cup'], ['огірок', 1, 'tbsp'], ['огірок', 100, 'ml'], ['макарони', 2, 'cup'],
    ] as const) {
      const r = recipeNutrition([ing(name, amount, unit)], 2)
      expect(r.partial, `${name} ${amount} ${unit}`).toBe(true)
      expect(r.items[0].reason).toBe('no-conversion')
    }
    // but the same cucumber "to taste", or a seasoning that cannot be weighed, is fine
    expect(recipeNutrition([ing('огірок', null, 'taste')], 2).partial).toBe(false)
    expect(recipeNutrition([ing('лавровий лист', 3, 'pcs')], 2).partial).toBe(false)
  })

  it('counts an unknown product as missing', () => {
    const r = recipeNutrition([...base, ing('аджика', 2, 'tbsp')], 2)
    expect(r.partial).toBe(true)
    expect(r.uncountedMeaningful).toBe(1)
    expect(r.items[1]).toMatchObject({ productId: null, reason: 'unknown-product' })
  })

  it('counts a caloric product without an amount or conversion as missing', () => {
    const noAmount = recipeNutrition([...base, ing('олія', null, 'taste')], 2)
    expect(noAmount.partial).toBe(true)
    expect(noAmount.items[1].reason).toBe('no-amount')
    const noConversion = recipeNutrition([...base, ing('борошно', 2, 'pcs')], 2)
    expect(noConversion.partial).toBe(true)
    expect(noConversion.items[1].reason).toBe('no-conversion')
    const pinchOfSugar = recipeNutrition([...base, ing('цукор', 1, 'pinch')], 2)
    expect(pinchOfSugar.partial).toBe(true)
  })

  it('skips blank rows and keeps indexes', () => {
    const r = recipeNutrition([ing('', 1, 'g'), ing('  ', null, 'taste'), ing('цукор', 10, 'g')], 1)
    expect(r.items).toHaveLength(1)
    expect(r.items[0].index).toBe(2)
    expect(r.total.kcal).toBeCloseTo(38.7, 6)
    expect(r.partial).toBe(false)
  })

  it('uses custom products (missing macros count as 0)', () => {
    const mine: CustomProduct[] = [{ id: 'custom:adjika', name: 'Аджика', kcal: 59, gPerMl: 1.1 }]
    const r = recipeNutrition([...base, ing('аджика', 2, 'tbsp')], 1, mine)
    expect(r.partial).toBe(false)
    expect(r.total.kcal).toBeCloseTo(364 + 59 * 0.33, 6)
    expect(r.total.protein).toBeCloseTo(10.33, 6)
  })

  it('handles an empty recipe', () => {
    const r = recipeNutrition([], 2)
    expect(r).toMatchObject({ items: [], counted: 0, uncountedMeaningful: 0, partial: false })
    expect(r.total.kcal).toBe(0)
  })
})
