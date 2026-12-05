import { fireEvent, render, screen } from '@testing-library/react'
import { RecipeScreen } from './RecipeScreen'
import { initLibrary, saveRecipe } from '../data/library'
import { normalizeRecipe } from '../data/normalize'
import { setLang } from '../i18n'

async function seed() {
  await initLibrary()
  const recipe = normalizeRecipe({
    id: 'r1',
    title: 'Syrnyky',
    ingredients: [{ name: 'Cheese', amount: 500, unit: 'g' }],
    content: {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Mix everything.' }] },
        { type: 'paragraph' },
        {
          type: 'orderedList',
          content: [
            { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Shape.' }] }] },
            { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Fry.' }] }] },
          ],
        },
      ],
    },
  })
  if (!recipe) throw new Error('the test recipe is invalid')
  await saveRecipe(recipe)
}

beforeEach(async () => {
  localStorage.clear()
  setLang('en')
  await seed()
})

describe('cooking mode', () => {
  it('is off until asked for: no step boxes, nothing announced', () => {
    render(<RecipeScreen id="r1" />)
    expect(screen.getByRole('button', { name: 'Cooking mode' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.queryAllByLabelText('Step done')).toHaveLength(0)
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
  })

  it('gives every step with text a tick box and says honestly when the screen cannot be kept on', () => {
    render(<RecipeScreen id="r1" />)
    fireEvent.click(screen.getByRole('button', { name: 'Cooking mode' }))
    // jsdom has no Wake Lock: the page must say so instead of promising
    expect(screen.getByRole('status')).toHaveTextContent('cannot keep the screen on')
    const boxes = screen.getAllByLabelText('Step done') as HTMLInputElement[]
    expect(boxes).toHaveLength(3)
    fireEvent.click(boxes[1])
    expect(boxes[1].checked).toBe(true)
    expect(boxes[1].closest('.kd-rt-step')).toHaveAttribute('data-done')
    expect(boxes[0].checked).toBe(false)
  })

  it('goes back to the plain page', () => {
    render(<RecipeScreen id="r1" />)
    fireEvent.click(screen.getByRole('button', { name: 'Cooking mode' }))
    fireEvent.click(screen.getByRole('button', { name: 'Finish cooking' }))
    expect(screen.queryAllByLabelText('Step done')).toHaveLength(0)
  })

  it('keeps the screen on where the browser can', async () => {
    const release = vi.fn(async () => {})
    const request = vi.fn(async () => ({ release }))
    Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request } })
    try {
      const view = render(<RecipeScreen id="r1" />)
      fireEvent.click(screen.getByRole('button', { name: 'Cooking mode' }))
      expect(await screen.findByText(/the screen stays on/)).toBeInTheDocument()
      expect(request).toHaveBeenCalledWith('screen')
      view.unmount()
      expect(release).toHaveBeenCalled()
    } finally {
      Reflect.deleteProperty(navigator, 'wakeLock')
    }
  })
})

describe('printing', () => {
  it('asks the browser to print the page', () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => {})
    render(<RecipeScreen id="r1" />)
    fireEvent.click(screen.getByRole('button', { name: 'Print' }))
    expect(print).toHaveBeenCalledTimes(1)
    print.mockRestore()
  })
})
