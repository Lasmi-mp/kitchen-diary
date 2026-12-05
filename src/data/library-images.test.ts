// @vitest-environment node
// Pictures need real Blobs in fake-indexeddb: jsdom's Blob does not survive its structured clone
// (see image-store.test.ts), Node's does. The library needs no DOM for this.
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import type { RichDoc } from './model'
import { MAX_IMAGES_PER_RECIPE, type ImageCodec } from './image-process'
import {
  addRecipeImage,
  collectUnusedImages,
  deleteRecipe,
  findRecipe,
  getDatabase,
  getRecipeImage,
  imagesSize,
  initLibrary,
  purgeRecipe,
  saveDraft,
  whenSaved,
  writeRecipe,
  type RecipeInput,
} from './library'
import { IMAGE_ID_PATTERN } from '../domain/doc'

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

const codec: ImageCodec = {
  decode: async () => ({ width: 2000, height: 1500, source: {} as CanvasImageSource, close: () => {} }),
  encode: async (_source, w, h, mime) => new Blob([new Uint8Array(Math.max(1, Math.round((w * h) / 100)))], { type: mime }),
  toDataUrl: async (blob) => `data:${blob.type};base64,AAAA`,
}

const photo = (type = 'image/jpeg', size = 1000) => new Blob([new Uint8Array(size)], { type })

const docWith = (...ids: string[]): RichDoc => ({
  type: 'doc',
  content: [{ type: 'paragraph' }, ...ids.map((imageId) => ({ type: 'image', attrs: { imageId } }))],
})

function input(id: string, extra: Partial<RecipeInput> = {}): RecipeInput {
  return { id, title: `Recipe ${id}`, minutes: null, servings: null, ingredients: [], favorite: false, difficulty: null, taste: null, ...extra }
}

async function add(recipeId: string): Promise<string> {
  const result = await addRecipeImage(recipeId, photo(), codec)
  if (!('id' in result)) throw new Error(`no picture: ${result.error}`)
  return result.id
}

async function storedIds(): Promise<string[]> {
  return ((await getDatabase()!.getAllKeys('images')) as string[]).sort()
}

/** Lets the quiet clean-up after a write run, then waits for the queue. */
async function settle() {
  await whenSaved()
  await new Promise((resolve) => setTimeout(resolve, 0))
  await whenSaved()
  await imagesSize()
}

beforeEach(async () => {
  vi.stubGlobal('localStorage', memoryStorage())
  vi.stubGlobal('indexedDB', new IDBFactory())
  await initLibrary({ defaultCategories: false })
})

afterEach(async () => {
  await whenSaved()
  vi.unstubAllGlobals()
})

test('addRecipeImage keeps a picture for a recipe that is not saved yet', async () => {
  const result = await addRecipeImage('new-recipe', photo(), codec)
  expect(result).toEqual({ id: expect.stringMatching(IMAGE_ID_PATTERN) })
  const id = (result as { id: string }).id
  const stored = await getRecipeImage(id)
  expect(stored).toMatchObject({ id, recipeId: 'new-recipe', dirty: true })
  expect(stored!.blob.size).toBeGreaterThan(0)
  expect(await imagesSize()).toBe(stored!.blob.size)
  expect(await getRecipeImage('missing')).toBeNull()
})

test('addRecipeImage answers with the reason when it cannot keep the picture', async () => {
  expect(await addRecipeImage('r', new Blob(['text'], { type: 'text/plain' }), codec)).toEqual({ error: 'not-image' })
  expect(await addRecipeImage('r', new Blob([]), codec)).toEqual({ error: 'not-image' })
  const huge: ImageCodec = { ...codec, decode: async () => ({ width: 10000, height: 10000, source: {} as CanvasImageSource, close: () => {} }) }
  expect(await addRecipeImage('r', photo(), huge)).toEqual({ error: 'too-large' })
  const broken: ImageCodec = { ...codec, encode: async () => null }
  expect(await addRecipeImage('r', photo(), broken)).toEqual({ error: 'failed' })
  expect(await storedIds()).toEqual([])
})

