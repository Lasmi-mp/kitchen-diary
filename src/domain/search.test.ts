import { describe, expect, it } from 'vitest'
import type { Ingredient, Recipe, Unit } from '../data/model'
import { emptyListState, type ListState } from './list-state'
import {
  allTags,
  applyFilters,
  createKeyCache,
  createRecipeIndex,
  fuzziness,
  sortRecipes,
  suggestIngredients,
  tokenize,
} from './search'

// ── Builders ────────────────────────────────────────────────────────────────────────────────

let clock = 1_000

function recipe(id: string, title: string, over: Partial<Omit<Recipe, 'ingredients'>> & { ing?: string[] } = {}): Recipe {
  const { ing = [], ...rest } = over
  clock += 1000
  const ingredients: Ingredient[] = ing.map((name) => ({ name, amount: 1, unit: 'pcs' as Unit }))
  return {
    id,
    schemaVersion: 2,
    title,
    categoryIds: [],
    tags: [],
    ingredients,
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
    ...rest,
  }
}

const LIBRARY: Recipe[] = [
  recipe('borshch', 'Борщ український', {
    ing: ['буряк', 'картопля', 'капуста', 'морква', 'цибуля', 'сметана', 'кріп'],
    tags: ['Обід', 'суп'],
    plainText: 'Зварити бульйон на кістці. Буряк потушкувати з морквою й цибулею. Подавати зі сметаною.',
    categoryIds: ['soups'],
    difficulty: 3,
    taste: 5,
    favorite: true,
    coverImageId: 'img-1',
  }),
  recipe('carrot-salad', 'Салат з моркви', {
    ing: ['морква', 'часник', 'майонез'],
    tags: ['швидко', 'салат'],
    plainText: 'Натерти моркву, додати часник.',
    categoryIds: ['salads'],
    difficulty: 1,
    taste: 3,
  }),
  recipe('meat', "М'ясо по-французьки", {
    ing: ["свинина", 'цибуля', 'сир твердий', 'майонез'],
    tags: ['Святкове'],
    plainText: "М’ясо відбити, викласти цибулю, запекти під сиром.",
    categoryIds: ['main'],
    difficulty: 2,
    taste: 4,
    source: { kind: 'imported', authorName: 'Оля' },
  }),
  recipe('pumpkin-soup', 'Крем-суп із гарбуза', {
    ing: ['гарбуза', 'вершки', 'сіль'],
    tags: ['суп', 'осінь'],
    plainText: 'Запекти гарбуз, збити блендером з вершками. Гарно смакує з морквою.',
    categoryIds: ['soups'],
    difficulty: 2,
  }),
  recipe('pancakes', 'Pancakes', {
    ing: ['flour', 'eggs', 'milk', 'sugar', 'salt'],
    tags: ['breakfast', 'Швидко'],
    plainText: 'Whisk everything, fry on a hot pan.',
    taste: 4,
    imageIds: ['img-2'],
  }),
  recipe('chicken-rice', 'Курка з рисом', {
    ing: ['курка', 'рис', 'огірки свіжі', 'олія'],
    tags: ['обід'],
    plainText: 'Обсмажити курку, додати рис.',
    categoryIds: ['main', 'ghost'],
  }),
  recipe('mushroom-julienne', 'Жульєн з грибами', {
    ing: ['гриби', 'курка', 'вершки', 'топінамбури', 'кизилу'],
    plainText: 'Обсмажити гриби.',
    difficulty: 4,
    taste: 5,
  }),
]

const indexOf = (recipes: readonly Recipe[]) => {
  const index = createRecipeIndex()
  index.sync(recipes)
  return index
}

const ids = (list: readonly Recipe[]) => list.map((r) => r.id)
const state = (over: Partial<ListState> = {}): ListState => ({ ...emptyListState(), ...over })

// ── Tokens ──────────────────────────────────────────────────────────────────────────────────

describe('tokenize', () => {
  it('lower-cases, unifies apostrophes and keeps hyphenated words whole plus their parts', () => {
    expect(tokenize('М’ЯСО по-французьки')).toEqual(["м'ясо", 'ясо', 'по-французьки', 'по', 'французьки'])
    for (const a of ['ʼ', '’', '`', "'", '‘']) expect(tokenize(`м${a}ясо`)[0]).toBe("м'ясо")
  })

  it('splits on punctuation and drops stray apostrophes and dashes at word edges', () => {
    expect(tokenize("«Борщ», 'суп' — смачно!")).toEqual(['борщ', 'суп', 'смачно'])
  })

  it('scales fuzziness to the term length', () => {
    expect([fuzziness('рис'), fuzziness('борщ'), fuzziness('морква'), fuzziness('морквою')]).toEqual([0, 1, 1, 2])
  })
})

