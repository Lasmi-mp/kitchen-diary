import { describe, expect, it } from 'vitest'
import type { Ingredient, Unit } from '../data/model'
import {
  factorFromIngredient,
  factorFromServings,
  formatAmountNumber,
  scaleIngredients,
  scaleServings,
} from './scale'

const ing = (amount: number | null, unit: Unit, name = 'x', group?: string): Ingredient =>
  group === undefined ? { name, amount, unit } : { name, amount, unit, group }

/** Shown value of a single ingredient scaled by `factor`. */
const shownOf = (amount: number, unit: Unit, factor: number) =>
  scaleIngredients([ing(amount, unit)], factor)[0]!.shown

describe('architecture example: 1 kg mince -> 800 g', () => {
  const recipe = [
    ing(1000, 'g', 'mince'),
    ing(1, 'pcs', 'egg'),
    ing(200, 'ml', 'milk'),
    ing(null, 'taste', 'salt'),
  ]
  it('computes the factor and scales everything', () => {
    const factor = factorFromIngredient(recipe, 0, 800)
    expect(factor).toBe(0.8)
    const scaled = scaleIngredients(recipe, factor!)
    expect(scaled[0]).toMatchObject({ exact: 800, shown: 800, rounded: false })
    expect(scaled[1]).toMatchObject({ exact: 0.8, shown: 1, rounded: true })
    expect(scaled[2]).toMatchObject({ exact: 160, shown: 160, rounded: false })
    expect(scaled[3]).toMatchObject({ scalable: false, shown: null, exact: null })
  })
  it('does not change the input', () => {
    const copy = structuredClone(recipe)
    scaleIngredients(recipe, 0.8)
    expect(recipe).toEqual(copy)
  })
})

describe('servings', () => {
  it('4 -> 6 servings gives factor 1.5', () => {
    expect(factorFromServings(4, 6)).toBe(1.5)
    expect(scaleServings(4, 1.5)).toBe(6)
  })
  it('rounds servings to one decimal', () => {
    expect(scaleServings(3, 1 / 3)).toBe(1)
    expect(scaleServings(5, 0.33)).toBe(1.7)
    expect(scaleServings(4, 0.01)).toBe(0.1)
  })
  it('returns null for unknown or invalid servings', () => {
    expect(scaleServings(null, 2)).toBeNull()
    expect(scaleServings(0, 2)).toBeNull()
    expect(factorFromServings(null, 6)).toBeNull()
    expect(factorFromServings(4, 0)).toBeNull()
    expect(factorFromServings(4, -1)).toBeNull()
    expect(factorFromServings(4, Number.NaN)).toBeNull()
    expect(factorFromServings(0, 4)).toBeNull()
  })
  it('invalid factor keeps servings', () => {
    expect(scaleServings(4, 0)).toBe(4)
    expect(scaleServings(4, Number.NaN)).toBe(4)
  })
})

describe('factor 1 is the identity', () => {
  it('shows everything as written, never rounded', () => {
    const recipe = [ing(0.33, 'tsp'), ing(333, 'g'), ing(7, 'pcs'), ing(2, 'pinch'), ing(null, 'taste')]
    const scaled = scaleIngredients(recipe, 1)
    scaled.forEach((s, i) => {
      expect(s.shown).toBe(recipe[i]!.amount)
      expect(s.rounded).toBe(false)
      expect(s.index).toBe(i)
    })
  })
  it('keeps name, unit and group', () => {
    const [s] = scaleIngredients([ing(1, 'g', 'flour', 'Dough')], 1)
    expect(s).toMatchObject({ name: 'flour', unit: 'g', group: 'Dough', original: 1 })
  })
  it('omits group when absent', () => {
    expect('group' in scaleIngredients([ing(1, 'g')], 1)[0]!).toBe(false)
  })
})

