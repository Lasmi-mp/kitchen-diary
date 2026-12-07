// The ingredient dictionary (architecture §17.6): "огірок", "огірки" and "огірок свіжий" are one
// product. Pure functions over the bundled table (products.ts) and the user's own products.

import { PRODUCTS } from './products'
import type { AnyProduct, CustomProduct, Product } from './types'

// ── Normalisation ───────────────────────────────────────────────────────────────────────────

/** Every apostrophe people type in "м'ясо": modifier letter, quotes, grave, acute, prime, ASCII. */
const APOSTROPHES = /[ʼ’‘`´′']/g

/**
 * Lower case, NFC, one kind of apostrophe, single spaces, no list bullets in front and no
 * punctuation at the end. "ё" → "е" is the only letter fold (harmless for Ukrainian; it makes a
 * Russian spelling find the same product). A superset of `ingredientKey` in ../normalize.ts.
 */
export function normalizeName(text: string): string {
  return text
    .normalize('NFC')
    .toLowerCase()
    .replace(APOSTROPHES, "'")
    .replace(/ё/g, 'е')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[-–—•*·\s]+/u, '')
    .replace(/[\s.,;:!?…]+$/u, '')
}

// ── Stems (fallback only) ───────────────────────────────────────────────────────────────────

// Case and number endings, longest first. A stem keeps at least 3 letters.
const UK_ENDINGS = [
  'ями', 'ами', 'ові', 'еві', 'єві', 'ого', 'ому', 'ими',
  'ою', 'ею', 'єю', 'ах', 'ях', 'ів', 'їв', 'ей', 'ом', 'ем', 'єм', 'ам', 'ям', 'ий', 'ій', 'ої', 'их', 'им',
  'а', 'я', 'у', 'ю', 'і', 'ї', 'и', 'е', 'є', 'о', 'ь',
]
const CYRILLIC = /[а-яіїєґ]/

function stemUk(word: string): string {
  let w = word
  for (const e of UK_ENDINGS) {
    if (w.endsWith(e) && w.length - e.length >= 3) {
      w = w.slice(0, -e.length)
      break
    }
  }
  // The vowel that drops out in other forms: огірок / огірка, перець / перцю, кабачок / кабачки.
  if (w.length >= 5) w = w.replace(/(?<=[бвгґджзклмнпрстфхцчшщ])[ое](?=[бвгґджзклмнпрстфхцчшщ]$)/u, '')
  return w
}

function stemEn(word: string): string {
  if (word.length <= 3) return word
  if (word.endsWith('ies')) return word.slice(0, -3) + 'y'
  if (word.endsWith('oes')) return word.slice(0, -2)
  if (/(ches|shes|xes|sses)$/.test(word)) return word.slice(0, -2)
  if (word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1)
  return word
}

const stemWord = (w: string): string => (CYRILLIC.test(w) ? stemUk(w) : stemEn(w))

/**
 * Word order does not matter ("філе куряче" and "куряче філе" share a key) and a hyphen is a space
 * ("цукор-пісок" = "цукор пісок"). Kept in sync with tools/nutrition/stem.mjs (a test checks it).
 */
export function stemKey(normalized: string): string {
  return normalized.split(/[ -]/).filter(Boolean).map(stemWord).sort().join(' ')
}

// ── Words that describe the state of a product, not the product ─────────────────────────────

// Adjectives that do not change what the product is (nor, much, its calories). Deliberately
// absent: сушений, консервований, солоний, маринований, копчений (they change the product), and
// adjectives of material — «рисове», «мигдальне» — so «мигдальне борошно» never becomes flour.
const UK_STOP_STEMS = [
  'свіж', 'варен', 'відварн', 'смажен', 'тушкован', 'запечен', 'заморожен', 'морожен', 'охолоджен',
  'нарізан', 'порізан', 'терт', 'натерт', 'подрібнен', 'очищен', 'рафінован', 'нерафінован',
  'дрібн', 'велик', 'середн', 'маленьк', 'невелик', 'молод', 'домашн', 'натуральн', 'стигл',
  'тепл', 'холодн', "кип'ячен", 'мит', 'вимит', 'добірн', 'якісн', 'улюблен', 'будь-як',
  'відварен', 'зварен', 'мелен', 'гаряч', 'крупн', 'просіян', 'розтоплен', "м'як", 'кімнатн',
]
const UK_ADJ_ENDINGS = ['о', 'ий', 'ій', 'а', 'я', 'е', 'є', 'і', 'ї', 'ого', 'ої', 'ому', 'им', 'ою', 'их', 'ими', 'у', 'ю']
const UK_STOP_WORDS = new Set<string>([
  ...UK_STOP_STEMS.flatMap((s) => UK_ADJ_ENDINGS.map((e) => s + e)),
  // "сирий" (raw); not "сира", which is also "of cheese"
  'сирий', 'сире', 'сирі', 'сирого', 'сирої',
  // measure words in front of the product: «зубчик часнику», «пучок кропу»
  'шматочок', 'шматок', 'пучок', 'пучка', 'зубчик', 'зубчики', 'зубчика', 'гілочка', 'гілочки',
  'щіпка', 'щіпки', 'жменя', 'жмені', 'склянка', 'склянки', 'банка', 'банки', 'пачка', 'пачки',
  'упаковка', 'упаковки', 'шт', 'штук', 'штуки',
  // grades: «борошно пшеничне вищого ґатунку»
  'вищого', 'першого', 'ґатунку', 'гатунку', 'сорту', 'ґатунок', 'вищий', 'вищої', 'вищим', 'перший', 'сорт',
  'в/г', 'в/с', 'температури', 'температура', 'жирності', 'жирність',
])
/** Units and the like that people leave in the name: «цукор 1 ст. л.» */
const UNIT_WORDS = new Set<string>(['г', 'г.', 'гр', 'кг', 'мл', 'л', 'л.', 'ст', 'ст.', 'ч', 'ч.', 'шт.', 'ml', 'g', 'kg', 'tbsp', 'tsp', 'cup', 'cups'])
const EN_STOP_WORDS = new Set<string>([
  'fresh', 'chopped', 'finely', 'roughly', 'coarsely', 'minced', 'diced', 'sliced', 'grated', 'shredded',
  'peeled', 'large', 'small', 'medium', 'big', 'raw', 'ripe', 'organic', 'boiled', 'cooked', 'frozen',
  'thawed', 'cold', 'warm', 'hot', 'whole', 'crushed', 'washed', 'trimmed', 'halved', 'quartered', 'of',
  'melted', 'softened', 'sifted', 'room', 'temperature',
])

const isStopWord = (w: string): boolean => UK_STOP_WORDS.has(w) || EN_STOP_WORDS.has(w)

// ── Index ───────────────────────────────────────────────────────────────────────────────────

interface Index {
  exact: Map<string, Product>
  /** stem key → products (more than one means "ambiguous": no guess) */
  stems: Map<string, Set<Product>>
  byId: Map<string, Product>
}

let index: Index | null = null

export function namesOf(p: Product): string[] {
  return [p.uk, p.en, ...p.aliasesUk, ...p.aliasesEn]
}

function getIndex(): Index {
  if (index) return index
  const exact = new Map<string, Product>()
  const stems = new Map<string, Set<Product>>()
  const byId = new Map<string, Product>()
  for (const p of PRODUCTS) {
    byId.set(p.id, p)
    for (const name of namesOf(p)) {
      const n = normalizeName(name)
      if (!exact.has(n)) exact.set(n, p)
      const k = stemKey(n)
      if (!stems.has(k)) stems.set(k, new Set())
      stems.get(k)!.add(p)
    }
  }
  index = { exact, stems, byId }
  return index
}

export function productById(id: string, extra?: readonly CustomProduct[]): AnyProduct | null {
  return extra?.find((c) => c.id === id) ?? getIndex().byId.get(id) ?? null
}

// ── Lookup ──────────────────────────────────────────────────────────────────────────────────

function lookupExact(n: string, extra?: readonly CustomProduct[]): AnyProduct | null {
  const own = extra?.find((c) => normalizeName(c.name) === n)
  return own ?? getIndex().exact.get(n) ?? null
}

function lookupStem(n: string, extra?: readonly CustomProduct[]): AnyProduct | null {
  const k = stemKey(n)
  if (!k) return null
  const own = extra?.filter((c) => stemKey(normalizeName(c.name)) === k) ?? []
  if (own.length === 1) return own[0]
  if (own.length > 1) return null
  const found = getIndex().stems.get(k)
  return found && found.size === 1 ? [...found][0] : null
}

// ── Qualifiers ──────────────────────────────────────────────────────────────────────────────

const isNoise = (w: string): boolean => /[\d%]/.test(w) || UNIT_WORDS.has(w)
/** A word that may be dropped without changing which product is meant. */
const isDroppable = (w: string): boolean => !w || isNoise(w) || isStopWord(w)

const TASTE = /(?:^|[\s,(])(?:за смаком|на смак|за бажанням|to taste|as needed|optional)(?=$|[\s,)])/g

/**
 * Brackets and the parts after a comma are dropped only when every word in them is a stop word, a
 * number, a unit or a state word («(просіяне)», «, 2 шт», «, нарізана»). Anything else — «(болгарський)»,
 * «, кокосове» — is a qualifier that decides WHICH product: it stays, punctuation turned into spaces.
 */
function keepQualifiers(n: string): string {
  const unbracketed = n.replace(/\(([^)]*)\)/g, (_m, inner: string) => {
    const words = inner.split(/[\s,;]+/).filter(Boolean)
    return words.every(isDroppable) ? ' ' : ' ' + inner + ' '
  })
  const parts = unbracketed.split(/[,;]/)
  const kept = [parts[0]]
  for (const tail of parts.slice(1)) {
    const words = tail.split(/\s+/).filter(Boolean)
    if (!words.every(isDroppable)) kept.push(tail)
  }
  return normalizeName(kept.join(' ').replace(/[()]/g, ' '))
}

/** Simpler spellings of one ingredient name, most faithful first. */
function variants(n: string): string[] {
  const out: string[] = []
  const add = (s: string) => {
    const v = normalizeName(s)
    if (v && !out.includes(v)) out.push(v)
  }
  let s = keepQualifiers(n)
  add(s)
  s = s.split(/\s+(?:для|або|чи|for|or)\s+/u)[0] // "олія для смаження", "масло або маргарин"
  add(s)
  s = s.split(' ').filter((w) => !isNoise(w)).join(' ') // "сметана 20%", "цукор 1 ст. л."
  add(s)
  const words = s.split(' ').filter((w) => w && !isStopWord(w))
  if (words.length) add(words.join(' '))
  return out
}

// ── What cooking or a fat percentage does to the match ──────────────────────────────────────

const ADJ = '(?:ий|а|е|і|ого|ої|ому|им|их|ою|ими)'
const BOILED = new RegExp(`^(?:від|з)?варен${ADJ}$|^відварн${ADJ}$|^(?:boiled|cooked|steamed)$`, 'u')
const FRIED = new RegExp(`^смажен${ADJ}$|^fried$`, 'u')

/** A dry-weight product and what it weighs once boiled (the table has a row for it). */
const COOKED_SIBLING: Readonly<Record<string, string>> = {
  rice: 'rice-cooked', 'round-rice': 'rice-cooked', 'brown-rice': 'brown-rice-cooked', 'wild-rice': 'wild-rice-cooked',
  pasta: 'pasta-cooked', buckwheat: 'buckwheat-cooked', millet: 'millet-cooked', bulgur: 'bulgur-cooked',
  couscous: 'couscous-cooked', quinoa: 'quinoa-cooked', 'pearl-barley': 'pearl-barley-cooked', oats: 'oats-cooked',
  spelt: 'spelt-cooked', 'egg-noodles': 'egg-noodles-cooked', 'rice-noodles': 'rice-noodles-cooked',
  lentils: 'lentils-cooked', 'split-peas': 'split-peas-cooked',
  'red-beans': 'canned-red-beans', 'white-beans': 'canned-white-beans', 'black-beans': 'canned-black-beans',
  chickpeas: 'canned-chickpeas',
  potato: 'potato-boiled', shrimp: 'cooked-shrimp', mussels: 'mussels-cooked',
  'parboiled-rice': 'parboiled-rice-cooked',
}
/**
 * Products whose weight grows 2–3 times in cooking: «варена сочевиця» must not be priced as dry
 * lentils. With a cooked row the name selects it; without one it gives no match at all.
 */
const DRY_WEIGHT = new Set<string>([
  'rice', 'round-rice', 'brown-rice', 'pasta', 'buckwheat', 'red-beans', 'white-beans', 'chickpeas',
  'wild-rice', 'egg-noodles', 'rice-noodles', 'soba', 'fresh-pasta', 'millet', 'pearl-barley', 'bulgur',
  'couscous', 'quinoa', 'spelt', 'oats', 'farina', 'semolina', 'cornmeal', 'lentils', 'red-lentils',
  'split-peas', 'soybeans', 'mung-beans', 'black-beans', 'pinto-beans', 'dried-mushrooms',
  'glutinous-rice', 'wheat-groats', 'amaranth', 'barley', 'rye-grain', 'green-buckwheat', 'wholewheat-pasta',
  'glass-noodles', 'instant-noodles', 'fava-beans', 'black-eyed-peas', 'adzuki', 'soy-chunks',
  'parboiled-rice', 'instant-oats', 'corn-pasta', 'spinach-pasta', 'somen', 'wood-ear', 'lima-beans',
  'instant-rice', 'teff', 'kamut', 'vegetable-pasta',
])

/** Fat per 100 g of rows that differ only by fat: the rows of one family are alternatives. */
const FAT_FAMILIES: readonly (readonly (readonly [id: string, fat: number])[])[] = [
  [['skim-milk', 0], ['milk-lowfat', 1], ['milk-2', 2], ['milk', 3.25]],
  [['half-and-half', 11.5], ['cream', 19], ['heavy-cream', 36]],
  [['sour-cream-light', 12], ['sour-cream', 19.35]],
  [['cottage-cheese-lowfat', 0.3], ['cottage-cheese-1', 1], ['cottage-cheese-2', 2.27], ['cottage-cheese', 4.3]],
  [['yogurt-skim', 0.18], ['yogurt-lowfat', 1.55], ['yogurt', 3.25]],
  [['greek-yogurt-nonfat', 0.39], ['greek-yogurt-lowfat', 1.92], ['greek-yogurt', 5]],
  [['light-mayonnaise', 22.2], ['mayonnaise', 75]],
  [['kefir', 1]], [['butter', 81]], [['ryazhanka', 3.3]], [['buttermilk', 1]],
]
/** A fat percentage in the name is trusted only this close (percentage points) to a row. */
const FAT_TOLERANCE = 2

function refine(found: AnyProduct, n: string): AnyProduct | null {
  if (!('fdcId' in found)) return found
  const words = n.split(/[\s,;()]+/)
  const boiled = words.some((w) => BOILED.test(w))
  const fried = words.some((w) => FRIED.test(w))
  let p: Product | null = found
  if (boiled || fried) {
    const sibling = boiled ? COOKED_SIBLING[found.id] : undefined
    if (sibling) p = getIndex().byId.get(sibling) ?? null
    else if (DRY_WEIGHT.has(found.id)) p = null
  }
  const m = /(\d+(?:[.,]\d+)?)%/.exec(n)
  if (p && m) {
    const id = p.id
    const family = FAT_FAMILIES.find((f) => f.some(([x]) => x === id))
    if (family) {
      const pct = Number(m[1].replace(',', '.'))
      let best: { id: string; d: number } | null = null
      for (const [fid, fat] of family) {
        const d = Math.abs(fat - pct)
        if (!best || d < best.d) best = { id: fid, d }
      }
      p = best && best.d <= FAT_TOLERANCE ? (getIndex().byId.get(best.id) ?? null) : null
    }
  }
  return p
}

/**
 * The product an ingredient name means, or null — a wrong match is worse than none.
 * Order: the exact name or alias (the user's own products before the bundled ones); then the same
 * with the qualifiers that only describe the state removed («свіжий», «(просіяне)», «, 2 шт»,
 * "chopped", «за смаком»); then the same word stems in any order («моркви» → «морква»).
 * Qualifiers that change the product («(болгарський)», «, кокосове», «мигдальне») are never dropped.
 * Cooked words select the cooked row (rice, pasta, buckwheat, beans) or, for dry-weight products
 * without one, give no match; a fat percentage picks the nearest row of its family or gives no match.
 * The stem step never guesses: several candidates mean null, and words are never dropped from the middle.
 */
export function findProduct(name: string, extra?: readonly CustomProduct[]): AnyProduct | null {
  const raw = normalizeName(name)
  if (!raw) return null
  const direct = lookupExact(raw, extra)
  if (direct) return direct
  const n = normalizeName(raw.replace(TASTE, ' ').replace(/(\d)\s+%/g, '$1%'))
  if (!n) return null
  const plain = n === raw ? null : lookupExact(n, extra)
  if (plain) return plain
  const vs = variants(n)
  let hit: AnyProduct | null = null
  for (const v of vs) {
    hit = lookupExact(v, extra)
    if (hit) break
  }
  if (!hit) {
    for (const v of vs) {
      hit = lookupStem(v, extra)
      if (hit) break
    }
  }
  return hit ? refine(hit, n) : null
}

/**
 * The key an ingredient is stored and filtered by: the product id when the dictionary knows the
 * ingredient (so «огірок» and «огірки» are one thing), otherwise its normalised name.
 */
export function productKey(name: string, extra?: readonly CustomProduct[]): string {
  return findProduct(name, extra)?.id ?? normalizeName(name)
}

// ── Autocomplete ────────────────────────────────────────────────────────────────────────────

export type Lang = 'uk' | 'en'

/** The product's name in the given language (custom products have one name). */
export function displayName(p: AnyProduct, lang: Lang): string {
  return capitalize('name' in p ? p.name : lang === 'uk' ? p.uk : p.en)
}

/** Product names are shown with a capital first letter, whatever case they were stored in. */
export function capitalize(name: string): string {
  const [first = ''] = Array.from(name)
  return first.toLocaleUpperCase() + name.slice(first.length)
}

function startsAtWord(text: string, q: string): boolean {
  return text.startsWith(q) || text.includes(' ' + q) || text.includes('-' + q)
}

/**
 * Up to `limit` products whose name or alias (either language) starts with the query, or has a
 * word that starts with it. Order: the user's own products; then a match at the start of the main
 * name in `lang`, of an alias in `lang`, of a name in the other language; then matches inside a
 * name; ties go to the shorter, then alphabetically.
 */
export function suggestProducts(query: string, lang: Lang, limit = 8, extra?: readonly CustomProduct[]): AnyProduct[] {
  const q = normalizeName(query)
  if (!q || limit <= 0) return []
  const scored: { p: AnyProduct; rank: number; len: number; label: string }[] = []
  for (const c of extra ?? []) {
    const n = normalizeName(c.name)
    if (n.startsWith(q)) scored.push({ p: c, rank: 0, len: n.length, label: n })
    else if (startsAtWord(n, q)) scored.push({ p: c, rank: 4, len: n.length, label: n })
  }
  const other: Lang = lang === 'uk' ? 'en' : 'uk'
  for (const p of PRODUCTS) {
    const main = normalizeName(lang === 'uk' ? p.uk : p.en)
    const own = (lang === 'uk' ? p.aliasesUk : p.aliasesEn).map(normalizeName)
    const foreign = [other === 'uk' ? p.uk : p.en, ...(other === 'uk' ? p.aliasesUk : p.aliasesEn)].map(normalizeName)
    let rank = -1
    if (main.startsWith(q)) rank = 1
    else if (own.some((a) => a.startsWith(q))) rank = 2
    else if (foreign.some((a) => a.startsWith(q))) rank = 3
    else if ([main, ...own, ...foreign].some((a) => startsAtWord(a, q))) rank = 5
    if (rank >= 0) scored.push({ p, rank, len: main.length, label: main })
  }
  scored.sort((a, b) => a.rank - b.rank || a.len - b.len || a.label.localeCompare(b.label, lang))
  return scored.slice(0, limit).map((s) => s.p)
}
