import { useState } from 'react'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { setLang } from '../../i18n'
import { setLibrary, writeSetting } from '../../data/library'
import { SAMPLE_CATEGORIES, SAMPLE_RECIPES } from '../../data/sample'
import { ListScreen } from '../ListScreen'
import { FridgeScreen } from '../FridgeScreen'
import { IngredientPicker } from './IngredientPicker'
import { forgetListHref, lastListHref } from './last-list'

beforeEach(() => {
  location.hash = ''
  forgetListHref()
  act(() => setLang('en'))
  setLibrary(
    SAMPLE_RECIPES.map((r) => (r.id === 'deruny' ? { ...r, tags: ['Quick'] } : r)),
    SAMPLE_CATEGORIES,
  )
})
afterEach(() => setLibrary([], []))

function Picker({ initial }: { initial: string[] }) {
  const [values, setValues] = useState(initial)
  return (
    <IngredientPicker
      label="Contains"
      placeholder="type"
      values={values}
      onChange={setValues}
      recipes={SAMPLE_RECIPES}
      lang="en"
    />
  )
}

describe('ingredient chips', () => {
  test('removing a chip moves the focus to the next chip, then the previous, then the field', () => {
    render(<Picker initial={['potato', 'onion', 'egg']} />)
    fireEvent.click(screen.getByRole('button', { name: 'Remove onion' }))
    expect(screen.getByRole('button', { name: 'Remove egg' })).toHaveFocus()
    fireEvent.click(screen.getByRole('button', { name: 'Remove egg' }))
    expect(screen.getByRole('button', { name: 'Remove potato' })).toHaveFocus()
    fireEvent.click(screen.getByRole('button', { name: 'Remove potato' }))
    expect(screen.getByRole('combobox', { name: 'Contains' })).toHaveFocus()
  })

  test('use their own classes, never the editor’s chip classes', () => {
    render(<Picker initial={['potato']} />)
    const chip = screen.getByRole('button', { name: 'Remove potato' })
    expect(chip).toHaveClass('kd-filter-chip')
    expect(chip).not.toHaveClass('kd-chip')
    expect(chip.closest('ul')).toHaveClass('kd-filter-chips')
  })

  test('tag filter buttons do not carry the editor’s tag class', () => {
    render(<ListScreen />)
    fireEvent.click(screen.getByRole('button', { name: /^filters/i }))
    const tag = screen.getByRole('button', { name: /quick/i })
    expect(tag).toHaveClass('kd-filter-tag')
    expect(tag).not.toHaveClass('kd-tag-chip')
  })
})

describe('the last list is remembered for "back" links', () => {
  test('the list remembers its address, and the fridge links back to it', async () => {
    const { unmount } = render(<ListScreen query="?fav=1&tag=Quick" />)
    expect(lastListHref()).toBe('#/?fav=1&tag=Quick')
    unmount()
    await writeSetting('fridge', undefined)
    render(<FridgeScreen />)
    expect(screen.getByRole('link', { name: /back to contents/i })).toHaveAttribute('href', '#/?fav=1&tag=Quick')
  })

  test('the plain list is remembered as the plain list', () => {
    render(<ListScreen query="" />)
    expect(lastListHref()).toBe('#/')
  })
})

describe('category listbox', () => {
  test('opens with the focus on the selection; arrows, Home and End move; Escape returns to the button', () => {
    render(<ListScreen />)
    const button = screen.getByRole('button', { name: /category:\s*all/i })
    fireEvent.click(button)
    const list = screen.getByRole('listbox', { name: 'Choose a category' })
    expect(button).toHaveAttribute('aria-controls', list.id)
    const options = within(list).getAllByRole('option')
    expect(options[0]).toHaveFocus()
    expect(options.filter((o) => o.tabIndex === 0)).toHaveLength(1)
    fireEvent.keyDown(options[0], { key: 'ArrowDown' })
    expect(options[1]).toHaveFocus()
    fireEvent.keyDown(options[1], { key: 'End' })
    expect(options[options.length - 1]).toHaveFocus()
    fireEvent.keyDown(options[options.length - 1], { key: 'ArrowDown' })
    expect(options[options.length - 1]).toHaveFocus()
    fireEvent.keyDown(options[options.length - 1], { key: 'Home' })
    expect(options[0]).toHaveFocus()
    fireEvent.keyDown(options[0], { key: 'ArrowUp' })
    expect(options[0]).toHaveFocus()
    fireEvent.keyDown(options[0], { key: 'Escape' })
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    expect(button).toHaveFocus()
  })

  test('opens at the chosen category and counts recipes per category', () => {
    render(<ListScreen query="?c=soups" />)
    fireEvent.click(screen.getByRole('button', { name: /category:\s*soups/i }))
    const soups = screen.getByRole('option', { name: /soups/i })
    expect(soups).toHaveFocus()
    expect(soups).toHaveTextContent(/2$/)
    expect(screen.getByRole('option', { name: /all/i })).toHaveTextContent(/8$/)
    expect(screen.getByRole('option', { name: /without a category/i })).toHaveTextContent(/0$/)
  })
})