// ── Index ───────────────────────────────────────────────────────────────────────────────────

describe('createRecipeIndex', () => {
  const index = indexOf(LIBRARY)

  it('returns null for an empty query (no text filter)', () => {
    expect(index.search('')).toBeNull()
    expect(index.search('   ')).toBeNull()
    expect(index.search(' , ! ')).toBeNull()
  })

  it('finds by the start of a word', () => {
    expect(index.search('бор')).toEqual(['borshch'])
    expect(index.search('panc')).toEqual(['pancakes'])
  })

  it('tolerates a typo in longer words but not in short ones', () => {
    expect(index.search('борш')).toContain('borshch')
    expect(index.search('pancaks')).toEqual(['pancakes'])
    // "ріс" is three letters: no fuzziness, so it is not rice («рис»)
    expect(index.search('ріс')).toEqual([])
  })

  it('covers Ukrainian case endings', () => {
    for (const q of ['морква', 'моркви', 'морквою', 'моркву']) {
      expect(index.search(q), q).toEqual(expect.arrayContaining(['carrot-salad', 'borshch']))
    }
    expect(index.search('гарбуз')).toContain('pumpkin-soup')
  })

  it('finds words with apostrophes whatever apostrophe is typed, and their parts', () => {
    for (const q of ["м'ясо", 'мʼясо', 'м’ясо', 'м`ясо']) expect(index.search(q), q).toEqual(['meat'])
    expect(index.search('французьки')).toEqual(['meat'])
    expect(index.search('по-французьки')).toEqual(['meat'])
  })

  it('ranks a title match above a match in the method text', () => {
    // "моркв…" is in the title of the salad, the ingredients of the borshch and only the text of the soup
    const result = index.search('морква')!
    expect(result[0]).toBe('carrot-salad')
    expect(result.indexOf('borshch')).toBeLessThan(result.indexOf('pumpkin-soup'))
  })

  it('searches tags and requires every word of the query', () => {
    expect(index.search('святкове')).toEqual(['meat'])
    expect(index.search('курка рис')).toEqual(['chicken-rice'])
    expect(index.search('курка гриби')).toEqual(['mushroom-julienne'])
  })

  it('updates incrementally after an edit, a deletion and the trash', () => {
    const idx = indexOf(LIBRARY)
    expect(idx.size).toBe(LIBRARY.length)
    const edited = LIBRARY.map((r) => (r.id === 'pancakes' ? { ...r, title: 'Оладки', updated: r.updated + 1 } : r))
    idx.sync(edited)
    expect(idx.search('pancakes')).toEqual([])
    expect(idx.search('оладки')).toEqual(['pancakes'])
    // the same `updated` means "unchanged": nothing is re-indexed
    idx.sync(edited.map((r) => (r.id === 'pancakes' ? { ...r, title: 'Сирники' } : r)))
    expect(idx.search('оладки')).toEqual(['pancakes'])

    idx.sync(edited.filter((r) => r.id !== 'meat'))
    expect(idx.search("м'ясо")).toEqual([])
    expect(idx.size).toBe(LIBRARY.length - 1)

    idx.sync(edited.map((r) => (r.id === 'borshch' ? { ...r, deleted: true, updated: r.updated + 1 } : r)))
    expect(idx.search('борщ')).toEqual([])
    expect(idx.search("м'ясо")).toEqual(['meat']) // back after a restore
  })
})

// ── Filters ─────────────────────────────────────────────────────────────────────────────────

