// @vitest-environment node
// jsdom's Blob does not survive fake-indexeddb's structured clone (it comes back as {});
// Node's own Blob does, as a browser's does. The store needs no DOM.
import 'fake-indexeddb/auto'
import { deleteDB } from 'idb'
import { DB_NAME, openDatabase, type KitchenDB } from './db'
import {
  deleteImages,
  deleteImagesOf,
  getImage,
  imagesSize,
  listImagesOf,
  orphanImageIds,
  putImage,
  type NewImage,
} from './image-store'

let db: KitchenDB

beforeEach(async () => {
  db = await openDatabase()
})

afterEach(async () => {
  db.close()
  await deleteDB(DB_NAME)
})

const image = (id: string, recipeId: string, bytes = 10): NewImage => ({
  id,
  recipeId,
  blob: new Blob([new Uint8Array(bytes)], { type: 'image/webp' }),
  mime: 'image/webp',
  width: 1600,
  height: 1200,
})

test('putImage stores the record with updated and dirty', async () => {
  const saved = await putImage(db, image('i1', 'r1'), 1234)
  expect(saved).toMatchObject({ id: 'i1', recipeId: 'r1', mime: 'image/webp', width: 1600, height: 1200, updated: 1234, dirty: true })
  const read = await getImage(db, 'i1')
  expect(read).toMatchObject({ id: 'i1', recipeId: 'r1', updated: 1234, dirty: true })
  expect(read!.blob.size).toBe(10)
  expect(await getImage(db, 'nope')).toBeNull()
})

test('putImage replaces a picture with the same id', async () => {
  await putImage(db, image('i1', 'r1', 10), 1)
  await putImage(db, image('i1', 'r1', 20), 2)
  expect((await getImage(db, 'i1'))!.blob.size).toBe(20)
  expect(await listImagesOf(db, 'r1')).toHaveLength(1)
})

test('listImagesOf and deleteImagesOf work by recipe', async () => {
  await putImage(db, image('a', 'r1'))
  await putImage(db, image('b', 'r1'))
  await putImage(db, image('c', 'r2'))
  expect((await listImagesOf(db, 'r1')).map((i) => i.id).sort()).toEqual(['a', 'b'])
  expect(await deleteImagesOf(db, 'r1')).toBe(2)
  expect(await listImagesOf(db, 'r1')).toEqual([])
  expect((await listImagesOf(db, 'r2')).map((i) => i.id)).toEqual(['c'])
  expect(await deleteImagesOf(db, 'none')).toBe(0)
})

test('deleteImages deletes the given ids and ignores unknown ones', async () => {
  await putImage(db, image('a', 'r1'))
  await putImage(db, image('b', 'r1'))
  await deleteImages(db, ['a', 'zzz', 'a'])
  await deleteImages(db, [])
  expect((await listImagesOf(db, 'r1')).map((i) => i.id)).toEqual(['b'])
})

test('imagesSize sums the bytes of every picture', async () => {
  expect(await imagesSize(db)).toBe(0)
  await putImage(db, image('a', 'r1', 100))
  await putImage(db, image('b', 'r2', 250))
  expect(await imagesSize(db)).toBe(350)
})

test('orphanImageIds lists pictures no live recipe refers to', async () => {
  await putImage(db, image('a', 'r1'))
  await putImage(db, image('b', 'r1'))
  await putImage(db, image('c', 'r2'))
  expect((await orphanImageIds(db, new Set(['b']))).sort()).toEqual(['a', 'c'])
  expect(await orphanImageIds(db, ['a', 'b', 'c'])).toEqual([])
})
