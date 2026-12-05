import { describe, expect, it } from 'vitest'
import type { Recipe, Unit } from '../data/model'
import { defaultAlwaysHave, emptyFridgeState, rankByFridge } from './fridge'

let clock = 0

function recipe(id: string, title: string, ing: string[], over: Partial<Recipe> = {}): Recipe {
  clock += 1
  return {
    id,
    schemaVersion: 2,
    title,
    categoryIds: [],
    tags: [],
    ingredients: ing.map((name) => ({ name, amount: 1, unit: 'pcs' as Unit })),
    ingredientKeys: [],
    content: { type: 'doc' },
    plainText: '',
    servings: null,
    minutes: null,
    difficulty: null,
    taste: null,
    favorite: false,
    coverImageId: null,
    coverThumb: null,
    imageIds: [],
    appearance: null,
    source: { kind: 'own' },
    created: clock,
    updated: clock,
    deleted: false,
    purged: false,
    dirty: false,
    ...over,
  }
}

const SALAD = recipe('salad', 'Салат з огірків', ['Огірки свіжі', 'сметана', 'кріп', 'сіль'])
const PASTA = recipe('pasta', 'Макарони з куркою', ['макарони', 'курка', 'олія', 'Сіль', 'вода'])
const OMELETTE = recipe('omelette', 'Omelette', ['eggs', 'milk', 'salt', ''])
const PILAF = recipe('pilaf', 'Плов', ['рис', 'курка', 'морква', 'цибуля', 'олія', 'сіль'])
const CUCUMBERS = recipe('cucumbers', 'Огірки з сіллю', ['огірок', 'сіль', 'огірки'])
const ALL = [SALAD, PASTA, OMELETTE, PILAF, CUCUMBERS]

describe('defaultAlwaysHave', () => {
  it('comes from the dictionary staples', () => {
    expect(defaultAlwaysHave().sort()).toEqual(['black-pepper', 'salt', 'sugar', 'sunflower-oil', 'water', 'wheat-flour'])
    expect(emptyFridgeState(5)).toEqual({ have: [], alwaysHave: defaultAlwaysHave(), updated: 5 })
  })
})

describe('rankByFridge', () => {
  const staples = defaultAlwaysHave()

  it('nothing in the fridge, nothing to cook', () => {
    expect(rankByFridge(ALL, [], staples)).toEqual([])
  })

  it('lists what is missing as written, with staples present and never missing', () => {
    const result = rankByFridge(ALL, ['cucumber'], staples)
    const salad = result.find((m) => m.id === 'salad')
    expect(salad).toEqual({ id: 'salad', haveCount: 2, total: 4, missing: ['сметана', 'кріп'], ready: false })
    // "бракує: сметана, кріп"
    expect(salad!.missing.join(', ')).toBe('сметана, кріп')
  })

  it('staples alone do not bring a recipe in', () => {
    expect(rankByFridge(ALL, ['cucumber'], staples).map((m) => m.id)).toEqual(['cucumbers', 'salad'])
  })

  it('orders: ready first, then fewer missing, then more matches, then title', () => {
    const result = rankByFridge(ALL, ['курка', 'макарони', 'рис', 'cucumber'], staples, { locale: 'uk' })
    expect(result.map((m) => [m.id, m.ready, m.missing.length, m.haveCount])).toEqual([
      ['pasta', true, 0, 5],
      ['cucumbers', true, 0, 2],
      ['pilaf', false, 2, 4],
      ['salad', false, 2, 2],
    ])
  })

  it('counts an ingredient written twice (огірок / огірки) once', () => {
    const [m] = rankByFridge([CUCUMBERS], ['огірок'], staples)
    expect(m).toEqual({ id: 'cucumbers', haveCount: 2, total: 2, missing: [], ready: true })
  })

  it('accepts names as well as keys, and an edited always-have list', () => {
    const [m] = rankByFridge([PASTA], ['Макарони'], ['сіль'])
    expect(m.missing).toEqual(['курка', 'олія', 'вода'])
    expect(m.ready).toBe(false)
  })

  it('ignores empty ingredient names and recipes in the trash', () => {
    const [m] = rankByFridge(ALL, ['eggs', 'milk'], staples)
    expect(m).toEqual({ id: 'omelette', haveCount: 3, total: 3, missing: [], ready: true })
    expect(rankByFridge([{ ...OMELETTE, deleted: true }], ['eggs'], staples)).toEqual([])
  })

  it('matches unknown products by prefix', () => {
    const r = recipe('k', 'Кисіль', ['кизилу', 'цукор'])
    expect(rankByFridge([r], ['кизил'], staples)).toEqual([{ id: 'k', haveCount: 2, total: 2, missing: [], ready: true }])
  })
})