describe('applyFilters', () => {
  const run = (over: Partial<ListState>, ctx = {}) => ids(applyFilters(LIBRARY, state({ ...over, sort: 'title' }), { locale: 'uk', ...ctx }))
  /** ids in id order, where the order is not the point */
  const set = (over: Partial<ListState>) => run(over).sort()

  it('passes everything live with the default state', () => {
    const withTrash = [...LIBRARY, recipe('gone', 'Старе', { deleted: true })]
    expect(applyFilters(withTrash, state())).toHaveLength(LIBRARY.length)
  })

  it('filters by one category and by "none"', () => {
    expect(run({ category: 'soups' })).toEqual(['borshch', 'pumpkin-soup'])
    expect(run({ category: 'none' })).toEqual(['mushroom-julienne', 'pancakes'])
    // with the category list, an id of a deleted category does not count
    const categories = ['soups', 'salads', 'main'].map((id) => ({ id, name: id, emoji: '' }))
    expect(run({ category: 'ghost' }, { categories })).toEqual([])
    expect(run({ category: 'ghost' })).toEqual(['chicken-rice'])
  })

  it('requires all selected tags, without regard to case', () => {
    expect(set({ tags: ['ШВИДКО'] })).toEqual(['carrot-salad', 'pancakes'])
    expect(run({ tags: ['швидко', 'салат'] })).toEqual(['carrot-salad'])
    expect(run({ tags: ['обід'] })).toEqual(['borshch', 'chicken-rice'])
  })

  it('favourites, photo, imported', () => {
    expect(run({ fav: true })).toEqual(['borshch'])
    expect(set({ photo: true })).toEqual(['borshch', 'pancakes'])
    expect(run({ imported: true })).toEqual(['meat'])
  })

  it('difficulty range and minimum taste; unrated never pass', () => {
    expect(run({ minDifficulty: 3 })).toEqual(['borshch', 'mushroom-julienne'])
    expect(run({ maxDifficulty: 1 })).toEqual(['carrot-salad'])
    expect(run({ minDifficulty: 2, maxDifficulty: 3 })).toEqual(['borshch', 'pumpkin-soup', 'meat'])
    expect(run({ minTaste: 5 })).toEqual(['borshch', 'mushroom-julienne'])
  })

  it('contains: through product keys («огірок» finds «огірки свіжі»), every one required', () => {
    expect(run({ has: ['огірок'] })).toEqual(['chicken-rice'])
    expect(run({ has: ['cucumber'] })).toEqual(['chicken-rice'])
    expect(run({ has: ['курка', 'рис'] })).toEqual(['chicken-rice'])
    expect(run({ has: ['курка'] })).toEqual(['mushroom-julienne', 'chicken-rice'])
    expect(run({ has: ['моркву'] })).toEqual(['borshch', 'carrot-salad'])
  })

  it('contains: unknown products match by prefix either way', () => {
    expect(run({ has: ['кизил'] })).toEqual(['mushroom-julienne'])
    expect(run({ has: ['кизиловий соус'] })).toEqual([])
    expect(run({ has: ['топінамбур'] })).toEqual(['mushroom-julienne']) // a known product, by key
    expect(run({ has: ['гарбуз'] })).toEqual(['pumpkin-soup'])
  })

  it('without: none may be present', () => {
    expect(run({ has: ['курка'], without: ['гриби'] })).toEqual(['chicken-rice'])
    expect(set({ without: ['майонез', 'сметана'] })).toEqual(['chicken-rice', 'mushroom-julienne', 'pancakes', 'pumpkin-soup'])
  })

  it('combines filters with each other and with the search', () => {
    const index = indexOf(LIBRARY)
    const s = state({ q: 'суп', category: 'soups', without: ['буряк'] })
    expect(ids(applyFilters(LIBRARY, s, { matches: index.search(s.q) }))).toEqual(['pumpkin-soup'])
    const t = state({ q: 'обсмажити', has: ['курка'], minTaste: 5 })
    expect(ids(applyFilters(LIBRARY, t, { matches: index.search(t.q) }))).toEqual(['mushroom-julienne'])
    expect(applyFilters(LIBRARY, state({ fav: true, imported: true }))).toEqual([])
  })

  it('caches ingredient keys per id + updated', () => {
    const keys = createKeyCache()
    const r = recipe('x', 'X', { ing: ['огірки'] })
    expect(keys.entries(r)).toBe(keys.entries(r))
    const changed = { ...r, ingredients: [{ name: 'рис', amount: 1, unit: 'g' as Unit }], updated: r.updated + 1 }
    expect(keys.entries(changed).map((e) => e.key)).toEqual(['rice'])
  })
})

// ── Sorting ─────────────────────────────────────────────────────────────────────────────────

describe('sortRecipes', () => {
  it('auto: relevance with a query, recently changed without', () => {
    const index = indexOf(LIBRARY)
    const matches = index.search('морква')!
    expect(ids(applyFilters(LIBRARY, state({ q: 'морква' }), { matches }))).toEqual(matches)
    expect(ids(sortRecipes(LIBRARY, 'auto'))).toEqual(ids(LIBRARY).reverse())
    // an explicit "recently changed" wins over relevance
    expect(ids(sortRecipes(LIBRARY, 'updated', { matches }))).toEqual(ids(LIBRARY).reverse())
  })

  it('by title in the Ukrainian alphabet (г ґ, е є, и і ї й)', () => {
    const titles = ['Йогуртовий торт', 'Їжачки', 'Ізюмний кекс', 'Индичка', 'Житній хліб', 'Єврейська риба', 'Енергетичні батончики', 'Деруни', 'Ґалетне печиво', 'Голубці', 'Абрикосовий джем', '10 хвилин', '2 яйця']
    const list = titles.map((t, i) => recipe('t' + i, t))
    expect(sortRecipes(list, 'title', { locale: 'uk' }).map((r) => r.title)).toEqual([
      '2 яйця', '10 хвилин', 'Абрикосовий джем', 'Голубці', 'Ґалетне печиво', 'Деруни', 'Енергетичні батончики',
      'Єврейська риба', 'Житній хліб', 'Индичка', 'Ізюмний кекс', 'Їжачки', 'Йогуртовий торт',
    ])
  })

  it('recently added, difficulty (easiest first), taste (best first), unrated last', () => {
    const a = recipe('a', 'A', { created: 3, difficulty: null, taste: 2 })
    const b = recipe('b', 'B', { created: 1, difficulty: 4, taste: null })
    const c = recipe('c', 'C', { created: 2, difficulty: 1, taste: 5 })
    expect(ids(sortRecipes([a, b, c], 'created'))).toEqual(['a', 'c', 'b'])
    expect(ids(sortRecipes([a, b, c], 'difficulty'))).toEqual(['c', 'b', 'a'])
    expect(ids(sortRecipes([a, b, c], 'taste'))).toEqual(['c', 'a', 'b'])
  })
})