describe('g and ml rounding', () => {
  it('below 10: nearest 0.5, minimum 0.5', () => {
    expect(shownOf(10, 'g', 0.07)).toBe(0.5) // 0.7 -> 0.5
    expect(shownOf(10, 'g', 0.01)).toBe(0.5) // 0.1 -> minimum 0.5
    expect(shownOf(10, 'ml', 0.33)).toBe(3.5) // 3.3
    expect(shownOf(10, 'g', 0.99)).toBe(10) // 9.9
  })
  it('10..50: nearest 1', () => {
    expect(shownOf(100, 'g', 0.137)).toBe(14) // 13.7
    expect(shownOf(100, 'g', 0.1)).toBe(10)
  })
  it('50..250: nearest 5', () => {
    expect(shownOf(100, 'g', 0.5)).toBe(50)
    expect(shownOf(100, 'g', 0.73)).toBe(75)
    expect(shownOf(100, 'g', 2.4)).toBe(240)
  })
  it('250..1000: still nearest 5, so one and a half of 250 stays 375', () => {
    expect(shownOf(100, 'g', 2.53)).toBe(255)
    expect(shownOf(100, 'g', 7.34)).toBe(735)
    expect(shownOf(250, 'ml', 1.5)).toBe(375)
  })
  it('1000 and above stays in grams: 25, then 50 from 5000', () => {
    expect(shownOf(1000, 'g', 1.234)).toBe(1225)
    expect(shownOf(750, 'g', 1.5)).toBe(1125)
    expect(shownOf(1000, 'ml', 5.024)).toBe(5000)
    expect(shownOf(1000, 'ml', 5.03)).toBe(5050)
  })
  it('rounded flag is set only above 3 %', () => {
    const [a] = scaleIngredients([ing(100, 'g')], 0.73) // 73 -> 75 (2.7 %)
    expect(a).toMatchObject({ exact: 73, shown: 75, rounded: false })
    const [b] = scaleIngredients([ing(100, 'g')], 0.07) // 7 -> 7 exactly
    expect(b!.rounded).toBe(false)
    const [c] = scaleIngredients([ing(10, 'g')], 0.07) // 0.7 -> 0.5
    expect(c).toMatchObject({ exact: 0.7, shown: 0.5, rounded: true })
  })
})

describe('kg and l rounding', () => {
  it('below 1: two decimals, minimum 0.01', () => {
    expect(shownOf(1, 'kg', 0.333)).toBe(0.33)
    expect(shownOf(1, 'l', 0.0012)).toBe(0.01)
  })
  it('from 1: steps of 0.05', () => {
    expect(shownOf(1, 'kg', 1.333)).toBe(1.35)
    expect(shownOf(1, 'l', 2.5)).toBe(2.5)
    expect(shownOf(1, 'kg', 1.02)).toBe(1)
  })
  it('does not convert to grams', () => {
    const [s] = scaleIngredients([ing(1, 'kg')], 0.8)
    expect(s).toMatchObject({ unit: 'kg', shown: 0.8 })
  })
})

describe('tsp, tbsp, cup rounding', () => {
  it('nearest quarter, minimum 0.25', () => {
    expect(shownOf(1, 'tsp', 0.3)).toBe(0.25)
    expect(shownOf(1, 'tbsp', 0.01)).toBe(0.25)
    expect(shownOf(1, 'cup', 1.4)).toBe(1.5)
    expect(shownOf(1, 'tsp', 1.1)).toBe(1)
    expect(shownOf(2, 'tbsp', 2.3)).toBe(4.5)
  })
})

describe('pcs and clove rounding', () => {
  it('below 3: nearest half, minimum 0.5', () => {
    expect(shownOf(1, 'pcs', 0.8)).toBe(1)
    expect(shownOf(1, 'pcs', 0.1)).toBe(0.5)
    expect(shownOf(1, 'clove', 1.3)).toBe(1.5)
    expect(shownOf(1, 'pcs', 2.6)).toBe(2.5)
  })
  it('3 and above: nearest whole', () => {
    expect(shownOf(1, 'pcs', 3)).toBe(3)
    expect(shownOf(2, 'clove', 1.7)).toBe(3)
    expect(shownOf(1, 'pcs', 7.4)).toBe(7)
  })
  it('0.8 egg -> 1 egg is flagged as rounded', () => {
    const [s] = scaleIngredients([ing(1, 'pcs')], 0.8)
    expect(s).toMatchObject({ exact: 0.8, shown: 1, rounded: true })
  })
})

