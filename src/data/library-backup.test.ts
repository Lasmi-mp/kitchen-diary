// @vitest-environment node
// Node's Blob survives fake-indexeddb's structured clone; jsdom's does not (see image-store.test.ts).
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { CATEGORIES_KEY } from './db'
import {
  addCategory,
  allCategories,
  allRecipes,
  deleteCategory,
  deleteRecipe,
  exportSnapshot,
  findRecipe,
  getDatabase,
  importRecords,
  initLibrary,
  purgeRecipe,
  readSetting,
  trashedRecipes,
  whenSaved,
  writeRecipe,
  writeSetting,
  type RecipeInput,
} from './library'

function memoryStorage(): Storage {
  const data = new Map<string, string>()
  return {
    get length() {
      return data.size
    },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (index) => [...data.keys()][index] ?? null,
    removeItem: (key) => void data.delete(key),
    setItem: (key, value) => void data.set(key, String(value)),
  }
}

function input(id: string, extra: Partial<RecipeInput> = {}): RecipeInput {
  return { id, title: `Recipe ${id}`, minutes: null, servings: null, ingredients: [], favorite: false, difficulty: null, taste: null, ...extra }
}

/** A recipe as a backup file holds it. */
function fileRecipe(id: string, updated: number, extra: Record<string, unknown> = {}) {
  return { id, schemaVersion: 2, title: `File ${id}`, created: 1, updated, dirty: false, ...extra }
}

const image = (id: string, recipeId: string) => ({
  id,
  recipeId,
  blob: new Blob([new Uint8Array(10)], { type: 'image/webp' }),
  mime: 'image/webp',
  width: 10,
  height: 10,
  updated: 5,
  dirty: false,
})

async function restart() {
  await whenSaved()
  await initLibrary({ defaultCategories: false })
}

beforeEach(async () => {
  vi.stubGlobal('localStorage', memoryStorage())
  vi.stubGlobal('indexedDB', new IDBFactory())
  await initLibrary({ defaultCategories: false })
})

