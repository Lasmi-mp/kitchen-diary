import { act, render, screen } from '@testing-library/react'
import { setLang } from '../i18n'
import { normalizeRecipe } from '../data/normalize'
import { setImageGetter } from '../data/image-url'
import { RecipeView, tagHref } from './RecipeView'

function recipe(extra: Record<string, unknown> = {}) {
  const made = normalizeRecipe({ id: 'r1', title: 'Pie', ...extra })
  if (!made) throw new Error('the test recipe is invalid')
  return made
}

beforeEach(() => act(() => setLang('en')))
afterEach(() => setImageGetter(null))

test('the cover shows the stored picture, the thumbnail until it is there, nothing without a cover', async () => {
  const { rerender } = render(<RecipeView recipe={recipe()} headingLevel={1} />)
  expect(screen.queryByRole('img')).not.toBeInTheDocument()

  rerender(<RecipeView recipe={recipe({ coverImageId: 'c1', coverThumb: 'data:image/webp;base64,T' })} headingLevel={1} />)
  expect(screen.getByRole('img', { name: 'Cover picture: Pie' })).toHaveAttribute('src', 'data:image/webp;base64,T')

  URL.createObjectURL = vi.fn(() => 'blob:cover')
  URL.revokeObjectURL = vi.fn()
  await act(async () => setImageGetter(async () => new Blob(['x'])))
  expect(screen.getByRole('img', { name: 'Cover picture: Pie' })).toHaveAttribute('src', 'blob:cover')
})

test('tags are chips linking to the list filtered by the tag', () => {
  render(<RecipeView recipe={recipe({ tags: ['quick', 'for kids'] })} headingLevel={1} />)
  const list = screen.getByRole('list', { name: 'Tags' })
  expect(list).toHaveTextContent('#quick#for kids')
  expect(screen.getByRole('link', { name: 'Recipes tagged “for kids”' })).toHaveAttribute('href', tagHref('for kids'))
  expect(tagHref('for kids')).toBe('#/?tag=for%20kids')
})
