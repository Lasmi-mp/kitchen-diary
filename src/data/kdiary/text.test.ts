import { describe, expect, it } from 'vitest'
import type { Unit } from '../model'
import { recipeToText, type RecipeTextOptions } from './index'
import { borshch, recipe } from './test-kit'

const UNIT: Record<Unit, string> = {
  g: 'г', kg: 'кг', ml: 'мл', l: 'л', tsp: 'ч. л.', tbsp: 'ст. л.', cup: 'склянка', pcs: 'шт.',
  clove: 'зубчик', pinch: 'дрібка', handful: 'жменя', taste: 'за смаком',
}

const options = (categoryNames: string[] = []): RecipeTextOptions => ({
  categoryNames,
  labels: {
    ingredients: 'Інгредієнти',
    method: 'Як готувати',
    servings: (n) => `${n} порцій`,
    minutes: (n) => `${n} хв`,
  },
  formatAmount: (amount, unit) => (amount === null ? UNIT[unit] : `${String(amount).replace('.', ',')} ${UNIT[unit]}`),
})

describe('recipeToText', () => {
  it('writes the full recipe', () => {
    expect(recipeToText(borshch(), options(['Супи']))).toBe(
      [
        'Борщ бабусі 🍲 «з пампушками»',
        'Супи · 6 порцій · 150 хв',
        '',
        'Інгредієнти:',
        '• Буряк — 2 шт.',
        '• Сіль — за смаком',
        '',
        'Пампушки:',
        '• Борошно — 250 г',
        '• Часник — 3 зубчик',
        '',
        'Як готувати:',
        '',
        'Бульйон',
        '',
        'Варити дві години 😋',
        '[Ось так]',
        '1. Нарізати буряк',
        '2. Засмажити',
        '☑ Купити сметану',
        'Джерело (https://example.com/borshch)',
      ].join('\n'),
    )
  })

  it('a bare title stays a bare title', () => {
    expect(recipeToText(recipe({ id: 'x', title: '  Чай  ' }), options())).toBe('Чай')
  })

  it('nested lists, task items, breaks, quotes and rules; no trailing spaces', () => {
    const r = recipe({
      id: 'n',
      title: 'Тісто',
      ingredients: [{ name: 'Яйце', amount: 0.5, unit: 'pcs' }, { name: '  ', amount: 1, unit: 'g' }],
      content: {
        type: 'doc',
        content: [
          {
            type: 'bulletList',
            content: [
              {
                type: 'listItem',
                content: [
                  { type: 'paragraph', content: [{ type: 'text', text: 'Змішати   ' }] },
                  {
                    type: 'orderedList',
                    attrs: { start: 3, type: null },
                    content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'борошно' }] }] }],
                  },
                ],
              },
            ],
          },
          {
            type: 'taskList',
            content: [{ type: 'taskItem', attrs: { checked: false }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'духовка' }] }] }],
          },
          { type: 'paragraph', content: [{ type: 'text', text: 'рядок' }, { type: 'hardBreak' }, { type: 'text', text: 'ще' }] },
          { type: 'blockquote', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'порада' }] }] },
          { type: 'horizontalRule' },
          { type: 'paragraph' },
          { type: 'paragraph' },
          { type: 'paragraph' },
          { type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: 'Подача' }] },
          { type: 'paragraph', content: [{ type: 'text', text: 'https://a.example', marks: [{ type: 'link', attrs: { href: 'https://a.example' } }] }] },
        ],
      },
    })
    const text = recipeToText(r, options())
    expect(text).toBe(
      [
        'Тісто',
        '',
        'Інгредієнти:',
        '• Яйце — 0,5 шт.',
        '',
        'Як готувати:',
        '• Змішати',
        '  3. борошно',
        '☐ духовка',
        'рядок',
        'ще',
        '> порада',
        '———',
        '',
        'Подача',
        '',
        'https://a.example',
      ].join('\n'),
    )
    expect(text.split('\n').every((line) => line === line.trimEnd())).toBe(true)
  })
})
