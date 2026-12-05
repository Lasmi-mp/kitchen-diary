import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { setLang } from '../i18n'
import { allCategories, findRecipe, readSetting, saveRecipe, setLibrary, writeSetting } from '../data/library'
import { SAMPLE_CATEGORIES } from '../data/sample'
import { CategoriesScreen, categoryHref, firstGraphemes } from './CategoriesScreen'

const names = () => allCategories().map((item) => item.name)
const row = (name: string) => screen.getByRole('link', { name: new RegExp(`^${name}:`) }).closest('li') as HTMLElement

beforeEach(async () => {
  localStorage.clear()
  act(() => setLang('en'))
  setLibrary([], SAMPLE_CATEGORIES.slice(0, 3))
  await act(async () => {
    await writeSetting('customProducts', undefined)
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  setLibrary([], [])
})

test('every category with its emoji, name and number of recipes, linking to the filtered list', () => {
  const [first, second] = SAMPLE_CATEGORIES
  act(() => {
    saveRecipe({ id: 'a', title: 'A', categoryIds: [first.id, second.id] })
    saveRecipe({ id: 'b', title: 'B', categoryIds: [first.id] })
    saveRecipe({ id: 'c', title: 'C', categoryIds: [] })
  })
  render(<CategoriesScreen />)
  expect(screen.getByRole('heading', { level: 1, name: 'Categories' })).toBeInTheDocument()
  const link = screen.getByRole('link', { name: `${first.name}: 2 recipes` })
  expect(link).toHaveAttribute('href', categoryHref(first.id))
  expect(link.getAttribute('href')).toBe(`#/?c=${first.id}`)
  expect(screen.getByRole('link', { name: `${second.name}: 1 recipes` })).toBeInTheDocument()
  // Recipes without a category have a row of their own, not editable.
  const none = screen.getByRole('link', { name: 'No category: 1 recipes' })
  expect(none).toHaveAttribute('href', '#/?c=none')
  expect(within(none.closest('li') as HTMLElement).queryByRole('button')).not.toBeInTheDocument()
})

test('no "No category" row when every recipe has one', () => {
  act(() => {
    saveRecipe({ id: 'a', title: 'A', categoryIds: [SAMPLE_CATEGORIES[0].id] })
  })
  render(<CategoriesScreen />)
  expect(screen.queryByRole('link', { name: /^No category/ })).not.toBeInTheDocument()
})

test('add: name and emoji; an empty or taken name is explained', () => {
  render(<CategoriesScreen />)
  const form = screen.getByRole('region', { name: 'New category' })
  const name = within(form).getByLabelText('Name')
  fireEvent.click(within(form).getByRole('button', { name: 'Add category' }))
  expect(within(form).getByRole('alert')).toHaveTextContent('Give the category a name.')
  expect(name).toHaveFocus()

  fireEvent.change(name, { target: { value: SAMPLE_CATEGORIES[0].name.toUpperCase() } })
  fireEvent.click(within(form).getByRole('button', { name: 'Add category' }))
  expect(within(form).getByRole('alert')).toHaveTextContent('There is already a category with this name.')

  fireEvent.change(name, { target: { value: '  Pancakes ' } })
  const pick = within(form).getByRole('group', { name: 'Choose an emoji' })
  const emoji = within(pick).getAllByRole('button')[1]
  fireEvent.click(emoji)
  expect(emoji).toHaveAttribute('aria-pressed', 'true')
  expect(within(form).getByLabelText('Emoji (optional)')).toHaveValue(emoji.textContent)
  fireEvent.click(within(form).getByRole('button', { name: 'Add category' }))
  expect(allCategories().at(-1)).toMatchObject({ name: 'Pancakes', emoji: emoji.textContent })
  expect(screen.getByRole('status')).toHaveTextContent('Category “Pancakes” added.')
  expect(name).toHaveValue('')
  expect(screen.getByRole('link', { name: 'Pancakes: 0 recipes' })).toBeInTheDocument()
})

test('rename and change the emoji; a name another category has is refused', () => {
  const [first, second] = SAMPLE_CATEGORIES
  render(<CategoriesScreen />)
  fireEvent.click(screen.getByRole('button', { name: `Edit category: ${first.name}` }))
  const item = screen.getByRole('button', { name: 'Save' }).closest('li') as HTMLElement
  const name = within(item).getByLabelText('Name')
  expect(name).toHaveValue(first.name)
  fireEvent.change(name, { target: { value: second.name } })
  fireEvent.click(within(item).getByRole('button', { name: 'Save' }))
  expect(within(item).getByRole('alert')).toHaveTextContent('There is already a category with this name.')

  fireEvent.change(name, { target: { value: 'Mornings' } })
  fireEvent.change(within(item).getByLabelText('Emoji (optional)'), { target: { value: '🌅' } })
  fireEvent.click(within(item).getByRole('button', { name: 'Save' }))
  expect(allCategories()[0]).toMatchObject({ id: first.id, name: 'Mornings', emoji: '🌅' })
  expect(screen.getByRole('link', { name: 'Mornings: 0 recipes' })).toBeInTheDocument()

  // Cancel leaves it as it was.
  fireEvent.click(screen.getByRole('button', { name: 'Edit category: Mornings' }))
  fireEvent.change(screen.getByLabelText('Name', { selector: 'li input' }), { target: { value: 'X' } })
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(names()[0]).toBe('Mornings')
})

test('move up and down', () => {
  const [a, b, c] = SAMPLE_CATEGORIES.map((item) => item.name)
  render(<CategoriesScreen />)
  expect(screen.getByRole('button', { name: `Move up: ${a}` })).toBeDisabled()
  expect(screen.getByRole('button', { name: `Move down: ${c}` })).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: `Move down: ${a}` }))
  expect(names()).toEqual([b, a, c])
  fireEvent.click(screen.getByRole('button', { name: `Move up: ${c}` }))
  expect(names()).toEqual([b, c, a])
  expect(screen.getAllByRole('link').map((link) => link.textContent)).toEqual([
    expect.stringContaining(b),
    expect.stringContaining(c),
    expect.stringContaining(a),
  ])
})

