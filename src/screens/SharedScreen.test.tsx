import { act, fireEvent, render, screen } from '@testing-library/react'
import { setLang } from '../i18n'
import { allCategories, allRecipes, setLibrary } from '../data/library'
import { encodeRecipeLink, recipeWithoutImages } from '../data/kdiary'
import { CATEGORIES, borshch } from '../data/kdiary/test-kit'
import { SharedScreen } from './SharedScreen'

// A recipe link opened on another device: the same preview and "Save to my diary" as a file.

const link = () => encodeRecipeLink(borshch(), ['Супи', 'Нова категорія'], 'Оля')

beforeEach(() => {
  localStorage.clear()
  act(() => setLang('en'))
  setLibrary([], CATEGORIES)
  window.location.hash = '#/s/x'
})

afterEach(() => {
  setLibrary([], [])
})

test('link → preview → saved recipe: equal to the original minus its pictures, nothing stored before "save"', async () => {
  render(<SharedScreen id={link()} />)
  expect(await screen.findByRole('heading', { level: 2, name: borshch().title })).toBeInTheDocument()
  expect(screen.getByText('Preview: not saved yet')).toBeInTheDocument()
  expect(screen.getByText('From Оля')).toBeInTheDocument()
  expect(screen.getByText(/photos do not travel in links/)).toBeInTheDocument()
  expect(screen.queryByRole('img')).not.toBeInTheDocument()
  expect(allRecipes()).toHaveLength(0)

  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Save to my diary' }))
  })
  await vi.waitFor(() => expect(window.location.hash).toMatch(/^#\/recipe\//))
  const saved = allRecipes()
  expect(saved).toHaveLength(1)
  const [r] = saved
  const expected = recipeWithoutImages(borshch())
  expect(r.id).not.toBe('r-borshch')
  expect(window.location.hash).toBe(`#/recipe/${r.id}`)
  expect(r.title).toBe(expected.title)
  expect(r.tags).toEqual(expected.tags)
  expect(r.ingredients).toEqual(expected.ingredients)
  expect(r.content).toEqual(expected.content)
  expect(r.servings).toBe(expected.servings)
  expect(r.minutes).toBe(expected.minutes)
  expect(r.appearance).toEqual(expected.appearance)
  expect(r.coverImageId).toBeNull()
  expect(r.imageIds).toEqual([])
  expect(r.source.kind).toBe('imported')
  expect(r.source.authorName).toBe('Оля')
  expect(r.favorite).toBe(false)
  // Categories are matched by name, unknown ones created as offered.
  const newCategory = allCategories().find((c) => c.name === 'Нова категорія')
  expect(newCategory).toBeDefined()
  expect([...r.categoryIds].sort()).toEqual(['cat-soup', newCategory!.id].sort())
})

test('cancel stores nothing', async () => {
  render(<SharedScreen id={link()} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
  expect(allRecipes()).toHaveLength(0)
  expect(allCategories()).toHaveLength(CATEGORIES.length)
  expect(window.location.hash).toBe('#/')
})

test.each([
  ['a cut link', () => link().slice(0, -5), /damaged or cut short/],
  ['garbage', () => 'v1.' + 'Zm9v'.repeat(20), /damaged or cut short/],
  ['a link from a newer version', () => 'v2.' + link().slice(3), /made by a newer version/],
  ['an address longer than any link', () => 'v1.' + 'A'.repeat(17_000), /longer than any recipe link/],
  ['an old-style id', () => '1AbC', /This address holds no recipe/],
])('%s: explained, the file way offered, nothing written', (_name, data, message) => {
  render(<SharedScreen id={data()} />)
  expect(screen.getByText(message)).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Open a recipe file' })).toHaveAttribute('href', '#/import')
  expect(screen.queryByRole('button', { name: 'Save to my diary' })).not.toBeInTheDocument()
  expect(allRecipes()).toHaveLength(0)
  expect(allCategories()).toHaveLength(CATEGORIES.length)
})

test('in Ukrainian', async () => {
  act(() => setLang('uk'))
  const { unmount } = render(<SharedScreen id={link()} />)
  expect(await screen.findByRole('button', { name: 'Зберегти собі' })).toBeInTheDocument()
  expect(screen.getByText(/фото в посиланнях не передаються/)).toBeInTheDocument()
  unmount()
  render(<SharedScreen id={link().slice(0, -5)} />)
  expect(screen.getByText(/Посилання пошкоджене або обрізане/)).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Відкрити файл рецепта' })).toBeInTheDocument()
})
