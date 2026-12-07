import { findProduct, normalizeName, productById, productKey, stemKey, suggestProducts } from './dictionary'
import type { CustomProduct } from './types'

const id = (name: string, extra?: readonly CustomProduct[]) => findProduct(name, extra)?.id ?? null

describe('normalizeName', () => {
  it('lower-cases, trims and collapses spaces', () => {
    expect(normalizeName('  Свіжий   Огірок ')).toBe('свіжий огірок')
  })
  it('unifies every apostrophe', () => {
    for (const a of ['ʼ', '’', '‘', '`', "'", '´']) expect(normalizeName(`М${a}ЯСО`)).toBe("м'ясо")
  })
  it('strips trailing punctuation and list bullets', () => {
    expect(normalizeName('сіль.')).toBe('сіль')
    expect(normalizeName('— цукор;')).toBe('цукор')
    expect(normalizeName('перець…')).toBe('перець')
  })
  it('folds ё only', () => {
    expect(normalizeName('Свёкла')).toBe('свекла')
    expect(normalizeName('ґрунт їжа є')).toBe('ґрунт їжа є')
  })
})

describe('findProduct: exact names and aliases', () => {
  it.each([
    ['огірок', 'cucumber'],
    ['огірки', 'cucumber'],
    ['Огірки', 'cucumber'],
    ['картопля', 'potato'],
    ['бараболя', 'potato'],
    ['картоплі', 'potato'],
    ['морква', 'carrot'],
    ['яйця', 'egg'],
    ['яйце', 'egg'],
    ['борошно', 'wheat-flour'],
    ['цукор', 'sugar'],
    ['сіль', 'salt'],
    ['олія', 'sunflower-oil'],
    ['соняшникова олія', 'sunflower-oil'],
    ['оливкова олія', 'olive-oil'],
    ['масло', 'butter'],
    ['сметана', 'sour-cream'],
    ['кисломолочний сир', 'cottage-cheese'],
    ['кефір', 'kefir'],
    ['ряжанка', 'ryazhanka'],
    ['бринза', 'feta'],
    ['гречка', 'buckwheat'],
    ['пшоно', 'millet'],
    ['манка', 'farina'],
    ['сало', 'lard-fat'],
    ['часник', 'garlic'],
    ['кріп', 'dill'],
    ['лавровий лист', 'bay-leaf'],
    ['солоні огірки', 'pickled-cucumber'],
    ['варений рис', 'rice-cooked'],
  ])('%s → %s', (name, expected) => {
    expect(id(name)).toBe(expected)
  })

  it('reads English names, aliases and plurals', () => {
    expect(id('Eggs')).toBe('egg')
    expect(id('tomatoes')).toBe('tomato')
    expect(id('potatoes')).toBe('potato')
    expect(id('all-purpose flour')).toBe('wheat-flour')
    expect(id('olive oil')).toBe('olive-oil')
    expect(id('green olive')).toBe('green-olives')
    expect(id('olive')).toBe('green-olives') // the same as «оливки»
    expect(id('olives')).toBe(id('оливки'))
    expect(id('blackberry')).toBe('blackberries')
    expect(id('peaches')).toBe('peach')
  })

  it('accepts any apostrophe', () => {
    expect(id('м’ята')).toBe('mint')
    expect(id('мʼята')).toBe('mint')
    expect(id('кеш`ю')).toBe('cashews')
    expect(id('в’ялені томати')).toBe('sun-dried-tomatoes')
    expect(id('куряче мʼясо')).toBe('chicken')
    expect(id('коров’яче молоко')).toBe('milk')
  })
})

