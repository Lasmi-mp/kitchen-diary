import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { setLang } from '../i18n'
import { CATEGORIES_KEY, FIRST_RUN_KEY } from './db'
import { DEFAULT_CATEGORIES } from './default-categories'
import {
  MAX_TAGS,
  MAX_TAG_LENGTH,
  addCategory,
  allCategories,
  deleteCategory,
  deleteRecipe,
  findRecipe,
  getDatabase,
  initLibrary,
  moveCategory,
  normalizeTags,
  reorderCategories,
  trashedRecipes,
  updateCategory,
  whenSaved,
  writeRecipe,
  type RecipeInput,
} from './library'

function input(id: string, extra: Partial<RecipeInput> = {}): RecipeInput {
  return { id, title: `Recipe ${id}`, minutes: null, servings: null, ingredients: [], favorite: false, difficulty: null, taste: null, ...extra }
}

const names = () => allCategories().map((item) => item.name)

async function restart(defaultCategories = true) {
  await whenSaved()
  await initLibrary({ defaultCategories })
}

beforeEach(() => {
  localStorage.clear()
  setLang('en')
  vi.stubGlobal('indexedDB', new IDBFactory())
})

afterEach(async () => {
  await whenSaved()
  vi.unstubAllGlobals()
  setLang('en')
})

// ---------------------------------------------------------------------------- default categories

test('the very first start creates the starting categories in the current language, not dirty', async () => {
  setLang('uk')
  await initLibrary()
  expect(allCategories().map((item) => item.id)).toEqual(DEFAULT_CATEGORIES.map((item) => item.id))
  expect(names()).toContain('Супи')
  expect(allCategories().every((item) => item.emoji !== '')).toBe(true)

  const db = getDatabase()!
  expect(await db.get('meta', CATEGORIES_KEY)).toMatchObject({ updated: 0, dirty: false })
  expect(await db.get('meta', FIRST_RUN_KEY)).toBeUndefined()

  // A later start does not translate or add anything.
  setLang('en')
  await restart()
  expect(names()).toContain('Супи')
})

test('deleting every category does not bring the starting ones back', async () => {
  await initLibrary()
  for (const item of [...allCategories()]) deleteCategory(item.id)
  await restart()
  expect(allCategories()).toEqual([])
})

test('a diary moved over from stage 1 gets no starting categories', async () => {
  localStorage.setItem('kd.library', JSON.stringify({ recipes: [{ id: 'a', title: 'A' }], categories: [] }))
  await initLibrary()
  expect(findRecipe('a')).toBeDefined()
  expect(allCategories()).toEqual([])
  await restart()
  expect(allCategories()).toEqual([])
})

test('a database created by an earlier build gets no starting categories', async () => {
  await initLibrary({ defaultCategories: false })
  expect(allCategories()).toEqual([])
  await restart(true)
  expect(allCategories()).toEqual([])
})

test('without IndexedDB the first start still gets the starting categories, once', async () => {
  vi.stubGlobal('indexedDB', undefined)
  await initLibrary()
  expect(allCategories()).toHaveLength(DEFAULT_CATEGORIES.length)
  for (const item of [...allCategories()]) deleteCategory(item.id)
  await restart()
  expect(allCategories()).toEqual([])
})

// ---------------------------------------------------------------------------------- categories API

test('addCategory trims, reuses a name that exists (any case) and is stored dirty', async () => {
  await initLibrary({ defaultCategories: false })
  const soups = addCategory({ name: '  Soups ', emoji: '🍲', color: 'green' })
  expect(soups).toMatchObject({ name: 'Soups', emoji: '🍲', color: 'green' })
  expect(addCategory({ name: 'SOUPS' })).toBe(soups)
  expect(() => addCategory({ name: '   ' })).toThrow()
  expect(allCategories()).toHaveLength(1)

  await whenSaved()
  const stored = await getDatabase()!.get('meta', CATEGORIES_KEY)
  expect(stored).toMatchObject({ items: [soups], dirty: true })
  expect((stored as { updated: number }).updated).toBeGreaterThan(0)
  await restart(false)
  expect(allCategories()).toEqual([soups])
})

test('updateCategory renames, refuses a taken or empty name, removes the colour', async () => {
  await initLibrary({ defaultCategories: false })
  const a = addCategory({ name: 'Soups', color: 'green' })
  addCategory({ name: 'Salads' })
  expect(updateCategory(a.id, { name: 'salads' })).toBeNull()
  expect(updateCategory(a.id, { name: ' ' })).toBeNull()
  expect(updateCategory('missing', { name: 'X' })).toBeNull()
  expect(updateCategory(a.id, { name: 'Broths', emoji: '🥣', color: null })).toEqual({ id: a.id, name: 'Broths', emoji: '🥣' })
  // Its own name in another case is fine.
  expect(updateCategory(a.id, { name: 'BROTHS' })).toMatchObject({ name: 'BROTHS' })
  await restart(false)
  expect(names()).toEqual(['BROTHS', 'Salads'])
})

