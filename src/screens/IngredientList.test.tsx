import { fireEvent, render, screen } from '@testing-library/react'
import { IngredientList, parseAmount } from './IngredientList'
import { normalizeRecipe } from '../data/normalize'
import { setLang } from '../i18n'
import type { Recipe } from '../data/model'

function recipe(): Recipe {
  const made = normalizeRecipe({
    id: 'r1',
    title: 'Syrnyky',
    ingredients: [
      { name: 'Cheese', amount: 500, unit: 'g' },
      { name: 'Egg', amount: 2, unit: 'pcs' },
      { name: 'Salt', amount: null, unit: 'pinch' },
    ],
    servings: 4,
  })
  if (!made) throw new Error('the test recipe is invalid')
  return made
}

const show = () => render(<IngredientList recipe={recipe()} heading={(label) => <h2>{label}</h2>} />)

beforeEach(() => {
  localStorage.clear()
  setLang('en')
})

describe('parseAmount', () => {
  it('reads a comma and a dot alike and refuses what is not a positive number', () => {
    expect(parseAmount('1,5')).toBe(1.5)
    expect(parseAmount(' 2.25 ')).toBe(2.25)
    expect(parseAmount('3.')).toBe(3)
    expect(parseAmount('')).toBeNull()
    expect(parseAmount('0')).toBeNull()
    expect(parseAmount('-2')).toBeNull()
    expect(parseAmount('1e3')).toBeNull()
    expect(parseAmount('abc')).toBeNull()
  })
})

describe('IngredientList', () => {
  it('shows the calories of every ingredient that could be weighed and scales them', () => {
    const view = show()
    const rows = [...view.container.querySelectorAll('.kd-ingredient')]
    const kcal = (row: Element) => row.querySelector('.kd-ingredient-kcal')?.textContent ?? ''
    const egg = rows.find((row) => row.textContent?.includes('Egg'))!
    const salt = rows.find((row) => row.textContent?.includes('Salt'))!
    expect(kcal(egg)).toMatch(/^(≈ )?\d+ kcal$/)
    expect(kcal(salt)).toBe('')
    const before = Number(kcal(egg).replace(/\D/g, ''))

    fireEvent.click(screen.getByRole('button', { name: 'Recalculate' }))
    fireEvent.change(screen.getByLabelText('Amount: Egg'), { target: { value: '4' } })
    const after = Number(kcal(egg).replace(/\D/g, ''))
    expect(Math.abs(after - before * 2)).toBeLessThanOrEqual(1)
  })

  it('shows the recipe as written until recalculation is switched on', () => {
    show()
    expect(screen.getByText('500 g')).toBeInTheDocument()
    expect(screen.getByText('2 pcs')).toBeInTheDocument()
    expect(screen.queryByLabelText('Amount: Cheese')).toBeNull()
  })

  it('recalculates everything from one changed amount and keeps what was typed', () => {
    show()
    fireEvent.click(screen.getByRole('button', { name: 'Recalculate' }))
    const cheese = screen.getByLabelText('Amount: Cheese') as HTMLInputElement
    fireEvent.change(cheese, { target: { value: '750' } })
    expect((screen.getByLabelText('Amount: Egg') as HTMLInputElement).value).toBe('3')
    expect((screen.getByLabelText('Servings') as HTMLInputElement).value).toBe('6')
    fireEvent.blur(cheese)
    expect(cheese.value).toBe('750')
    // "a pinch" has no number to change
    expect(screen.queryByLabelText('Amount: Salt')).toBeNull()
  })

  it('recalculates from the number of servings and marks rounded amounts', () => {
    show()
    fireEvent.click(screen.getByRole('button', { name: 'Recalculate' }))
    fireEvent.click(screen.getByRole('button', { name: 'One serving less' }))
    expect((screen.getByLabelText('Amount: Cheese') as HTMLInputElement).value).toBe('375')
    expect((screen.getByLabelText('Amount: Egg') as HTMLInputElement).value).toBe('1.5')
    fireEvent.change(screen.getByLabelText('Servings'), { target: { value: '1' } })
    expect((screen.getByLabelText('Amount: Egg') as HTMLInputElement).value).toBe('0.5')
    expect((screen.getByLabelText('Amount: Cheese') as HTMLInputElement).value).toBe('125')
  })

  it('goes back to the recipe as written', () => {
    show()
    fireEvent.click(screen.getByRole('button', { name: 'Recalculate' }))
    fireEvent.change(screen.getByLabelText('Amount: Egg'), { target: { value: '5' } })
    fireEvent.click(screen.getByRole('button', { name: 'As in the recipe' }))
    expect(screen.getByText('500 g')).toBeInTheDocument()
    expect(screen.getByText('2 pcs')).toBeInTheDocument()
  })

  it('half-typed input changes nothing', () => {
    show()
    fireEvent.click(screen.getByRole('button', { name: 'Recalculate' }))
    fireEvent.change(screen.getByLabelText('Amount: Cheese'), { target: { value: '' } })
    expect((screen.getByLabelText('Amount: Egg') as HTMLInputElement).value).toBe('2')
  })

  it('writes numbers the Ukrainian way in Ukrainian', () => {
    setLang('uk')
    show()
    fireEvent.click(screen.getByRole('button', { name: 'Перерахувати' }))
    fireEvent.change(screen.getByLabelText('Порцій'), { target: { value: '3' } })
    expect((screen.getByLabelText('Кількість: Egg') as HTMLInputElement).value).toBe('1,5')
  })
})

describe('groups of ingredients', () => {
  function grouped(): Recipe {
    const made = normalizeRecipe({
      id: 'r2',
      title: 'Pie',
      ingredients: [
        { name: 'Egg', amount: 1, unit: 'pcs' },
        { name: 'Flour', amount: 500, unit: 'g', group: 'Dough' },
        { name: 'Salt', amount: 1, unit: 'tsp', group: 'Dough' },
        { name: 'Potato', amount: 600, unit: 'g', group: 'Filling' },
      ],
    })
    if (!made) throw new Error('the test recipe is invalid')
    return made
  }

  it('a group folds away and back by its heading; the others stay', () => {
    render(<IngredientList recipe={grouped()} heading={(label) => <h2>{label}</h2>} />)
    const dough = screen.getByRole('button', { name: /^Dough/ })
    expect(dough).toHaveAttribute('aria-expanded', 'true')
    expect(dough).toHaveTextContent('2')
    expect(screen.getByText('Flour')).toBeVisible()

    // A ticked ingredient stays ticked while its group is folded.
    fireEvent.click(screen.getByRole('checkbox', { name: 'Flour' }))
    fireEvent.click(dough)
    expect(dough).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByText('Flour')).not.toBeVisible()
    expect(screen.getByText('Potato')).toBeVisible()
    expect(screen.getByText('Egg')).toBeVisible()

    fireEvent.click(dough)
    expect(screen.getByText('Flour')).toBeVisible()
    expect(screen.getByRole('checkbox', { name: 'Flour' })).toBeChecked()
  })

  it('a recipe without groups has no headings to press', () => {
    show()
    expect(screen.queryByRole('button', { expanded: true })).not.toBeInTheDocument()
  })
})