describe('findProduct: fallback', () => {
  it('drops words that describe the state of a product', () => {
    expect(id('огірок свіжий')).toBe('cucumber')
    expect(id('свіжий огірок')).toBe('cucumber')
    expect(id('свіжа капуста')).toBe('cabbage')
    expect(id('велика цибулина')).toBe('onion')
    expect(id('морква очищена')).toBe('carrot')
    expect(id('chopped fresh dill')).toBe('dill')
    expect(id('large eggs')).toBe('egg')
    expect(id('борошно пшеничне вищого ґатунку')).toBe('wheat-flour')
    expect(id('зубчик часнику')).toBe('garlic')
  })

  it('drops amounts, brackets, "for frying" and what follows a comma', () => {
    expect(id('сметана 15%')).toBe('sour-cream')
    expect(id('вершкове масло 82,5%')).toBe('butter')
    expect(id('олія для смаження')).toBe('sunflower-oil')
    expect(id('огірок, середній')).toBe('cucumber')
    expect(id('борошно (просіяне)')).toBe('wheat-flour')
    expect(id('масло або маргарин')).toBe('butter')
  })

  it('understands Ukrainian case endings', () => {
    expect(id('моркви')).toBe('carrot')
    expect(id('морквою')).toBe('carrot')
    expect(id('морквину')).toBe('carrot')
    expect(id('буряком')).toBe('beetroot')
    expect(id('капустою')).toBe('cabbage')
    expect(id('часником')).toBe('garlic')
    expect(id('борошном')).toBe('wheat-flour')
    expect(id('гречкою')).toBe('buckwheat')
    expect(id('кабачками')).toBe('zucchini')
    expect(id('помідорами')).toBe('tomato')
    expect(id('грушами')).toBe('pear')
    expect(id('курячого філе')).toBe('chicken-breast')
    expect(id('філе куряче')).toBe('chicken-breast')
  })

  it('does not make silly matches', () => {
    expect(id('рис')).toBe('rice')
    expect(id('рисове борошно')).toBe('rice-flour')
    expect(id('олія')).not.toBe(id('оливки'))
    expect(id('оливки')).toBe('green-olives')
    expect(id('мак')).toBe('poppy-seeds')
    expect(id('макарони')).toBe('pasta')
    expect(id('кокосове борошно')).toBeNull() // not wheat flour
    expect(id('мигдальне борошно')).toBe('almond-flour')
    expect(id('кокосове молоко')).toBe('coconut-milk') // not cow's milk
    expect(id('лимонна кислота')).toBeNull() // not lemon
    expect(id('яблучне пюре')).toBe('applesauce') // not apples, not mashed potatoes
    expect(id('томатна паста')).toBe('tomato-paste') // not pasta
    expect(id('мускатний горіх')).toBe('nutmeg') // not walnuts
    expect(id('цибулевий порошок')).toBe('onion-powder')
    expect(id('сушені гриби')).toBe('dried-mushrooms') // «сушений» is never dropped
    expect(id('сир')).toBeNull() // cheese or curd cheese: we do not guess
    expect(id('сиром')).toBeNull()
    expect(id('щось незрозуміле')).toBeNull()
    expect(id('')).toBeNull()
    expect(id('   ')).toBeNull()
  })
})

describe('custom products', () => {
  const mine: CustomProduct[] = [
    { id: 'custom:adjika', name: 'Аджика бабусина', kcal: 59 },
    { id: 'custom:salo', name: 'Сало', kcal: 770 },
  ]

  it('are found by name, with endings, and win over the bundled table', () => {
    expect(id('аджика бабусина', mine)).toBe('custom:adjika')
    expect(id('Аджики бабусиної', mine)).toBe('custom:adjika')
    expect(id('сало', mine)).toBe('custom:salo')
    expect(id('сало')).toBe('lard-fat')
  })

  it('are reachable by id', () => {
    expect(productById('custom:adjika', mine)?.kcal).toBe(59)
    expect(productById('carrot')?.kcal).toBeGreaterThan(0)
    expect(productById('nope')).toBeNull()
  })
})

describe('productKey', () => {
  it('makes «огірок», «огірки» and «огірок свіжий» one thing', () => {
    expect(productKey('огірок')).toBe('cucumber')
    expect(productKey('Огірки')).toBe('cucumber')
    expect(productKey('огірок свіжий')).toBe('cucumber')
  })
  it('falls back to the normalised name', () => {
    expect(productKey('  Аджика   Домашня ')).toBe('аджика домашня')
    expect(productKey('М’ясо по-французьки')).toBe("м'ясо по-французьки")
  })
})

describe('suggestProducts', () => {
  it('prefers the start of the main name in the chosen language', () => {
    const uk = suggestProducts('мор', 'uk', 5).map((p) => p.id)
    expect(uk[0]).toBe('carrot')
    expect(uk).toContain('ice-cream')
  })
  it('finds by aliases and by the other language', () => {
    expect(suggestProducts('бараб', 'uk').map((p) => p.id)).toContain('potato')
    expect(suggestProducts('carr', 'uk').map((p) => p.id)).toContain('carrot')
    expect(suggestProducts('огір', 'en').map((p) => p.id)).toContain('cucumber')
  })
  it('matches the start of a later word', () => {
    expect(suggestProducts('олія', 'uk', 20).map((p) => p.id)).toContain('olive-oil')
  })
  it('respects the limit and lists the user’s own products first', () => {
    const mine: CustomProduct[] = [{ id: 'custom:m', name: 'Морквяний соус', kcal: 80 }]
    const list = suggestProducts('мор', 'uk', 3, mine)
    expect(list).toHaveLength(3)
    expect(list[0].id).toBe('custom:m')
  })
  it('returns nothing for an empty query', () => {
    expect(suggestProducts('  ', 'uk')).toEqual([])
  })
})

