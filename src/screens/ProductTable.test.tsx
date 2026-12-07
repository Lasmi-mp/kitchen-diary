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
    expect(screen.getByRole('button', { name: 'Усі' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getAllByRole('listitem')).toHaveLength(PRODUCTS.length)
    expect(screen.getByText('яловичина')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Овочі' }))
    const carrot = screen.getByText('морква').closest('li')!
    expect(within(carrot).getByText('41 ккал')).toBeInTheDocument()
    expect(within(carrot).getByText(/^Б 0,9 · Ж 0,2 · В 9,6$/)).toBeInTheDocument()
    expect(screen.queryByText('яловичина')).not.toBeInTheDocument()
  })

  it('changes the shelf', () => {
    render(<ProductTable />)
    fireEvent.click(screen.getByRole('button', { name: 'Бобові' }))
    expect(screen.queryByText('морква')).not.toBeInTheDocument()
    expect(screen.getByText('сочевиця')).toBeInTheDocument()
  })

  it('searches the whole table whatever shelf is open', () => {
    render(<ProductTable />)
    fireEvent.change(screen.getByLabelText('Знайти продукт'), { target: { value: 'гречк' } })
    expect(screen.getAllByRole('listitem').length).toBeGreaterThan(0)
    expect(screen.queryByRole('button', { name: 'Овочі' })).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Знайти продукт'), { target: { value: 'щщщщ' } })
    expect(screen.getByText('Нічого не знайдено.')).toBeInTheDocument()
  })

  it('follows the language', () => {
    setLang('en')
    render(<ProductTable />)
    expect(screen.getByRole('button', { name: 'Vegetables' })).toBeInTheDocument()
    expect(screen.getByText('carrot')).toBeInTheDocument()
  })
})

describe('ProductPicker', () => {
  it('gives the chosen name and closes on Escape and on the cross', () => {
    const onPick = vi.fn()
    const onClose = vi.fn()
    render(<ProductPicker onPick={onPick} onClose={onClose} />)
    const dialog = screen.getByRole('dialog', { name: 'Виберіть продукт' })
    fireEvent.click(within(dialog).getByRole('button', { name: /^морква/ }))
    expect(onPick).toHaveBeenCalledWith('морква')
    fireEvent.keyDown(dialog, { key: 'Escape' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Закрити список' }))
    expect(onClose).toHaveBeenCalledTimes(2)
  })
})