describe('pinch, handful, taste and missing amounts', () => {
  it('pinch/handful with an amount: nearest whole, minimum 1', () => {
    expect(shownOf(2, 'pinch', 0.1)).toBe(1)
    expect(shownOf(2, 'handful', 1.6)).toBe(3)
  })
  it('amountless ingredients stay as written', () => {
    const recipe = [ing(null, 'pinch'), ing(null, 'handful'), ing(null, 'taste'), ing(null, 'g')]
    for (const s of scaleIngredients(recipe, 3)) {
      expect(s).toMatchObject({ scalable: false, exact: null, shown: null, rounded: false })
    }
  })
  it('taste with a stray number is not scaled', () => {
    const [s] = scaleIngredients([ing(5, 'taste')], 2)
    expect(s).toMatchObject({ scalable: false, shown: 5, exact: null, rounded: false })
  })
  it('zero or negative stored amounts are not scalable', () => {
    for (const s of scaleIngredients([ing(0, 'g'), ing(-1, 'g')], 2)) {
      expect(s.scalable).toBe(false)
    }
  })
})

describe('factorFromIngredient', () => {
  const recipe = [ing(500, 'g'), ing(null, 'pinch'), ing(1, 'taste'), ing(2, 'pcs')]
  it('computes the proportion', () => {
    expect(factorFromIngredient(recipe, 0, 250)).toBe(0.5)
    expect(factorFromIngredient(recipe, 3, 3)).toBe(1.5)
  })
  it('null for missing or non-scalable ingredient', () => {
    expect(factorFromIngredient(recipe, 1, 2)).toBeNull()
    expect(factorFromIngredient(recipe, 2, 2)).toBeNull()
    expect(factorFromIngredient(recipe, 9, 2)).toBeNull()
    expect(factorFromIngredient(recipe, -1, 2)).toBeNull()
  })
  it('null for invalid new amount', () => {
    for (const bad of [0, -5, Number.NaN, Infinity]) {
      expect(factorFromIngredient(recipe, 0, bad)).toBeNull()
    }
  })
})

describe('invalid factors and float noise', () => {
  it('treats zero, negative and non-finite factors as 1', () => {
    for (const bad of [0, -2, Number.NaN, Infinity, -Infinity]) {
      const [s] = scaleIngredients([ing(123, 'g')], bad)
      expect(s).toMatchObject({ exact: 123, shown: 123, rounded: false })
    }
  })
  it('clamps huge factors to something finite', () => {
    const [s] = scaleIngredients([ing(1, 'g')], 1e300)
    expect(Number.isFinite(s!.shown!)).toBe(true)
    expect(s!.shown).toBe(1_000_000)
  })
  it('removes float noise', () => {
    const [s] = scaleIngredients([ing(0.1, 'kg')], 3) // 0.30000000000000004
    expect(s!.exact).toBe(0.3)
    expect(s!.shown).toBe(0.3)
    expect(factorFromServings(3, 0.1 + 0.2)).toBe(0.1)
    expect(scaleServings(0.1 + 0.2, 1)).toBe(0.3)
  })
})

describe('formatAmountNumber', () => {
  it('en uses a dot', () => {
    expect(formatAmountNumber(0.5, 'en')).toBe('0.5')
    expect(formatAmountNumber(1, 'en')).toBe('1')
    expect(formatAmountNumber(1.25, 'en')).toBe('1.25')
    expect(formatAmountNumber(1.333333, 'en')).toBe('1.33')
    expect(formatAmountNumber(1200, 'en')).toBe('1200')
  })
  it('uk uses a comma', () => {
    expect(formatAmountNumber(0.5, 'uk')).toBe('0,5')
    expect(formatAmountNumber(2, 'uk')).toBe('2')
    expect(formatAmountNumber(0.25, 'uk')).toBe('0,25')
    expect(formatAmountNumber(1200, 'uk')).toBe('1200')
  })
  it('non-finite gives an empty string', () => {
    expect(formatAmountNumber(Number.NaN, 'en')).toBe('')
  })
})