describe('findProduct: qualifiers in brackets and after a comma', () => {
  it('drops a tail only when it is state words, numbers or units', () => {
    expect(id('борошно (просіяне)')).toBe('wheat-flour')
    expect(id('цибуля, дрібно нарізана')).toBe('onion')
    expect(id('яйця, 2 шт')).toBe('egg')
    expect(id('onion, chopped')).toBe('onion')
    expect(id('цукор 1 ст. л.')).toBe('sugar')
    expect(id('борошно, 2 склянки')).toBe('wheat-flour')
  })

  it('keeps a qualifier that says WHICH product is meant', () => {
    expect(id('перець (болгарський)')).toBe('bell-pepper')
    expect(id('перець, болгарський')).toBe('bell-pepper')
    expect(id('перець (чилі)')).toBe('chili-pepper')
    expect(id('борошно (мигдальне)')).toBe('almond-flour')
    expect(id('масло (кокосове)')).toBe('coconut-oil')
    expect(id('молоко (кокосове)')).toBe('coconut-milk')
    expect(id('олія (кунжутна)')).toBe('sesame-oil')
    expect(id('pepper, bell')).toBe('bell-pepper')
    expect(id('butter, peanut')).toBe('peanut-butter')
    expect(id('milk, coconut')).toBe('coconut-milk')
    expect(id('oil, olive')).toBe('olive-oil')
    expect(id('flour, almond')).toBe('almond-flour')
  })

  it('never falls back to the first word when the qualifier is unknown', () => {
    expect(id('борошно (кокосове)')).toBeNull()
    expect(id('перець (чорний гострий)')).toBeNull()
    expect(id('молоко (кобиляче)')).toBeNull()
    expect(id('масло (арахісове горіхове)')).toBeNull()
    expect(id('milk, oat')).toBeNull()
    expect(id('sugar, brown')).toBe('brown-sugar')
    expect(id('сіль, перець')).toBeNull() // two products in one name
  })
})

describe('findProduct: cooked words', () => {
  it.each([
    ['рис, відварений', 'rice-cooked'],
    ['відварений рис', 'rice-cooked'],
    ['рис варений', 'rice-cooked'],
    ['рис (відварений)', 'rice-cooked'],
    ['boiled rice', 'rice-cooked'],
    ['cooked pasta', 'pasta-cooked'],
    ['макарони відварені', 'pasta-cooked'],
    ['спагеті відварені', 'pasta-cooked'],
    ['гречка (відварена)', 'buckwheat-cooked'],
    ['відварена гречка', 'buckwheat-cooked'],
    ['квасоля варена', 'canned-red-beans'],
    ['нут відварений', 'canned-chickpeas'],
    ['відварена картопля', 'potato-boiled'],
    ['креветки зварені', 'cooked-shrimp'],
    ['сочевиця відварена', 'lentils-cooked'],
    ['варена сочевиця', 'lentils-cooked'],
    ['cooked lentils', 'lentils-cooked'],
    ['вівсянка варена', 'oats-cooked'],
    ['пшоно відварене', 'millet-cooked'],
    ['кіноа відварена', 'quinoa-cooked'],
    ['cooked quinoa', 'quinoa-cooked'],
    ['булгур відварений', 'bulgur-cooked'],
    ['перловка відварена', 'pearl-barley-cooked'],
    ['горох відварений', 'split-peas-cooked'],
    ['бурий рис відварений', 'brown-rice-cooked'],
    ['мідії відварені', 'mussels-cooked'],
  ])('%s → %s (never the dry-weight row)', (name, expected) => {
    expect(id(name)).toBe(expected)
  })

  it('gives no match for a cooked dry-weight product that has no cooked row', () => {
    for (const n of ['маш відварений', 'варена соя', 'червона сочевиця відварена', 'варена пшенична крупа', 'cooked mung beans', 'boiled adzuki beans'])
      expect(id(n), n).toBeNull()
  })

  it('does not price fried rice as raw rice', () => {
    expect(id('смажений рис')).toBeNull()
    expect(id('fried rice')).toBeNull()
  })

  it('still reads cooked meat, vegetables and eggs as the raw row (only the state word is stripped)', () => {
    expect(id('відварене куряче філе')).toBe('chicken-breast')
    expect(id('куряче філе відварене')).toBe('chicken-breast')
    expect(id('морква відварена')).toBe('carrot')
    expect(id('буряк відварений')).toBe('beetroot')
    expect(id('яйця відварені')).toBe('egg')
    expect(id('відварене яйце')).toBe('egg')
    expect(id('яйце зварене')).toBe('egg')
    expect(id('смажена цибуля')).toBe('onion')
  })

  it('is not fooled by «варення» or «варенець»', () => {
    expect(id('варення')).toBe('jam')
    expect(id('варенець')).toBe('ryazhanka')
  })
})