afterEach(async () => {
  await whenSaved()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

test('exportSnapshot holds live and trashed recipes, categories, pictures and synced settings', async () => {
  addCategory({ name: 'Soups' })
  await writeRecipe(input('live')).written
  await writeRecipe(input('trashed')).written
  await writeRecipe(input('purged')).written
  deleteRecipe('trashed')
  deleteRecipe('purged')
  purgeRecipe('purged')
  await writeSetting('fridge', { have: ['egg'], alwaysHave: [], updated: 1 })
  await getDatabase()!.put('images', image('img1', 'live'))

  const snapshot = await exportSnapshot()
  expect(snapshot.recipes.map((item) => item.id).sort()).toEqual(['live', 'trashed'])
  expect(snapshot.recipes.find((item) => item.id === 'trashed')?.deleted).toBe(true)
  expect(snapshot.categories.map((item) => item.name)).toEqual(['Soups'])
  expect(snapshot.images.map((item) => item.id)).toEqual(['img1'])
  expect(snapshot.images[0].blob.size).toBe(10)
  expect(snapshot.settings).toEqual({ fridge: { have: ['egg'], alwaysHave: [], updated: 1 } })
})

test('merge: a recipe from the file wins only when it is newer; everything comes in dirty', async () => {
  await writeRecipe(input('mine')).written
  const mine = findRecipe('mine')!
  const { written } = await importRecords(
    {
      recipes: [fileRecipe('mine', mine.updated - 1), fileRecipe('newer', 10), fileRecipe('newer', 20, { title: 'Latest' }), { no: 'id' }],
      categories: [{ id: 'c1', name: 'Cloud' }],
      images: [image('img1', 'newer'), { id: 'broken' }],
    },
    { mode: 'merge' },
  )
  expect(written).toBe(1)
  expect(findRecipe('mine')!.title).toBe('Recipe mine')
  expect(findRecipe('newer')).toMatchObject({ title: 'Latest', updated: 20, dirty: true })
  expect(allCategories().map((item) => item.id)).toEqual(['c1'])

  await restart()
  expect(findRecipe('newer')).toMatchObject({ title: 'Latest', dirty: true })
  expect(await getDatabase()!.get('images', 'img1')).toMatchObject({ recipeId: 'newer', dirty: true })
  expect(await getDatabase()!.get('meta', CATEGORIES_KEY)).toMatchObject({ dirty: true })

  // A newer copy of my own recipe replaces it.
  await importRecords({ recipes: [fileRecipe('mine', mine.updated + 100)] }, { mode: 'merge' })
  expect(findRecipe('mine')!.title).toBe('File mine')
})

test('replace: the file becomes the diary; recipes not in it go to the trash, nothing is erased', async () => {
  addCategory({ name: 'Old' })
  await writeRecipe(input('kept')).written
  await writeRecipe(input('other')).written
  const kept = findRecipe('kept')!

  const { written } = await importRecords(
    { recipes: [fileRecipe('kept', 1), fileRecipe('fresh', 2)], categories: [{ id: 'c1', name: 'New' }] },
    { mode: 'replace' },
  )
  expect(written).toBe(2)
  // An older copy still replaces mine, and still reads as a later change for sync.
  expect(findRecipe('kept')).toMatchObject({ title: 'File kept', dirty: true })
  expect(findRecipe('kept')!.updated).toBeGreaterThan(kept.updated)
  expect(allRecipes().map((item) => item.id).sort()).toEqual(['fresh', 'kept'])
  expect(trashedRecipes().map((item) => item.id)).toEqual(['other'])
  expect(allCategories().map((item) => item.name)).toEqual(['New'])

  await restart()
  expect(trashedRecipes().map((item) => item.id)).toEqual(['other'])
  expect(allCategories().map((item) => item.name)).toEqual(['New'])
})

test('an import that fails part-way stores nothing and leaves the diary as it was', async () => {
  addCategory({ name: 'Soups' })
  await writeRecipe(input('mine')).written
  const before = { recipes: allRecipes(), categories: allCategories() }

  // The images store refuses the last picture, after the recipes and categories were queued.
  const original = IDBObjectStore.prototype.put
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
    if (this.name === 'images' && (value as { id?: string }).id === 'bad') throw new DOMException('refused', 'DataError')
    return original.call(this, value, key)
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})

  await expect(
    importRecords(
      { recipes: [fileRecipe('a', 5), fileRecipe('b', 5)], categories: [{ id: 'c9', name: 'New' }], images: [image('good', 'a'), image('bad', 'a')] },
      { mode: 'replace' },
    ),
  ).rejects.toThrow()

  expect(allRecipes()).toEqual(before.recipes)
  expect(allCategories()).toEqual(before.categories)
  vi.restoreAllMocks()

  await restart()
  expect(allRecipes().map((item) => item.id)).toEqual(['mine'])
  expect(trashedRecipes()).toEqual([])
  expect(allCategories().map((item) => item.name)).toEqual(['Soups'])
  const db = getDatabase()!
  expect(await db.getAllKeys('images')).toEqual([])
  expect(await db.get('recipes', 'a')).toBeUndefined()
})

test('import does not count towards the backup reminder', async () => {
  await importRecords({ recipes: [fileRecipe('a', 5)] }, { mode: 'merge' })
  expect(readSetting('recipeChangesSinceBackup', 0)).toBe(0)
})

test('without IndexedDB recipes and categories are imported into localStorage', async () => {
  vi.stubGlobal('indexedDB', undefined)
  await initLibrary({ defaultCategories: false })
  await importRecords({ recipes: [fileRecipe('a', 5)], categories: [{ id: 'c1', name: 'One' }] }, { mode: 'merge' })
  await initLibrary({ defaultCategories: false })
  expect(findRecipe('a')?.title).toBe('File a')
  expect(allCategories().map((item) => item.id)).toEqual(['c1'])
})

test('a change that fails part-way is not half stored (deleting a category from two recipes)', async () => {
  const soups = addCategory({ name: 'Soups' })
  await writeRecipe(input('a', { categoryIds: [soups.id] })).written
  await writeRecipe(input('b', { categoryIds: [soups.id] })).written
  const original = IDBObjectStore.prototype.put
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
    if (this.name === 'recipes' && (value as { id?: string }).id === 'b') throw new DOMException('refused', 'DataCloneError')
    return original.call(this, value, key)
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  deleteCategory(soups.id)
  await whenSaved()
  // Rolled back in memory…
  expect(allCategories().map((item) => item.name)).toEqual(['Soups'])
  expect(findRecipe('a')!.categoryIds).toEqual([soups.id])
  vi.restoreAllMocks()
  // …and nothing of it reached the database.
  await restart()
  expect(allCategories().map((item) => item.name)).toEqual(['Soups'])
  expect(findRecipe('a')!.categoryIds).toEqual([soups.id])
  expect(findRecipe('b')!.categoryIds).toEqual([soups.id])
})