// ── Suggestions ─────────────────────────────────────────────────────────────────────────────

describe('suggestIngredients', () => {
  it('own products first, by how many recipes use them, then the dictionary, no repeated keys', () => {
    const out = suggestIngredients('ку', LIBRARY, 'uk', 6)
    expect(out[0]).toEqual({ key: 'chicken', label: 'Курка' })
    expect(new Set(out.map((s) => s.key)).size).toBe(out.length)
    expect(out.length).toBe(6)
    expect(out.slice(1).every((s) => s.key !== 'chicken')).toBe(true)
  })

  it('labels known products by their dictionary name, unknown ones as written', () => {
    expect(suggestIngredients('огір', LIBRARY, 'uk', 1)).toEqual([{ key: 'cucumber', label: 'Огірок' }])
    expect(suggestIngredients('огір', LIBRARY, 'en', 1)).toEqual([{ key: 'cucumber', label: 'Cucumber' }])
    expect(suggestIngredients('топ', LIBRARY, 'uk', 1)).toEqual([{ key: 'jerusalem-artichoke', label: 'Топінамбур' }])
    expect(suggestIngredients('киз', LIBRARY, 'uk', 1)).toEqual([{ key: 'кизилу', label: 'кизилу' }])
  })

  it('lists the most used own ingredients for an empty query', () => {
    const out = suggestIngredients('', LIBRARY, 'uk', 3)
    expect(out).toHaveLength(3)
    expect(out.map((s) => s.label)).toContain('Курка')
  })
})

describe('allTags', () => {
  it('merges case-insensitively with counts, most used spelling', () => {
    const tags = allTags(LIBRARY, 'uk')
    expect(tags.find((t) => t.tag.toLowerCase() === 'швидко')).toEqual({ tag: 'швидко', count: 2 })
    expect(tags.find((t) => t.tag.toLowerCase() === 'обід')?.count).toBe(2)
    expect(tags[0].count).toBe(2)
    expect(tags.filter((t) => t.tag.toLowerCase() === 'суп')).toHaveLength(1)
  })
})

// ── Performance sanity ──────────────────────────────────────────────────────────────────────

describe('performance', () => {
  it('indexes 1000 recipes in under 1.5 s and answers in under 50 ms', () => {
    const words = ['борщ', 'суп', 'картопля', 'морква', 'курка', 'рис', 'гриби', 'сметана', 'пиріг', 'салат', 'tomato', 'cheese', 'bread', 'oven', 'запекти', 'обсмажити']
    const many = Array.from({ length: 1000 }, (_, i) =>
      recipe('p' + i, `${words[i % 16]} ${words[(i * 7) % 16]} №${i}`, {
        ing: [words[i % 16], words[(i * 3) % 16], words[(i * 5) % 16], 'сіль'],
        tags: [words[(i * 11) % 16]],
        plainText: Array.from({ length: 60 }, (_, j) => words[(i + j * 13) % 16]).join(' '),
      }),
    )
    let t = performance.now()
    const index = indexOf(many)
    expect(performance.now() - t).toBeLessThan(1500)
    const keys = createKeyCache()
    const filters = state({ has: ['курка'], without: ['гриби'] })
    // The first filter pass runs the dictionary for every recipe and fills the key cache.
    t = performance.now()
    applyFilters(many, filters, { keys })
    expect(performance.now() - t).toBeLessThan(1500)
    // Every keystroke after that: a query plus the filters.
    t = performance.now()
    const found = index.search('моркво запек')
    const filtered = applyFilters(many, filters, { matches: found, keys })
    expect(performance.now() - t).toBeLessThan(50)
    expect(found!.length).toBeGreaterThan(0)
    expect(filtered.length).toBeGreaterThan(0)
    t = performance.now()
    index.search('картопл')
    expect(performance.now() - t).toBeLessThan(50)
  })
})
