import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { act, renderHook } from '@testing-library/react'
import { DEVICE_PREFIX, SETTINGS_KEY } from './db'
import {
  addCategory,
  deleteRecipe,
  getDatabase,
  initLibrary,
  markBackupDone,
  onLocalChange,
  patchRecipe,
  readSetting,
  reloadLibrary,
  restoreRecipe,
  saveDraft,
  useSetting,
  whenSaved,
  writeRecipe,
  writeSetting,
  allCategories,
  findRecipe,
  type Fridge,
  type RecipeInput,
} from './library'

function input(id: string, extra: Partial<RecipeInput> = {}): RecipeInput {
  return { id, title: `Recipe ${id}`, minutes: null, servings: null, ingredients: [], favorite: false, difficulty: null, taste: null, ...extra }
}

const counter = () => readSetting('recipeChangesSinceBackup', 0)

async function restart() {
  await whenSaved()
  await initLibrary({ defaultCategories: false })
}

beforeEach(async () => {
  localStorage.clear()
  vi.stubGlobal('indexedDB', new IDBFactory())
  await initLibrary({ defaultCategories: false })
})

afterEach(async () => {
  await whenSaved()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

// ------------------------------------------------------------------------------------- settings

test('readSetting gives the fallback until a value is written', () => {
  expect(readSetting('fridge', null)).toBeNull()
  expect(readSetting('anything', 5)).toBe(5)
})

test('synced settings live in ONE `settings` record with updated and dirty', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(5000)
  const fridge: Fridge = { have: ['egg'], alwaysHave: ['salt'], updated: 10 }
  expect(await writeSetting('fridge', fridge)).toBe(true)
  expect(await writeSetting('customProducts', [{ name: 'Tofu' }])).toBe(true)
  expect(readSetting('fridge', null)).toEqual(fridge)

  const stored = await getDatabase()!.get('meta', SETTINGS_KEY)
  expect(stored).toEqual({ values: { fridge, customProducts: [{ name: 'Tofu' }] }, updated: 5001, dirty: true })

  await restart()
  expect(readSetting('fridge', null)).toEqual(fridge)
  expect(readSetting('customProducts', [])).toEqual([{ name: 'Tofu' }])

  expect(await writeSetting('customProducts', undefined)).toBe(true)
  expect(readSetting('customProducts', 'gone')).toBe('gone')
})

test('a value that does not fit its key is refused and nothing changes', async () => {
  expect(await writeSetting('fridge', 'eggs')).toBe(false)
  expect(await writeSetting('lastBackupAt', -1)).toBe(false)
  expect(readSetting('fridge', null)).toBeNull()
  expect(await getDatabase()!.get('meta', SETTINGS_KEY)).toBeUndefined()
})

test('device-only values have their own meta keys and stay out of the synced record', async () => {
  expect(await markBackupDone(1234)).toBe(true)
  const db = getDatabase()!
  expect(await db.get('meta', `${DEVICE_PREFIX}lastBackupAt`)).toBe(1234)
  expect(await db.get('meta', `${DEVICE_PREFIX}recipeChangesSinceBackup`)).toBe(0)
  expect(await db.get('meta', SETTINGS_KEY)).toBeUndefined()
  await restart()
  expect(readSetting('lastBackupAt', null)).toBe(1234)
})

test('every recipe write, delete and restore counts towards the backup reminder', async () => {
  await writeRecipe(input('a')).written
  await writeRecipe(input('a', { title: 'Again' })).written
  patchRecipe('a', { favorite: true })
  deleteRecipe('a')
  restoreRecipe('a')
  await whenSaved()
  expect(counter()).toBe(5)
  expect(await getDatabase()!.get('meta', `${DEVICE_PREFIX}recipeChangesSinceBackup`)).toBe(5)
  await restart()
  expect(counter()).toBe(5)

  await markBackupDone(99)
  expect(counter()).toBe(0)
  await restart()
  expect(counter()).toBe(0)
  expect(readSetting('lastBackupAt', 0)).toBe(99)
})

test('useSetting re-renders when the setting changes', async () => {
  const { result } = renderHook(() => useSetting<Fridge | null>('fridge', null))
  expect(result.current).toBeNull()
  await act(async () => {
    await writeSetting('fridge', { have: ['milk'], alwaysHave: [], updated: 1 })
  })
  expect(result.current).toEqual({ have: ['milk'], alwaysHave: [], updated: 1 })
})

test('without IndexedDB settings are kept in localStorage', async () => {
  vi.stubGlobal('indexedDB', undefined)
  await initLibrary({ defaultCategories: false })
  expect(getDatabase()).toBeNull()
  expect(await writeSetting('fridge', { have: ['egg'], alwaysHave: [], updated: 1 })).toBe(true)
  expect(await markBackupDone(42)).toBe(true)
  await writeRecipe(input('a')).written
  await initLibrary({ defaultCategories: false })
  expect(readSetting('fridge', null)).toMatchObject({ have: ['egg'] })
  expect(readSetting('lastBackupAt', 0)).toBe(42)
  expect(counter()).toBe(1)
})

test('a failed settings write is reported and the old value comes back', async () => {
  const db = getDatabase()!
  vi.spyOn(db, 'put').mockRejectedValue(new Error('quota'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  expect(await writeSetting('fridge', { have: ['egg'], alwaysHave: [], updated: 1 })).toBe(false)
  expect(readSetting('fridge', null)).toBeNull()
})

// ---------------------------------------------------------------------------------- sync hooks

test('onLocalChange fires after durable app writes, not after reloads', async () => {
  const calls = vi.fn()
  const stop = onLocalChange(calls)
  await writeRecipe(input('a')).written
  expect(calls).toHaveBeenCalledTimes(1)
  addCategory({ name: 'Soups' })
  await whenSaved()
  expect(calls).toHaveBeenCalledTimes(2)
  await writeSetting('fridge', { have: [], alwaysHave: [], updated: 1 })
  expect(calls).toHaveBeenCalledTimes(3)
  await saveDraft('a', { title: 'x' })
  expect(calls).toHaveBeenCalledTimes(4)

  await reloadLibrary()
  await reloadLibrary({ recipes: ['a'], categories: true, settings: true })
  expect(calls).toHaveBeenCalledTimes(4)

  stop()
  await writeRecipe(input('b')).written
  expect(calls).toHaveBeenCalledTimes(4)
})

test('reloadLibrary picks up what someone else wrote to the database', async () => {
  await writeRecipe(input('a')).written
  await writeRecipe(input('gone')).written
  const db = getDatabase()!
  await db.put('recipes', { ...(await db.get('recipes', 'a'))!, title: 'From the cloud', dirty: false })
  await db.put('recipes', { ...(await db.get('recipes', 'a'))!, id: 'new', title: 'New one' })
  await db.delete('recipes', 'gone')
  await db.put('meta', { items: [{ id: 'c1', name: 'Cloud', emoji: '' }], updated: 7, dirty: false }, 'categories')
  await db.put('meta', { values: { fridge: { have: ['x'], alwaysHave: [], updated: 3 } }, updated: 8, dirty: false }, SETTINGS_KEY)

  await reloadLibrary({ recipes: ['a', 'gone', 'new'] })
  expect(findRecipe('a')).toMatchObject({ title: 'From the cloud', dirty: false })
  expect(findRecipe('new')?.title).toBe('New one')
  expect(findRecipe('gone')).toBeUndefined()
  expect(allCategories()).toEqual([])

  await reloadLibrary({ categories: true })
  expect(allCategories()).toEqual([{ id: 'c1', name: 'Cloud', emoji: '' }])
  expect(readSetting('fridge', null)).toBeNull()

  await reloadLibrary({ settings: true })
  expect(readSetting('fridge', null)).toMatchObject({ have: ['x'] })

  await db.put('recipes', { ...(await db.get('recipes', 'a'))!, title: 'Once more' })
  await reloadLibrary({ all: true })
  expect(findRecipe('a')?.title).toBe('Once more')
})

test('the library never writes the sync engine meta keys', async () => {
  const db = getDatabase()!
  await db.put('meta', { book: 1 } as never, 'sync.book')
  await db.put('meta', { state: 1 } as never, 'sync.state')
  await writeRecipe(input('a')).written
  addCategory({ name: 'A' })
  await writeSetting('fridge', { have: [], alwaysHave: [], updated: 1 })
  await markBackupDone(1)
  await reloadLibrary()
  await whenSaved()
  expect(await db.get('meta', 'sync.book')).toEqual({ book: 1 })
  expect(await db.get('meta', 'sync.state')).toEqual({ state: 1 })
})
