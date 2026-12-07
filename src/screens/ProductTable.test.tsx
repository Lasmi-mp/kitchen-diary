import 'fake-indexeddb/auto'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { ProductTable } from './ProductTable'
import { ProductPicker } from './ProductPicker'
import { PRODUCTS } from '../data/nutrition'
import { setLang } from '../i18n'

beforeEach(() => {
  localStorage.clear()
  setLang('uk')
})

describe('ProductTable', () => {
  it('opens on the whole table and narrows to a shelf', () => {
    render(<ProductTable />)
    const kind = screen.getByRole('combobox', { name: 'Тип продуктів' })
    expect(kind).toHaveValue('all')
    expect(within(kind).getByRole('option', { name: 'Усі продукти' })).toBeInTheDocument()
    expect(screen.getAllByRole('listitem')).toHaveLength(PRODUCTS.length)
    expect(screen.getByText('Яловичина')).toBeInTheDocument()
    fireEvent.change(kind, { target: { value: 'vegetables' } })
    expect(kind).toHaveValue('vegetables')
    const carrot = screen.getByText('Морква').closest('li')!
    expect(within(carrot).getByText('41 ккал')).toBeInTheDocument()
    expect(within(carrot).getByText(/^Б 0,9 · Ж 0,2 · В 9,6$/)).toBeInTheDocument()
    expect(screen.queryByText('Яловичина')).not.toBeInTheDocument()
  })

  it('changes the shelf', () => {
    render(<ProductTable />)
    fireEvent.change(screen.getByRole('combobox', { name: 'Тип продуктів' }), { target: { value: 'legumes' } })
    expect(screen.queryByText('Морква')).not.toBeInTheDocument()
    expect(screen.getByText('Сочевиця')).toBeInTheDocument()
  })

  it('searches the whole table whatever kind is chosen; the kind is disabled while searching', () => {
    render(<ProductTable />)
    const kind = screen.getByRole('combobox', { name: 'Тип продуктів' })
    fireEvent.change(kind, { target: { value: 'vegetables' } })
    fireEvent.change(screen.getByLabelText('Знайти продукт'), { target: { value: 'гречк' } })
    expect(screen.getAllByRole('listitem').length).toBeGreaterThan(0)
    expect(kind).toBeDisabled()
    expect(screen.getAllByText(/гречк/i).length).toBeGreaterThan(0)
    fireEvent.change(screen.getByLabelText('Знайти продукт'), { target: { value: 'щщщщ' } })
    expect(screen.getByText('Нічого не знайдено.')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Знайти продукт'), { target: { value: '' } })
    expect(kind).toBeEnabled()
    expect(kind).toHaveValue('vegetables')
  })

  it('follows the language', () => {
    setLang('en')
    render(<ProductTable />)
    expect(screen.getByRole('combobox', { name: 'Kind of product' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'Vegetables' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'All products' })).toBeInTheDocument()
    expect(screen.getByText('Carrot')).toBeInTheDocument()
  })
})

describe('ProductPicker', () => {
  it('gives the chosen name and closes on Escape and on the cross', () => {
    const onPick = vi.fn()
    const onClose = vi.fn()
    render(<ProductPicker onPick={onPick} onClose={onClose} />)
    const dialog = screen.getByRole('dialog', { name: 'Виберіть продукт' })
    fireEvent.click(within(dialog).getByRole('button', { name: /^Морква/ }))
    expect(onPick).toHaveBeenCalledWith('Морква')
    fireEvent.keyDown(dialog, { key: 'Escape' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Закрити список' }))
    expect(onClose).toHaveBeenCalledTimes(2)
  })
})