test('delete asks first, saying the recipes stay; they just lose the category', () => {
  const [first, second] = SAMPLE_CATEGORIES
  act(() => {
    saveRecipe({ id: 'a', title: 'A', categoryIds: [first.id, second.id] })
  })
  render(<CategoriesScreen />)
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false)
  fireEvent.click(within(row(first.name)).getByRole('button', { name: `Delete category: ${first.name}` }))
  expect(confirm).toHaveBeenCalledWith(
    `Delete the category “${first.name}”? Its recipes (1) stay in the diary, they just lose this category.`,
  )
  expect(names()).toContain(first.name)

  confirm.mockReturnValueOnce(true)
  fireEvent.click(screen.getByRole('button', { name: `Delete category: ${first.name}` }))
  expect(names()).not.toContain(first.name)
  expect(findRecipe('a')?.categoryIds).toEqual([second.id])
})

test('Ukrainian texts', () => {
  act(() => setLang('uk'))
  act(() => {
    saveRecipe({ id: 'c', title: 'C', categoryIds: [] })
  })
  render(<CategoriesScreen />)
  expect(screen.getByRole('heading', { level: 1, name: 'Категорії' })).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Без категорії: рецептів — 1' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Додати категорію' })).toBeInTheDocument()
})

describe('my products', () => {
  test('add, change and remove own products', async () => {
    render(<CategoriesScreen />)
    const section = screen.getByRole('region', { name: 'My products' })
    expect(section).toHaveTextContent('No products of your own yet.')
    fireEvent.click(within(section).getByRole('button', { name: '+ Add a product' }))
    const form = within(section).getByRole('group', { name: 'Add a product' })
    fireEvent.change(within(form).getByLabelText('Product name'), { target: { value: 'Granola' } })
    fireEvent.change(within(form).getByLabelText('kcal per 100 g'), { target: { value: '450' } })
    fireEvent.change(within(form).getByLabelText('Weight of one piece, g (optional)'), { target: { value: 'many' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Save product' }))
    expect(within(form).getByText('Enter a number or leave the field empty.')).toBeInTheDocument()
    fireEvent.change(within(form).getByLabelText('Weight of one piece, g (optional)'), { target: { value: '30' } })
    await act(async () => {
      fireEvent.click(within(form).getByRole('button', { name: 'Save product' }))
    })
    expect(section).toHaveTextContent('Granola450 kcal per 100 g')
    const [saved] = readSetting<{ id: string }[]>('customProducts', [])
    expect(saved).toMatchObject({ name: 'Granola', kcal: 450, gPerPiece: 30 })

    fireEvent.click(within(section).getByRole('button', { name: 'Edit product: Granola' }))
    const edit = within(section).getByRole('group', { name: 'Edit product: Granola' })
    fireEvent.change(within(edit).getByLabelText('kcal per 100 g'), { target: { value: '400' } })
    await act(async () => {
      fireEvent.click(within(edit).getByRole('button', { name: 'Save product' }))
    })
    expect(readSetting('customProducts', [])).toEqual([{ id: saved.id, name: 'Granola', kcal: 400, gPerPiece: 30 }])

    vi.spyOn(window, 'confirm').mockReturnValue(true)
    await act(async () => {
      fireEvent.click(within(section).getByRole('button', { name: 'Remove product: Granola' }))
    })
    expect(readSetting('customProducts', [])).toEqual([])
    expect(section).toHaveTextContent('No products of your own yet.')
  })
})

test('the focus stays on the row after a move to the end and after closing the edit form', () => {
  const [a, b, c] = SAMPLE_CATEGORIES.map((item) => item.name)
  render(<CategoriesScreen />)
  const up = screen.getByRole('button', { name: `Move up: ${b}` })
  up.focus()
  fireEvent.click(up)
  // Now first: "up" is disabled, so the focus goes to "down" of the same category.
  expect(screen.getByRole('button', { name: `Move up: ${b}` })).toBeDisabled()
  expect(screen.getByRole('button', { name: `Move down: ${b}` })).toHaveFocus()
  fireEvent.click(screen.getByRole('button', { name: `Move down: ${b}` }))
  expect(screen.getByRole('button', { name: `Move down: ${b}` })).toHaveFocus()
  expect(names()).toEqual([a, b, c])

  fireEvent.click(screen.getByRole('button', { name: `Edit category: ${c}` }))
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(screen.getByRole('button', { name: `Edit category: ${c}` })).toHaveFocus()
  fireEvent.click(screen.getByRole('button', { name: `Edit category: ${c}` }))
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  expect(screen.getByRole('button', { name: `Edit category: ${c}` })).toHaveFocus()
})

test('the emoji field keeps one emoji, however many code points it has', () => {
  expect(firstGraphemes('👨‍👩‍👧‍👦🍲')).toBe('👨‍👩‍👧‍👦')
  expect(firstGraphemes('🇺🇦x')).toBe('🇺🇦')
  expect(firstGraphemes('👍🏽')).toBe('👍🏽')
  render(<CategoriesScreen />)
  const field = within(screen.getByRole('region', { name: 'New category' })).getByLabelText('Emoji (optional)')
  fireEvent.change(field, { target: { value: '🧑‍🍳🍰' } })
  expect(field).toHaveValue('🧑‍🍳')
})

test('the fallback without Intl.Segmenter keeps joined emoji together too', () => {
  // As in browsers without Intl.Segmenter.
  vi.stubGlobal('Intl', { ...Intl, Segmenter: undefined })
  try {
    expect(firstGraphemes('👨‍👩‍👧‍👦🍲')).toBe('👨‍👩‍👧‍👦')
    expect(firstGraphemes('🇺🇦🇵🇱')).toBe('🇺🇦')
    expect(firstGraphemes('👍🏽!')).toBe('👍🏽')
    expect(firstGraphemes('❤️x')).toBe('❤️')
  } finally {
    vi.unstubAllGlobals()
  }
})