describe('findProduct: red pepper', () => {
  it('«червоний перець» is the bell pepper, hot ground pepper keeps its own names', () => {
    for (const n of ['червоний перець', 'перець червоний', 'red pepper', 'red bell pepper']) expect(id(n), n).toBe('bell-pepper')
    for (const n of ['червоний мелений перець', 'кайєнський перець', 'cayenne', 'cayenne pepper', 'red pepper flakes'])
      expect(id(n), n).toBe('cayenne')
  })
})

describe('findProduct: fat percentage', () => {
  it('uses an exact alias for that percentage', () => {
    expect(id('сметана 10%')).toBe('sour-cream-light')
    expect(id('сметана 20%')).toBe('sour-cream')
    expect(id('вершки 33%')).toBe('heavy-cream')
    expect(id('молоко 1%')).toBe('milk-lowfat')
    expect(id('вершки 10%')).toBe('half-and-half')
    expect(id('йогурт 0%')).toBe('yogurt-skim')
    expect(id('кисломолочний сир 2%')).toBe('cottage-cheese-2')
  })

  it('otherwise picks the nearest row of the same family', () => {
    expect(id('вершки 35%')).toBe('heavy-cream')
    expect(id('вершки 20 %')).toBe('cream')
    expect(id('молоко 2,5%')).toBe('milk-2')
    expect(id('молоко 2,2%')).toBe('milk-2')
    expect(id('молоко 2,7%')).toBe('milk') // 3.25 % is nearer than 2 %
    expect(id('молоко 3,2 % жирності')).toBe('milk')
    expect(id('молоко 1,5%')).toBe('milk-lowfat')
    expect(id('вершки 12%')).toBe('half-and-half')
    expect(id('сир кисломолочний 2,5%')).toBe('cottage-cheese-2')
    expect(id('йогурт 1%')).toBe('yogurt-lowfat')
    expect(id('йогурт 3,5%')).toBe('yogurt')
    expect(id('майонез 21%')).toBe('light-mayonnaise')
    expect(id('молоко 0,5%')).toBe('skim-milk')
    expect(id('сир кисломолочний 0%')).toBe('cottage-cheese-lowfat')
    expect(id('сир кисломолочний 5%')).toBe('cottage-cheese')
    expect(id('сметана 12%')).toBe('sour-cream-light')
    expect(id('масло вершкове 82,5%')).toBe('butter')
  })

  it('gives no match when no row of the family is close to the percentage', () => {
    expect(id('вершки 15%')).toBeNull() // the rows are 11.5 % and 19 %
    expect(id('вершки 25%')).toBeNull()
    expect(id('сметана 30%')).toBeNull()
    expect(id('сметана 25%')).toBeNull()
    expect(id('сир кисломолочний 9%')).toBeNull()
    expect(id('йогурт 6%')).toBeNull()
    expect(id('майонез 50%')).toBeNull()
    expect(id('масло вершкове 72,5%')).toBeNull()
    expect(id('кефір 3,2%')).toBeNull()
  })

  it('ignores a percentage on products that have no fat variants', () => {
    expect(id('оцет 9%')).toBe('vinegar')
    expect(id('шоколад чорний 70%')).toBe('dark-chocolate')
  })

  it('knows the low-fat rows by name', () => {
    expect(id('сир кисломолочний нежирний')).toBe('cottage-cheese-lowfat')
    expect(id('нежирний сир кисломолочний')).toBe('cottage-cheese-lowfat')
    expect(id('творог знежирений')).toBe('cottage-cheese-lowfat')
    expect(id('нежирна сметана')).toBe('sour-cream-light')
    expect(id('знежирене молоко')).toBe('skim-milk')
  })
})

