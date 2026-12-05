import { act, fireEvent, render, screen } from '@testing-library/react'
import { setLang } from '../i18n'
import { allCategories, allRecipes, findRecipe, setLibrary } from '../data/library'
import { exportBackup, exportRecipe, readKdiary } from '../data/kdiary'
import { CATEGORIES, NOW, borshch, borshchImages } from '../data/kdiary/test-kit'
import { setPendingImport } from '../data/backup'
import { getImageGetter, setImageGetter } from '../data/image-url'
import { ImportScreen } from './ImportScreen'
import { SharedScreen } from './SharedScreen'

// importRecords can be made to fail, to see that a failed save changes nothing.
const failImport = vi.hoisted(() => ({ on: false }))
vi.mock('../data/library', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../data/library')>()
  return {
    ...actual,
    importRecords: (...args: Parameters<typeof actual.importRecords>) =>
      failImport.on ? Promise.reject(new Error('Kitchen Diary: storage is unavailable')) : actual.importRecords(...args),
  }
})

const sharedFile = () =>
  exportRecipe({
    recipe: borshch(),
    categoryNames: ['Супи', 'Нова категорія'],
    authorName: 'Оля',
    images: borshchImages(),
    now: NOW,
    appVersion: '1',
  })

const fileInput = () => document.querySelector('input[type="file"]') as HTMLInputElement
const pick = (bytes: Uint8Array | string, name = 'borshch.kdiary') =>
  act(async () => {
    fireEvent.change(fileInput(), { target: { files: [new File([bytes as BlobPart], name)] } })
  })

let urls: Blob[] = []

beforeEach(() => {
  localStorage.clear()
  act(() => setLang('en'))
  setLibrary([], CATEGORIES)
  urls = []
  URL.createObjectURL = vi.fn((blob: Blob) => {
    urls.push(blob)
    return `blob:test/${urls.length}`
  })
  URL.revokeObjectURL = vi.fn()
  window.location.hash = '#/import'
})

afterEach(() => {
  failImport.on = false
  setPendingImport(null)
  setLibrary([], [])
})

