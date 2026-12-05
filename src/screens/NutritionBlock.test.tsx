import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { IngredientList } from './IngredientList'
import { normalizeRecipe } from '../data/normalize'
import { readSetting, writeSetting } from '../data/library'
import { setLang } from '../i18n'
import type { Ingredient, Recipe } from '../data/model'

function recipe(ingredients: Ingredient[], servings: number | null = 4): Recipe {
  const made = normalizeRecipe({ id: 'r1', title: 'Pancakes', ingredients, servings })
  if (!made) throw new Error('the test recipe is invalid')
  return made
}

const show = (r: Recipe) => render(<IngredientList recipe={r} heading={(label) => <h2>{label}</h2>} />)
const block = () => screen.getByRole('region', { name: 'Calories' })

beforeEach(async () => {
  localStorage.clear()
  act(() => setLang('en'))
  await act(async () => {
    await writeSetting('customProducts', undefined)
  })
})

test('whole dish and one serving, with protein, fat and carbs; values marked as approximate', () => {
  show(recipe([
    { name: 'Wheat flour', amount: 200, unit: 'g' },
    { name: 'Egg', amount: 2, unit: 'pcs' },
    { name: 'Salt', amount: null, unit: 'taste' },
  ]))
  const region = block()
  expect(within(region).getByRole('heading', { name: 'Calories' })).toBeInTheDocument()
  expect(region).toHaveTextContent('Whole dish871 kcal')
  expect(region).toHaveTextContent('Per serving218 kcal')
  expect(region).toHaveTextContent('protein 33 g · fat 11 g · carbs 153 g')
  expect(region).toHaveTextContent('protein 8.3 g · fat 2.9 g · carbs 38 g')
  // Salt to taste does not make the result partial.
  expect(region).not.toHaveTextContent('partly calculated')
  expect(region).toHaveTextContent('Approximate values')
})

test('Ukrainian texts', () => {
  act(() => setLang('uk'))
  show(recipe([{ name: 'борошно', amount: 100, unit: 'g' }], null))
  const region = screen.getByRole('region', { name: 'Калорійність' })
  expect(region).toHaveTextContent('Уся страва364 ккал')
  expect(region).not.toHaveTextContent('Порція')
})

test('nothing is shown when there is nothing to count or to name', () => {
  show(recipe([{ name: 'Salt', amount: null, unit: 'taste' }]))
  expect(screen.queryByRole('region', { name: 'Calories' })).not.toBeInTheDocument()
})

test('nothing counted yet: the list of what is missing is still there, with "Add my product"', () => {
  show(recipe([{ name: 'Dragon jam', amount: 100, unit: 'g' }]))
  const region = block()
  expect(region).not.toHaveTextContent('Whole dish')
  expect(region).not.toHaveTextContent('partly calculated')
  expect(region).toHaveTextContent('Dragon jam — not in the dictionary')
  expect(within(region).getByRole('button', { name: 'Add my product: Dragon jam' })).toBeInTheDocument()
  expect(region).toHaveTextContent('Approximate values')
})

test('two rows with the same unknown name open one form; saving returns the focus to the heading', async () => {
  show(recipe([
    { name: 'Dragon jam', amount: 100, unit: 'g' },
    { name: 'Dragon jam', amount: 50, unit: 'g' },
  ]))
  const [first] = within(block()).getAllByRole('button', { name: 'Add my product: Dragon jam' })
  fireEvent.click(first)
  expect(within(block()).getAllByRole('group', { name: 'Add a product' })).toHaveLength(1)
  const form = within(block()).getByRole('group', { name: 'Add a product' })
  fireEvent.change(within(form).getByLabelText('kcal per 100 g'), { target: { value: '200' } })
  await act(async () => {
    fireEvent.click(within(form).getByRole('button', { name: 'Save product' }))
  })
  expect(within(block()).getByRole('heading', { name: 'Calories' }).parentElement).toHaveFocus()
  expect(block()).toHaveTextContent('Whole dish300 kcal')
})