test(`addRecipeImage stops at ${MAX_IMAGES_PER_RECIPE} pictures per recipe`, async () => {
  for (let i = 0; i < MAX_IMAGES_PER_RECIPE; i++) await add('r')
  expect(await addRecipeImage('r', photo(), codec)).toEqual({ error: 'limit' })
  // Another recipe has its own allowance.
  expect(await addRecipeImage('other', photo(), codec)).toHaveProperty('id')
})

test('the limit holds for pictures added at the same time', async () => {
  for (let i = 0; i < MAX_IMAGES_PER_RECIPE - 1; i++) await add('r')
  const results = await Promise.all([addRecipeImage('r', photo(), codec), addRecipeImage('r', photo(), codec)])
  expect(results.filter((item) => 'id' in item)).toHaveLength(1)
  expect(results.filter((item) => 'error' in item)).toEqual([{ error: 'limit' }])
})

test('without the database pictures cannot be kept', async () => {
  vi.stubGlobal('indexedDB', undefined)
  await initLibrary({ defaultCategories: false })
  expect(getDatabase()).toBeNull()
  expect(await addRecipeImage('r', photo(), codec)).toEqual({ error: 'failed' })
  expect(await imagesSize()).toBe(0)
  expect(await getRecipeImage('x')).toBeNull()
})

test('writeRecipe derives imageIds from the text and the cover; no cover means no thumbnail', async () => {
  const a = await add('r')
  const b = await add('r')
  const { recipe } = writeRecipe(
    input('r', { content: docWith(a), coverImageId: b, coverThumb: 'data:image/jpeg;base64,AA', imageIds: ['bogus'] } as Partial<RecipeInput>),
  )
  expect([...recipe.imageIds].sort()).toEqual([a, b].sort())
  expect(recipe.coverThumb).toBe('data:image/jpeg;base64,AA')

  const second = writeRecipe(input('r', { coverImageId: null })).recipe
  expect(second.coverImageId).toBeNull()
  expect(second.coverThumb).toBeNull()
  expect(second.imageIds).toEqual([a])

  // A thumbnail without a cover is never kept.
  expect(writeRecipe(input('s', { coverThumb: 'data:image/jpeg;base64,AA' })).recipe.coverThumb).toBeNull()
})

test('pictures dropped from a saved recipe are deleted once the new version is stored', async () => {
  const a = await add('r')
  const b = await add('r')
  await writeRecipe(input('r', { content: docWith(a, b) })).written
  await settle()
  expect(await storedIds()).toEqual([a, b].sort())

  await writeRecipe(input('r', { content: docWith(a) })).written
  await settle()
  expect(await storedIds()).toEqual([a])
  expect(findRecipe('r')!.imageIds).toEqual([a])
})

test('collectUnusedImages spares pictures a draft or the open form still shows', async () => {
  const inDraft = await add('r')
  const open = await add('r')
  const unused = await add('r')
  expect(await saveDraft('r', { content: docWith(inDraft) })).toBe(true)

  expect(await collectUnusedImages('r', [open])).toBe(1)
  expect(await storedIds()).toEqual([inDraft, open].sort())
  expect(await storedIds()).not.toContain(unused)
})

test('the trash keeps pictures; purging deletes them, except ones another recipe still uses', async () => {
  const own = await add('r')
  const shared = await add('r')
  await writeRecipe(input('r', { content: docWith(own, shared) })).written
  // A copy of the recipe that shows the same picture.
  await writeRecipe(input('copy', { content: docWith(shared) })).written
  await settle()

  deleteRecipe('r')
  await settle()
  expect(await collectUnusedImages('r')).toBe(0)
  expect(await storedIds()).toEqual([own, shared].sort())

  purgeRecipe('r')
  await settle()
  expect(await storedIds()).toEqual([shared])
})