test('only the picker at first, and the note that files cannot be opened from other apps yet', () => {
  render(<ImportScreen />)
  expect(screen.getByRole('heading', { level: 1, name: 'Open a shared recipe' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Choose a file' })).toBeInTheDocument()
  expect(screen.getByText(/not supported yet: save the file, then choose it here/)).toBeInTheDocument()
})

test('a read-only preview with pictures from the file; saving creates the recipe and its categories', async () => {
  render(<ImportScreen />)
  await pick(sharedFile())
  expect(await screen.findByRole('heading', { level: 2, name: borshch().title })).toBeInTheDocument()
  expect(screen.getByText('From Оля')).toBeInTheDocument()
  expect(screen.getByText('Preview: not saved yet')).toBeInTheDocument()
  expect(screen.getByText('Буряк')).toBeInTheDocument()
  // The cover comes from the file through an object URL; nothing is stored for it.
  const cover = await screen.findByAltText(`Cover picture: ${borshch().title}`)
  expect(cover.getAttribute('src')).toMatch(/^blob:test\//)
  expect(urls.some((blob) => blob.type === 'image/webp')).toBe(true)
  // No favourite button or ratings: this is not a recipe of the diary yet.
  expect(screen.queryByRole('button', { name: /favourite/i })).not.toBeInTheDocument()
  expect(allRecipes()).toHaveLength(0)

  const create = screen.getByRole('checkbox', { name: 'Create these categories: Нова категорія' })
  expect(create).toBeChecked()

  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Save to my diary' }))
  })
  // jsdom decodes no picture: both are left out, and that is said before leaving.
  expect(await screen.findByRole('status')).toHaveTextContent('The recipe is saved. Photos that could not be read were left out: 2.')
  const openIt = screen.getByRole('button', { name: 'Open the recipe' })
  await vi.waitFor(() => expect(openIt).toHaveFocus())
  expect(window.location.hash).toBe('#/import')
  fireEvent.click(openIt)
  await vi.waitFor(() => expect(window.location.hash).toMatch(/^#\/recipe\//))
  const id = window.location.hash.slice('#/recipe/'.length)
  const saved = findRecipe(id)!
  expect(id).not.toBe('r-borshch')
  expect(saved.title).toBe(borshch().title)
  expect(saved.source).toMatchObject({ kind: 'imported', authorName: 'Оля' })
  const created = allCategories().find((item) => item.name === 'Нова категорія')
  expect(created).toBeDefined()
  expect(saved.categoryIds).toEqual(['cat-soup', created!.id])
})

test('unticking the box creates no category', async () => {
  render(<ImportScreen />)
  await pick(sharedFile())
  fireEvent.click(await screen.findByRole('checkbox', { name: /Create these categories/ }))
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Save to my diary' }))
  })
  await screen.findByRole('button', { name: 'Open the recipe' })
  expect(allRecipes()).toHaveLength(1)
  expect(allCategories()).toHaveLength(CATEGORIES.length)
})

test('cancel stores nothing', async () => {
  render(<ImportScreen />)
  await pick(sharedFile())
  fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
  expect(allRecipes()).toHaveLength(0)
  expect(allCategories()).toHaveLength(CATEGORIES.length)
  expect(window.location.hash).toBe('#/')
})

test('a file handed over from the backup screen opens straight in the preview', async () => {
  setPendingImport(readKdiary(sharedFile()))
  render(<ImportScreen />)
  expect(await screen.findByRole('heading', { level: 2, name: borshch().title })).toBeInTheDocument()
})

test('a backup or a garbage file is explained, nothing is stored', async () => {
  render(<ImportScreen />)
  await pick(exportBackup({ recipes: [borshch()], categories: [], settings: {}, images: [], now: NOW, appVersion: '1' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('This is a backup of a whole diary.')
  await pick('nonsense')
  expect(await screen.findByRole('alert')).toHaveTextContent('This is not a Kitchen Diary file.')
  expect(allRecipes()).toHaveLength(0)
})

test('in Ukrainian', async () => {
  act(() => setLang('uk'))
  render(<ImportScreen />)
  await pick(sharedFile())
  expect(await screen.findByText('Від: Оля')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Зберегти собі' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Скасувати' })).toBeInTheDocument()
  expect(screen.getByRole('checkbox', { name: 'Створити ці категорії: Нова категорія' })).toBeChecked()
})

test('a recipe link (#/s/…) loads nothing and points to opening the file instead', () => {
  render(<SharedScreen id="abc" />)
  expect(screen.getByText(/Links to recipes are not available yet/)).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Open a recipe file' })).toHaveAttribute('href', '#/import')
})

test('a file without pictures goes straight to the saved recipe', async () => {
  const plain = exportRecipe({ recipe: { ...borshch(), coverImageId: null, imageIds: [], content: { type: 'doc', content: [] } }, categoryNames: [], images: [], now: NOW, appVersion: '1' })
  render(<ImportScreen />)
  await pick(plain)
  const saveButton = await screen.findByRole('button', { name: 'Save to my diary' })
  await act(async () => {
    fireEvent.click(saveButton)
  })
  await vi.waitFor(() => expect(window.location.hash).toMatch(/^#\/recipe\//))
})

test('a save that fails stores nothing and says so', async () => {
  render(<ImportScreen />)
  await pick(sharedFile())
  failImport.on = true
  const saveButton = await screen.findByRole('button', { name: 'Save to my diary' })
  await act(async () => {
    fireEvent.click(saveButton)
  })
  expect(await screen.findByRole('alert')).toHaveTextContent('The recipe was not saved. The diary cannot be written on this device right now')
  expect(allRecipes()).toHaveLength(0)
  expect(allCategories()).toHaveLength(CATEGORIES.length)
  expect(screen.getByRole('button', { name: 'Save to my diary' })).toBeEnabled()
})

test('the preview puts back the picture source it found', async () => {
  const original = vi.fn(async () => null)
  setImageGetter(original)
  setPendingImport(readKdiary(sharedFile()))
  const { unmount } = render(<ImportScreen />)
  await screen.findByRole('heading', { level: 2, name: borshch().title })
  expect(getImageGetter()).not.toBe(original)
  // A picture of the diary (not in the file) still comes from the previous source.
  await getImageGetter()!('some-stored-picture')
  expect(original).toHaveBeenCalledWith('some-stored-picture')
  unmount()
  expect(getImageGetter()).toBe(original)
  setImageGetter(null)
})