describe('findProduct: state words, hyphens, to taste', () => {
  it.each([
    ['куркума мелена', 'turmeric'],
    ['гвоздика мелена', 'cloves'],
    ['кмин мелений', 'caraway'],
    ['вода гаряча', 'water'],
    ['гаряче молоко', 'milk'],
    ['молоко кімнатної температури', 'milk'],
    ['сіль крупна', 'salt'],
    ['масло вершкове розтоплене', 'butter'],
    ['масло вершкове м\'яке', 'butter'],
    ['борошно просіяне', 'wheat-flour'],
    ['борошно пшеничне в/г', 'wheat-flour'],
    ['борошно пшеничне вищий ґатунок', 'wheat-flour'],
    ['цукор пісок', 'sugar'],
    ['цукор-пісок', 'sugar'],
    ['сіль за смаком', 'salt'],
    ['перець чорний мелений за смаком', 'black-pepper'],
    ['salt to taste', 'salt'],
    ['melted butter', 'butter'],
    ['sifted flour', 'wheat-flour'],
  ])('%s → %s', (name, expected) => {
    expect(id(name)).toBe(expected)
  })

  it('still keeps «мелений» where it names the product', () => {
    expect(id('мелений імбир')).toBe('ground-ginger')
    expect(id('імбир мелений')).toBe('ground-ginger')
    expect(id('мелений мигдаль')).toBe('almond-flour')
  })

  it('treats a hyphen as a space in the stem key', () => {
    expect(stemKey('цукор-пісок')).toBe(stemKey('цукор пісок'))
  })
})

describe('findProduct: added aliases', () => {
  it.each([
    ['рис басматі', 'rice'],
    ['рис жасмин', 'rice'],
    ['рис арборіо', 'round-rice'],
    ['помідори черрі', 'cherry-tomato'],
    ['лимонного соку', 'lemon-juice'],
    ['рапсова олія', 'canola-oil'],
    ['кокосове масло', 'coconut-oil'],
    ['cornflour', 'cornstarch'],
    ['bread flour', 'wheat-flour'],
    ['cake flour', 'wheat-flour'],
    ['sweetcorn', 'corn'],
    ['chilies', 'chili-pepper'],
    ['fresh coriander', 'cilantro'],
    ['вешенки', 'oyster-mushrooms'],
    ['семга', 'salmon'],
    ['шиїтаке', 'shiitake'],
    ['чилі мелений', 'chili-powder'],
    ['кумин', 'cumin'],
    ['зіра', 'cumin'],
    ['гашена сода', 'baking-soda'],
    ['оливки чорні', 'black-olives'],
    ['маслини', 'black-olives'],
  ])('%s → %s', (name, expected) => {
    expect(id(name)).toBe(expected)
  })

  it('has the corrected main names', () => {
    expect(productById('chili-powder')).toMatchObject({ uk: 'чилі мелений' })
    expect(productById('shiitake')).toMatchObject({ uk: 'шиїтаке' })
    expect(productById('cumin')).toMatchObject({ uk: 'зіра' })
    expect(productById('cayenne')).toMatchObject({ uk: 'кайєнський перець' })
  })
})

describe('findProduct: wrong aliases are gone, unavailable products stay unmatched', () => {
  it('does not map porridge, dumplings, bread rings or soft cheese to something else', () => {
    for (const n of ['кукурудзяна каша', 'мамалига', 'полента', 'пельмені', 'сушка', "м'який сир", 'сир м\'який', 'dumplings'])
      expect(id(n), n).toBeNull()
  })

  it('does not guess for products the table does not have', () => {
    for (const n of [
      'маскарпоне', 'лимонна кислота', 'опеньки', 'mascarpone', 'гуньба', 'сир', 'фарш', 'coriander',
      'кокосове борошно', 'молоко топлене', 'білі гриби', 'курка ціла', 'чорна редька', 'шпроти', 'аджика', 'квас',
    ])
      expect(id(n), n).toBeNull()
  })

  it('finds the products added later instead of leaving them unmatched', () => {
    for (const [n, expected] of [
      ['сулугуні', 'suluguni'], ['агар-агар', 'agar'], ['крабові палички', 'crab-sticks'], ['шалот', 'shallot'],
      ['shallot', 'shallot'], ['half and half', 'half-and-half'], ['олія гірчична', 'mustard-oil'],
      ['сироватка', 'whey'], ['окорочка', 'chicken-leg'], ['пекінської капусти', 'napa-cabbage'],
      ['горбуші', 'pink-salmon'], ['мівіна', 'instant-noodles'], ['кропиву', 'nettle'], ['бурячиння', 'beet-greens'],
    ])
      expect(id(n), n).toBe(expected)
  })
})