test('the product form: a double Enter makes one product; decimal comma; refused values', async () => {
  show(recipe([{ name: 'Dragon jam', amount: 100, unit: 'g' }]))
  fireEvent.click(screen.getByRole('button', { name: 'Add my product: Dragon jam' }))
  const form = screen.getByRole('group', { name: 'Add a product' })
  const kcal = within(form).getByLabelText('kcal per 100 g')
  fireEvent.change(kcal, { target: { value: '901' } })
  fireEvent.keyDown(kcal, { key: 'Enter' })
  expect(form).toHaveTextContent('Enter the calories per 100 g (0–900).')
  fireEvent.change(kcal, { target: { value: '250,5' } })
  fireEvent.change(within(form).getByLabelText('Fat, g (optional)'), { target: { value: '120' } })
  fireEvent.keyDown(kcal, { key: 'Enter' })
  expect(form).toHaveTextContent('Enter a number or leave the field empty.')
  expect(within(form).getByLabelText('Fat, g (optional)')).toHaveFocus()
  fireEvent.change(within(form).getByLabelText('Fat, g (optional)'), { target: { value: '0,5' } })
  fireEvent.change(within(form).getByLabelText('Product name'), { target: { value: '  ' } })
  fireEvent.keyDown(kcal, { key: 'Enter' })
  expect(form).toHaveTextContent('Give the product a name.')
  fireEvent.change(within(form).getByLabelText('Product name'), { target: { value: 'Dragon jam' } })
  await act(async () => {
    fireEvent.keyDown(kcal, { key: 'Enter' })
    fireEvent.keyDown(kcal, { key: 'Enter' })
  })
  expect(readSetting('customProducts', [])).toEqual([
    { id: expect.stringMatching(/^custom-/), name: 'Dragon jam', kcal: 250.5, fat: 0.5 },
  ])
})

test('partly calculated: names what was not counted and why', () => {
  show(recipe([
    { name: 'Wheat flour', amount: 200, unit: 'g' },
    { name: 'Dragon jam', amount: 100, unit: 'g' },
    { name: 'Sugar', amount: null, unit: 'pinch' },
    { name: 'Salt', amount: null, unit: 'taste' },
  ]))
  const region = block()
  expect(region).toHaveTextContent('partly calculated')
  const missing = within(region).getAllByRole('listitem').map((item) => item.textContent)
  expect(missing).toEqual([
    expect.stringContaining('Dragon jam — not in the dictionary'),
    expect.stringContaining('Sugar — no amount'),
  ])
})

test('an own product added from the "not counted" list is counted at once', async () => {
  show(recipe([
    { name: 'Wheat flour', amount: 100, unit: 'g' },
    { name: 'Dragon jam', amount: 100, unit: 'g' },
  ], null))
  fireEvent.click(screen.getByRole('button', { name: 'Add my product: Dragon jam' }))
  const form = screen.getByRole('group', { name: 'Add a product' })
  expect(within(form).getByLabelText('Product name')).toHaveValue('Dragon jam')
  fireEvent.click(within(form).getByRole('button', { name: 'Save product' }))
  expect(within(form).getByText('Enter the calories per 100 g (0–900).')).toBeInTheDocument()
  expect(within(form).getByLabelText('kcal per 100 g')).toHaveFocus()
  fireEvent.change(within(form).getByLabelText('kcal per 100 g'), { target: { value: '250' } })
  fireEvent.change(within(form).getByLabelText('Carbs, g (optional)'), { target: { value: '60,5' } })
  await act(async () => {
    fireEvent.click(within(form).getByRole('button', { name: 'Save product' }))
  })
  expect(readSetting('customProducts', [])).toEqual([
    { id: expect.stringMatching(/^custom-/), name: 'Dragon jam', kcal: 250, carbs: 60.5 },
  ])
  expect(block()).not.toHaveTextContent('partly calculated')
  expect(block()).toHaveTextContent('Whole dish614 kcal')
})

test('follows the recalculation: the dish scales, one serving stays one serving', () => {
  show(recipe([{ name: 'Wheat flour', amount: 200, unit: 'g' }], 2))
  expect(block()).toHaveTextContent('Whole dish728 kcal')
  expect(block()).toHaveTextContent('Per serving364 kcal')
  fireEvent.click(screen.getByRole('button', { name: 'Recalculate' }))
  fireEvent.change(screen.getByRole('textbox', { name: 'Amount: Wheat flour' }), { target: { value: '400' } })
  expect(block()).toHaveTextContent('Whole dish1,456 kcal')
  expect(block()).toHaveTextContent('Per serving364 kcal')
  fireEvent.click(screen.getByRole('button', { name: 'As in the recipe' }))
  expect(block()).toHaveTextContent('Whole dish728 kcal')
})
