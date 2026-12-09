import { setLang } from '../../i18n'
import { readPastedRecipe, recipeLink, recipeText } from '../backup'
import type { Recipe } from '../model'
import { normalizeRecipe } from '../normalize'
import { KdiaryError } from './format'
import { RecipeLinkError } from './link'

const p = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] })

const pie = (): Recipe =>
  normalizeRecipe({
    id: 'pie',
    title: 'Potato pie',
    servings: 6,
    minutes: 95,
    ingredients: [
      { name: 'Egg', amount: 2, unit: 'pcs' },
      { name: 'Salt', amount: null, unit: 'taste' },
      { name: 'Flour', amount: 500, unit: 'g', group: 'Dough' },
      { name: 'Water', amount: 0.25, unit: 'l', group: 'Dough' },
      { name: 'Potato', amount: 1.5, unit: 'kg', group: 'Filling' },
      { name: 'Oil', amount: 2, unit: 'tbsp', group: 'Filling' },
    ],
    content: {
      type: 'doc',
      content: [
        p('Knead the dough.'),
        { type: 'orderedList', content: [{ type: 'listItem', content: [p('Boil the potatoes')] }, { type: 'listItem', content: [p('Mash them')] }] },
        { type: 'bulletList', content: [{ type: 'listItem', content: [p('Butter helps')] }] },
        p('Bake for an hour.'),
      ],
    },
  }) as Recipe

const shape = (recipe: Recipe) => ({
  title: recipe.title,
  servings: recipe.servings,
  minutes: recipe.minutes,
  ingredients: recipe.ingredients.map((item) => [item.name, item.amount, item.unit, item.group ?? null]),
  blocks: (recipe.content.content ?? []).map((node) => node.type),
  text: recipe.plainText,
})

afterEach(() => setLang('en'))

describe('a recipe pasted as text', () => {
  test.each(['en', 'uk'] as const)('what "Share as text" gives comes back as the same recipe (%s)', (lang) => {
    setLang(lang)
    const text = recipeText(pie())
    // Read in the other language too: the words of both are known.
    for (const reader of ['en', 'uk'] as const) {
      setLang(reader)
      const read = readPastedRecipe(text)
      expect(read.from).toBe('text')
      expect(read.parsed.kind).toBe('recipe')
      expect(shape(read.parsed.recipes[0])).toEqual(shape(pie()))
    }
  })

  test('categories of the line under the name are offered by name', () => {
    const read = readPastedRecipe('Borshch\nSoups, Dinner · serves 4 · 1 h 30 min\n\nIngredients:\n• Beet — 2 pcs')
    expect(read.parsed.shared?.categoryNames).toEqual(['Soups', 'Dinner'])
    expect(read.parsed.recipes[0].minutes).toBe(90)
    expect(read.parsed.recipes[0].servings).toBe(4)
  })

  test('a recipe typed by hand: dashes for bullets, an amount that cannot be read stays in the name', () => {
    const read = readPastedRecipe(
      ['Млинці', '', 'Інгредієнти:', '- Молоко - 0,5 л', '- борошно — 2 склянки', '- яйця 3 шт', 'Як готувати', 'Змішати все.', 'Смажити.'].join('\n'),
    ).parsed.recipes[0]
    expect(read.title).toBe('Млинці')
    expect(read.ingredients.map((item) => [item.name, item.amount, item.unit])).toEqual([
      ['Молоко', 0.5, 'l'],
      ['борошно — 2 склянки', null, 'g'],
      ['яйця 3 шт', null, 'g'],
    ])
    expect(read.plainText).toContain('Змішати все.')
    expect(read.plainText).toContain('Смажити.')
  })

  test('text without headings becomes a recipe with the first line as its name and the rest as the method', () => {
    const read = readPastedRecipe('Tea\nBoil water.\nPour it over the leaves.').parsed.recipes[0]
    expect(read.title).toBe('Tea')
    expect(read.ingredients).toEqual([])
    expect((read.content.content ?? []).map((node) => node.type)).toEqual(['paragraph', 'paragraph'])
  })

  test('a recipe link inside the text wins: the recipe comes from the link', () => {
    const link = recipeLink(pie(), '', 'https://example.test/kitchen-diary/')
    if (!link.ok) throw new Error('the link is too long')
    const read = readPastedRecipe(`Look at this recipe: ${link.url} (sent from my phone)`)
    expect(read.from).toBe('link')
    expect(read.parsed.recipes[0].title).toBe('Potato pie')
  })

  test('a cut link and an empty text are refused, nothing is guessed', () => {
    expect(() => readPastedRecipe('https://example.test/kitchen-diary/#/s/v1.AAAA')).toThrow(RecipeLinkError)
    expect(() => readPastedRecipe('   \n  ')).toThrow(KdiaryError)
    expect(() => readPastedRecipe('x'.repeat(200_001))).toThrow(KdiaryError)
  })

  test('the pasted recipe carries nothing personal and no pictures', () => {
    const recipe = readPastedRecipe('Tea\n\nMethod:\nBoil water.').parsed.recipes[0]
    expect(recipe.favorite).toBe(false)
    expect(recipe.imageIds).toEqual([])
    expect(recipe.coverImageId).toBeNull()
  })
})
