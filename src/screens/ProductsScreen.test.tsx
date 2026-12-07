import 'fake-indexeddb/auto'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { setLang } from '../i18n'
import { readSetting, setLibrary, writeSetting } from '../data/library'
import { ProductsScreen } from './ProductsScreen'
import { readCalc } from './CalorieCalc'

beforeEach(async () => {
  localStorage.clear()
  sessionStorage.clear()
  act(() => setLang('en'))
  setLibrary([], [])
  await act(async () => {
    await writeSetting('customProducts', undefined)
  })
})

const openPage = (name: string) => fireEvent.click(screen.getByRole('tab', { name }))

test('the table opens first, without any recipe', () => {
  render(<ProductsScreen />)
  expect(screen.getByRole('heading', { level: 1, name: 'Products and calories' })).toBeInTheDocument()
  expect(screen.getByRole('tab', { name: 'All products' })).toHaveAttribute('aria-selected', 'true')
  expect(screen.getByRole('heading', { name: 'Calories of products' })).toBeInTheDocument()
  expect(screen.getByText('Carrot')).toBeInTheDocument()
  // A table for reading: its rows are not buttons.
  expect(screen.queryByRole('button', { name: /^Carrot/ })).not.toBeInTheDocument()
})

describe('calorie calculator', () => {
  const addProduct = (search: string, name: RegExp) => {
    fireEvent.click(screen.getByRole('button', { name: '+ Add a product' }))
    const dialog = screen.getByRole('dialog', { name: 'Choose a product' })
    fireEvent.change(within(dialog).getByLabelText('Find a product'), { target: { value: search } })
    fireEvent.click(within(dialog).getByRole('button', { name }))
  }

  test('adds products from the list and counts the set, per 100 g and per serving', () => {
    render(<ProductsScreen />)
    openPage('Count calories')
    addProduct('carrot', /^Carrot\s*41/)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Amount: Carrot')).toHaveFocus()
    expect(screen.getByText('enter the amount')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Amount: Carrot'), { target: { value: '200' } })
    addProduct('sunflower oil', /^Sunflower oil\s*884/)
    fireEvent.change(screen.getByLabelText('Amount: Sunflower oil'), { target: { value: '10' } })

    // carrot 41 kcal and oil 884 kcal per 100 g: 82 + 88.4
    const result = screen.getByText('All together').closest('dl')!
    expect(within(result).getByText('170 kcal')).toBeInTheDocument()
    expect(within(result).getByText('210 g')).toBeInTheDocument()
    expect(within(result).getByText('Per 100 g of products')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('Weight of the finished dish, g'), { target: { value: '170,4' } })
    expect(within(result).getByText('Per 100 g of the dish').nextSibling).toHaveTextContent('100 kcal')
    fireEvent.change(screen.getByLabelText('Servings'), { target: { value: '2' } })
    expect(within(result).getByText('Per serving').nextSibling).toHaveTextContent('85 kcal')

    // The list is remembered on this device and can be cleared.
    expect(readCalc().rows.map((row) => row.name)).toEqual(['Carrot', 'Sunflower oil'])
    fireEvent.click(screen.getByRole('button', { name: 'Remove: Carrot' }))
    expect(within(result).getByText('88 kcal')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Clear the list' }))
    expect(screen.queryByText('All together')).not.toBeInTheDocument()
    expect(readCalc().rows).toEqual([])
  })

  test('survives rubbish in the storage', () => {
    localStorage.setItem('kd.calc', '{"rows":[{"name":7},{"name":"carrot","amount":"5","unit":"taste"}],"weight":4}')
    expect(readCalc()).toEqual({ rows: [{ key: 1, name: 'carrot', amount: '5', unit: 'g' }], weight: '', servings: '' })
    localStorage.setItem('kd.calc', 'not json')
    expect(readCalc().rows).toEqual([])
  })
})

describe('my products', () => {
  test('add, change and remove own products in the table', async () => {
    render(<ProductsScreen />)
    expect(screen.queryByRole('tab', { name: 'My own' })).not.toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'My products' })).not.toBeInTheDocument()
    // Before the first own product the kind list has no "My own products" entry.
    expect(screen.queryByRole('option', { name: 'My own products' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '+ Add my own product' }))
    const form = screen.getByRole('group', { name: 'Add a product' })
    fireEvent.change(within(form).getByLabelText('Product name'), { target: { value: ' babusia mix ' } })
    fireEvent.change(within(form).getByLabelText('kcal per 100 g'), { target: { value: '450' } })
    fireEvent.change(within(form).getByLabelText('Weight of one piece, g (optional)'), { target: { value: 'many' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Save product' }))
    expect(within(form).getByText('Enter a number or leave the field empty.')).toBeInTheDocument()
    fireEvent.change(within(form).getByLabelText('Weight of one piece, g (optional)'), { target: { value: '30' } })
    await act(async () => {
      fireEvent.click(within(form).getByRole('button', { name: 'Save product' }))
    })
    expect(screen.queryByRole('group', { name: 'Add a product' })).not.toBeInTheDocument()
    const [saved] = readSetting<{ id: string }[]>('customProducts', [])
    expect(saved).toMatchObject({ name: 'Babusia mix', kcal: 450, gPerPiece: 30 })

    // The own product is in the table, marked as such; the kind list now has a shelf for it.
    fireEvent.change(screen.getByRole('combobox', { name: 'Kind of product' }), { target: { value: 'mine' } })
    const items = screen.getAllByRole('listitem')
    expect(items).toHaveLength(1)
    const item = items[0]
    expect(item).toHaveTextContent('Babusia mix450 kcal')
    expect(within(item).getByText('my own')).toBeInTheDocument()

    fireEvent.click(within(item).getByRole('button', { name: 'Edit product: Babusia mix' }))
    const edit = screen.getByRole('group', { name: 'Edit product: Babusia mix' })
    fireEvent.change(within(edit).getByLabelText('kcal per 100 g'), { target: { value: '400' } })
    await act(async () => {
      fireEvent.click(within(edit).getByRole('button', { name: 'Save product' }))
    })
    expect(readSetting('customProducts', [])).toEqual([{ id: saved.id, name: 'Babusia mix', kcal: 400, gPerPiece: 30 }])

    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Remove product: Babusia mix' }))
    })
    expect(confirm).toHaveBeenCalled()
    expect(readSetting('customProducts', [])).toEqual([])
    // With no own products left the table falls back to the whole list.
    expect(screen.queryByRole('option', { name: 'My own products' })).not.toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Kind of product' })).toHaveValue('all')
  })

  test('the name typed in the search is offered to the new product', () => {
    render(<ProductsScreen />)
    fireEvent.change(screen.getByLabelText('Find a product'), { target: { value: 'zzzz' } })
    fireEvent.click(screen.getByRole('button', { name: '+ Add my own product' }))
    expect(within(screen.getByRole('group', { name: 'Add a product' })).getByLabelText('Product name')).toHaveValue('Zzzz')
  })
})

test('a product that already exists under this name is not added twice', async () => {
  render(<ProductsScreen />)
  fireEvent.click(screen.getByRole('button', { name: '+ Add my own product' }))
  const form = screen.getByRole('group', { name: 'Add a product' })
  fireEvent.change(within(form).getByLabelText('Product name'), { target: { value: ' Carrots ' } })
  fireEvent.change(within(form).getByLabelText('kcal per 100 g'), { target: { value: '40' } })
  await act(async () => {
    fireEvent.click(within(form).getByRole('button', { name: 'Save product' }))
  })
  expect(within(form).getByText('There already is such a product: “Carrot”. Choose it from the list.')).toBeInTheDocument()
  expect(readSetting('customProducts', [])).toEqual([])
})
