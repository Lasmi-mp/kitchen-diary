import { NUTRITION_SOURCE, PRODUCTS } from './products'
import { namesOf, normalizeName, stemKey } from './dictionary'
import { KITCHEN_MEASURES } from './measures'

const CYRILLIC = /[а-яіїєґ]/

describe('bundled nutrition table: integrity', () => {
  it('has a sensible size and names its source', () => {
    expect(PRODUCTS.length).toBeGreaterThanOrEqual(250)
    expect(NUTRITION_SOURCE.licence).toMatch(/CC0/)
  })

  it('has unique, slug-like ids and a USDA id on every row', () => {
    const ids = PRODUCTS.map((p) => p.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const p of PRODUCTS) {
      expect(p.id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/)
      expect(Number.isInteger(p.fdcId) && p.fdcId > 100000).toBe(true)
    }
  })

  it('gives every product both languages, Ukrainian in Cyrillic', () => {
    for (const p of PRODUCTS) {
      expect(p.en.trim(), p.id).not.toBe('')
      expect(p.uk.trim(), p.id).not.toBe('')
      expect(CYRILLIC.test(p.uk), p.id).toBe(true)
      expect(CYRILLIC.test(p.en), p.id).toBe(false)
      for (const a of p.aliasesUk) expect(a.trim(), p.id).not.toBe('')
      for (const a of p.aliasesEn) expect(a.trim(), p.id).not.toBe('')
    }
  })

  it('never gives one normalised name or alias to two products', () => {
    const owner = new Map<string, string>()
    const clashes: string[] = []
    for (const p of PRODUCTS) {
      for (const n of new Set(namesOf(p).map(normalizeName))) {
        const prev = owner.get(n)
        if (prev && prev !== p.id) clashes.push(`${n}: ${prev} / ${p.id}`)
        owner.set(n, p.id)
      }
    }
    expect(clashes).toEqual([])
  })

  it('never gives one stem key to two products (the stem lookup would find nothing)', () => {
    const owner = new Map<string, { id: string; name: string }>()
    const clashes: string[] = []
    for (const p of PRODUCTS) {
      for (const n of new Set(namesOf(p).map(normalizeName))) {
        const k = stemKey(n)
        const prev = owner.get(k)
        if (prev && prev.id !== p.id) clashes.push(`"${n}" (${p.id}) / "${prev.name}" (${prev.id}) → "${k}"`)
        else owner.set(k, { id: p.id, name: n })
      }
    }
    expect(clashes).toEqual([])
  })

  it('keeps tools/nutrition/stem.mjs in step with the dictionary', async () => {
    const path = '../../../tools/nutrition/stem.mjs'
    const tool: { normalizeName(s: string): string; stemKey(s: string): string } = await import(/* @vite-ignore */ path)
    const samples = ['Цукор-пісок', 'огірки', 'курячого філе', "М’ясо  по-французьки", 'tomatoes', 'chicken breasts', 'перець чорний мелений', 'лимонного соку']
    for (const s of [...samples, ...PRODUCTS.flatMap(namesOf)]) {
      expect(tool.normalizeName(s)).toBe(normalizeName(s))
      expect(tool.stemKey(normalizeName(s))).toBe(stemKey(normalizeName(s)))
    }
  })

  it('ships apostrophes in one form only', () => {
    for (const p of PRODUCTS) for (const n of namesOf(p)) expect(n, p.id).not.toMatch(/[ʼ’‘`´′]/)
  })

  it('keeps nutrition values in range', () => {
    for (const p of PRODUCTS) {
      expect(p.kcal, p.id).toBeGreaterThanOrEqual(0)
      // Pure fat is ≈ 9 kcal/g; USDA gives lard, beef tallow and fish oils 902 (factor 9.02). Nothing else may exceed 900.
      expect(p.kcal, p.id).toBeLessThanOrEqual(['lard', 'beef-tallow', 'cod-liver-oil'].includes(p.id) ? 902 : 900)
      for (const v of [p.protein, p.fat, p.carbs]) {
        expect(v, p.id).toBeGreaterThanOrEqual(0)
        expect(v, p.id).toBeLessThanOrEqual(100)
      }
      expect(p.protein + p.fat + p.carbs, p.id).toBeLessThanOrEqual(100.5)
    }
  })

  // Energy in USDA tables uses food-specific Atwater factors; the general 4/4/9 estimate is off where
  // the carbohydrate "by difference" is mostly fibre (dried spices and herbs, bran, cocoa, citrus,
  // yeast), and where energy comes from something that is neither protein, fat nor carbohydrate:
  // alcohol (wine, beer, cider, liqueurs, spirits, vanilla extract) and acetic acid (vinegars);
  // and where USDA's specific factors are far below 4 (soybean and lentil sprouts, spirulina).
  const ATWATER_EXCEPTIONS = new Set([
    'lemon', 'lime', 'lemon-zest', 'oat-bran', 'wheat-bran', 'cocoa', 'dry-yeast', 'baking-powder',
    'vanilla-extract', 'red-wine', 'white-wine', 'beer', 'vodka', 'rum', 'whiskey', 'cognac', 'gin', 'balsamic',
    'vinegar', 'cider-vinegar', 'wine-vinegar',
    'dessert-wine', 'sparkling-wine', 'rose-wine', 'light-beer', 'cider', 'coffee-liqueur', 'cream-liqueur',
    'strong-beer', 'sake', 'dry-sherry', 'merlot', 'cabernet', 'pinot-noir', 'shiraz', 'chardonnay', 'riesling',
    'sauvignon-blanc', 'pinot-grigio', 'pina-colada', 'daiquiri', 'creme-de-menthe',
    'soybean-sprouts', 'lentil-sprouts', 'spirulina',
    // carob powder: ≈ 40 g of fibre per 100 g; stevia extract: 0 kcal, its "carbohydrate" is the carrier
    'carob-powder', 'stevia',
  ])

  it('roughly agrees with 4·protein + 4·carbs + 9·fat, or is an explained exception', () => {
    const off: string[] = []
    for (const p of PRODUCTS) {
      if (ATWATER_EXCEPTIONS.has(p.id)) continue
      // dried spices and herbs: mostly fibre
      if (p.seasoning && p.kcal > 90) continue
      if (p.id === 'thyme') continue // fresh thyme: 14 g of fibre per 100 g
      const estimate = 4 * p.protein + 4 * p.carbs + 9 * p.fat
      if (Math.abs(estimate - p.kcal) > Math.max(15, 0.2 * p.kcal)) off.push(`${p.id}: ${p.kcal} vs ${estimate.toFixed(0)}`)
    }
    expect(off).toEqual([])
  })

  it('has plausible conversions', () => {
    for (const p of PRODUCTS) {
      if (p.gPerMl !== undefined) {
        expect(p.gPerMl, p.id).toBeGreaterThan(0.05)
        expect(p.gPerMl, p.id).toBeLessThan(1.6)
      }
      if (p.gPerPiece !== undefined) {
        expect(p.gPerPiece, p.id).toBeGreaterThan(0)
        expect(p.gPerPiece, p.id).toBeLessThan(2000)
      }
      for (const a of p.approx ?? []) {
        const field = { density: p.gPerMl, piece: p.gPerPiece, clove: p.gPerClove }[a]
        expect(field, `${p.id} marks ${a} approximate but has no such conversion`).toBeDefined()
      }
    }
  })

  it('has no piece weight for poultry cuts (USDA gives bone-in weights, kcal are per edible 100 g)', () => {
    const cuts = ['chicken-breast', 'chicken-thigh', 'chicken-thigh-fillet', 'chicken-drumstick', 'chicken-wings']
    for (const p of PRODUCTS.filter((x) => cuts.includes(x.id))) expect(p.gPerPiece, p.id).toBeUndefined()
  })

  it('has hand-written kitchen measures only for products of the table, with sane values', () => {
    const ids = new Set(PRODUCTS.map((p) => p.id))
    for (const [id, m] of Object.entries(KITCHEN_MEASURES)) {
      expect(ids.has(id), id).toBe(true)
      expect(m.tbsp ?? m.tsp ?? m.cup, id).toBeDefined()
      if (m.tbsp && m.tsp) expect(m.tbsp / m.tsp, id).toBeGreaterThan(1.5)
      if (m.tbsp) expect(m.tbsp, id).toBeLessThanOrEqual(40)
      if (m.cup) expect(m.cup, id).toBeLessThanOrEqual(350)
    }
    expect(KITCHEN_MEASURES['wheat-flour']).toEqual({ tbsp: 25, tsp: 8, cup: 160 }) // architecture §17.1
  })

  it('names its source in both languages', () => {
    expect(NUTRITION_SOURCE.creditEn).toMatch(/USDA|Department of Agriculture/)
    expect(NUTRITION_SOURCE.creditUk).toMatch(/США/)
    expect(NUTRITION_SOURCE.url).toMatch(/^https:\/\/fdc\.nal\.usda\.gov/)
  })

  it('has water at 1 g/ml and the staples the fridge feature expects', () => {
    const byId = new Map(PRODUCTS.map((p) => [p.id, p]))
    expect(byId.get('water')?.gPerMl).toBe(1)
    const staples = PRODUCTS.filter((p) => p.staple).map((p) => p.id).sort()
    expect(staples).toEqual(['black-pepper', 'salt', 'sugar', 'sunflower-oil', 'water', 'wheat-flour'])
  })
})