test('every categories change gets a later updated time even within one millisecond', async () => {
  await initLibrary({ defaultCategories: false })
  vi.spyOn(Date, 'now').mockReturnValue(1000)
  addCategory({ name: 'A' })
  await whenSaved()
  const first = ((await getDatabase()!.get('meta', CATEGORIES_KEY)) as { updated: number }).updated
  addCategory({ name: 'B' })
  await whenSaved()
  expect(((await getDatabase()!.get('meta', CATEGORIES_KEY)) as { updated: number }).updated).toBe(first + 1)
  vi.restoreAllMocks()
})

test('reorderCategories and moveCategory change the order and keep it', async () => {
  await initLibrary({ defaultCategories: false })
  const [a, b, c] = ['A', 'B', 'C'].map((name) => addCategory({ name }))
  expect(reorderCategories([c.id, 'unknown', a.id])).toBe(true)
  expect(names()).toEqual(['C', 'A', 'B'])
  expect(reorderCategories([c.id, a.id, b.id])).toBe(false)
  expect(moveCategory(b.id, 0)).toBe(true)
  expect(names()).toEqual(['B', 'C', 'A'])
  expect(moveCategory(b.id, 99)).toBe(true)
  expect(names()).toEqual(['C', 'A', 'B'])
  expect(moveCategory('missing', 0)).toBe(false)
  await restart(false)
  expect(names()).toEqual(['C', 'A', 'B'])
})

test('deleteCategory keeps its recipes (trash too) and takes the category off each of them', async () => {
  await initLibrary({ defaultCategories: false })
  const soups = addCategory({ name: 'Soups' })
  const salads = addCategory({ name: 'Salads' })
  await writeRecipe(input('a', { categoryIds: [soups.id, salads.id] })).written
  await writeRecipe(input('b', { categoryIds: [soups.id] })).written
  await writeRecipe(input('c', { categoryIds: [salads.id] })).written
  deleteRecipe('b')
  await whenSaved()
  const before = { a: findRecipe('a')!.updated, c: findRecipe('c')!.updated }
  const db = getDatabase()!
  await db.put('recipes', { ...(await db.get('recipes', 'a'))!, dirty: false })

  expect(deleteCategory(soups.id)).toBe(true)
  expect(deleteCategory(soups.id)).toBe(false)
  await whenSaved()
  expect(findRecipe('a')).toMatchObject({ categoryIds: [salads.id], dirty: true })
  expect(findRecipe('a')!.updated).toBeGreaterThan(before.a)
  expect(trashedRecipes().find((item) => item.id === 'b')).toMatchObject({ categoryIds: [] })
  expect(findRecipe('c')!.updated).toBe(before.c)

  await restart(false)
  expect(names()).toEqual(['Salads'])
  expect(findRecipe('a')).toMatchObject({ categoryIds: [salads.id], dirty: true })
})

// ------------------------------------------------------------------------------- recipe input

test('writeRecipe takes categoryIds and tags directly; the legacy category name still works', async () => {
  await initLibrary({ defaultCategories: false })
  const soups = addCategory({ name: 'Soups' })
  const { recipe } = writeRecipe(input('a', { categoryIds: [soups.id], tags: ['  quick   and  easy ', 'QUICK AND EASY', 'vegan'] }))
  expect(recipe.categoryIds).toEqual([soups.id])
  expect(recipe.tags).toEqual(['quick and easy', 'vegan'])
  // The legacy name replaces the first category only.
  writeRecipe(input('a', { categoryIds: [soups.id, 'other'] }))
  expect(writeRecipe(input('a'), 'Salads').recipe.categoryIds).toEqual([allCategories()[1].id, 'other'])
  // Tags and categories not given keep their stored values.
  expect(findRecipe('a')!.tags).toEqual(['quick and easy', 'vegan'])
})

test('normalizeTags: trimmed, spaces collapsed, unique ignoring case, limited in length and count', () => {
  expect(normalizeTags([' a  b ', 'A B', '', '  ', 7, 'c'])).toEqual(['a b', 'c'])
  expect(normalizeTags('nope')).toEqual([])
  expect(normalizeTags(['x'.repeat(50)])).toEqual(['x'.repeat(MAX_TAG_LENGTH)])
  expect(normalizeTags(Array.from({ length: 30 }, (_, index) => `t${index}`))).toHaveLength(MAX_TAGS)
})
