// @vitest-environment node
// Pictures need real Blobs in fake-indexeddb: jsdom's Blob does not survive its structured clone
// (see image-store.test.ts), Node's does. The screens' own tests run in jsdom.
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { strFromU8, unzipSync } from 'fflate'
import type { ImageCodec } from './image-process'
import {
  allCategories,
  deleteRecipe,
  getDatabase,
  findRecipe,
  getRecipeImage,
  importRecords,
  initLibrary,
  purgeRecipe,
  readSetting,
  trashedRecipes,
  whenSaved,
  writeRecipe,
  writeSetting,
} from './library'
import {
  REMIND_AFTER_CHANGES,
  REMIND_AFTER_DAYS,
  applyRestore,
  backupStatus,
  buildBackup,
  buildRecipeFile,
  deliverBackup,
  describeError,
  openKdiaryFile,
  planSettingsRestore,
  restorePlans,
  saveImportedRecipe,
} from './backup'
import { KdiaryError, backupFileName, exportBackup, exportRecipe, readKdiary, type ExportImage } from './kdiary'
import { CATEGORIES, NOW, borshch, borshchImages, imageBytes, recipe } from './kdiary/test-kit'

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

/** A picture of exactly this many bytes "does not decode". */
const BAD_SIZE = 222

const codec: ImageCodec = {
  decode: async (blob) => {
    if (blob.size === BAD_SIZE) throw new Error('not a picture')
    return { width: 800, height: 600, source: {} as CanvasImageSource, close: () => {} }
  },
  encode: async (_source, _w, _h, mime) => new Blob([new Uint8Array(100)], { type: mime }),
  toDataUrl: async (blob) => `data:${blob.type};base64,AAAA`,
}

const blobOf = (bytes: Uint8Array, type: string) => new Blob([bytes as Uint8Array<ArrayBuffer>], { type })
const stored = (images: ExportImage[]) =>
  images.map(({ id, recipeId, mime, width, height, bytes }) => ({ id, recipeId, mime, width, height, blob: blobOf(bytes, mime) }))

/** The diary holds the borshch with its two pictures and the two categories. */
async function seedBorshch() {
  await importRecords({ recipes: [borshch()], categories: CATEGORIES, images: stored(borshchImages()) }, { mode: 'merge' })
}

function stubShare(share: (data: ShareData) => Promise<void>, canShare = true) {
  vi.stubGlobal('navigator', { ...navigator, languages: ['en'], share: vi.fn(share), canShare: () => canShare })
}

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

describe('backup status', () => {
  const day = 86_400_000
  it('reminds when there never was a copy of a non-empty diary, after many changes or a long time', () => {
    expect(backupStatus({ lastBackupAt: undefined, recipeChangesSinceBackup: undefined }, 0, NOW).remind).toBeNull()
    expect(backupStatus({ lastBackupAt: undefined, recipeChangesSinceBackup: undefined }, 1, NOW).remind).toBe('never')
    const fresh = { lastBackupAt: NOW - day, recipeChangesSinceBackup: REMIND_AFTER_CHANGES - 1 }
    expect(backupStatus(fresh, 5, NOW)).toEqual({ lastBackupAt: NOW - day, changes: REMIND_AFTER_CHANGES - 1, remind: null })
    expect(backupStatus({ ...fresh, recipeChangesSinceBackup: REMIND_AFTER_CHANGES }, 5, NOW).remind).toBe('changes')
    expect(backupStatus({ lastBackupAt: NOW - REMIND_AFTER_DAYS * day, recipeChangesSinceBackup: 0 }, 5, NOW).remind).toBeNull()
    expect(backupStatus({ lastBackupAt: NOW - REMIND_AFTER_DAYS * day - 1, recipeChangesSinceBackup: 0 }, 5, NOW).remind).toBe('days')
    // Garbage in the setting counts as "no copy yet".
    expect(backupStatus({ lastBackupAt: 'soon', recipeChangesSinceBackup: -3 }, 1, NOW)).toEqual({ lastBackupAt: null, changes: 0, remind: 'never' })
  })
})

describe('saving a copy', () => {
  it('hands over a readable backup and marks it done only once it left', async () => {
    await seedBorshch()
    await writeSetting('recipeChangesSinceBackup', 7)
    const files: File[] = []
    stubShare(async (data) => void files.push(...(data.files ?? [])))

    const built = await buildBackup(NOW)
    expect(built.name).toBe(backupFileName(new Date(NOW)))
    expect(readSetting('lastBackupAt', null)).toBeNull()
    expect(await deliverBackup(built, { now: NOW + 5 })).toBe('shared')

    expect(files).toHaveLength(1)
    expect(files[0].name).toBe(built.name)
    expect(files[0].type).toBe('application/zip')
    const parsed = readKdiary(new Uint8Array(await files[0].arrayBuffer()))
    expect(parsed.kind).toBe('backup')
    expect(parsed.recipes.map((item) => item.id)).toEqual(['r-borshch'])
    expect(parsed.images.map((item) => item.id).sort()).toEqual(['img-a', 'img-cover'])
    expect(parsed.categories.map((item) => item.id)).toEqual(CATEGORIES.map((item) => item.id))
    expect(readSetting('lastBackupAt', null)).toBe(NOW + 5)
    expect(readSetting('recipeChangesSinceBackup', -1)).toBe(0)
  })

  it('a closed share sheet is not an error and marks nothing; a refused one asks for a new tap; others fail', async () => {
    await seedBorshch()
    const built = await buildBackup(NOW)
    stubShare(async () => {
      throw new DOMException('closed', 'AbortError')
    })
    expect(await deliverBackup(built)).toBe('cancelled')
    stubShare(async () => {
      throw new DOMException('no tap', 'NotAllowedError')
    })
    expect(await deliverBackup(built)).toBe('blocked')
    stubShare(async () => {
      throw new DOMException('broken', 'DataError')
    })
    await expect(deliverBackup(built)).rejects.toThrow('broken')
    expect(readSetting('lastBackupAt', null)).toBeNull()
  })
})

describe('restoring', () => {
  /** File: r1 (older than here), r2 (newer than here), r3 (not here). */
  async function threeWay() {
    await importRecords(
      { recipes: [recipe({ id: 'r1', title: 'Mine 1', updated: NOW - 1_000 }), recipe({ id: 'r2', title: 'Mine 2', updated: NOW - 9_000 })] },
      { mode: 'merge' },
    )
    const file = exportBackup({
      recipes: [
        recipe({ id: 'r1', title: 'File 1', updated: NOW - 5_000 }),
        recipe({ id: 'r2', title: 'File 2', updated: NOW - 2_000 }),
        recipe({ id: 'r3', title: 'File 3' }),
      ],
      categories: CATEGORIES,
      settings: {},
      images: [],
      now: NOW,
      appVersion: '1',
    })
    return readKdiary(file)
  }

  it('the preview has each strategy’s numbers', async () => {
    const plans = await restorePlans(await threeWay(), NOW)
    expect(plans.skip.summary).toEqual({ added: 1, replaced: 0, skipped: 2, copied: 0 })
    expect(plans['replace-newer'].summary).toEqual({ added: 1, replaced: 1, skipped: 1, copied: 0 })
    expect(plans.copies.summary).toEqual({ added: 1, replaced: 0, skipped: 0, copied: 2 })
  })

  it('writes exactly the chosen plan and nothing else', async () => {
    const plans = await restorePlans(await threeWay(), NOW)
    const result = await applyRestore(plans['replace-newer'], { codec })
    expect(result).toMatchObject({ written: 2, images: 0, failedImages: 0 })
    expect(findRecipe('r1')!.title).toBe('Mine 1')
    expect(findRecipe('r2')!.title).toBe('File 2')
    expect(findRecipe('r3')!.title).toBe('File 3')
    expect(allCategories().map((item) => item.id)).toEqual(CATEGORIES.map((item) => item.id))
  })

  it('survives a picture that does not decode: left out and counted, the rest is stored', async () => {
    const good = imageBytes('image/webp', 300, 1)
    const bad = imageBytes('image/png', BAD_SIZE, 2)
    const withPictures = recipe({ id: 'rp', imageIds: ['good', 'bad'], coverImageId: 'bad', coverThumb: 'data:image/png;base64,AAAA' })
    const file = exportBackup({
      recipes: [withPictures],
      categories: [],
      settings: {},
      images: [
        { id: 'good', recipeId: 'rp', mime: 'image/webp', width: 10, height: 10, bytes: good },
        { id: 'bad', recipeId: 'rp', mime: 'image/png', width: 10, height: 10, bytes: bad },
      ],
      now: NOW,
      appVersion: '1',
    })
    const plans = await restorePlans(readKdiary(file), NOW)
    const progress: [number, number][] = []
    const result = await applyRestore(plans.skip, { codec, onProgress: (done, total) => progress.push([done, total]) })
    expect(result).toMatchObject({ written: 1, images: 1, failedImages: 1 })
    expect(progress).toEqual([
      [0, 2],
      [1, 2],
      [2, 2],
    ])
    const restored = findRecipe('rp')!
    expect(restored.imageIds).toEqual(['good'])
    expect(restored.coverImageId).toBeNull()
    expect(restored.coverThumb).toBeNull()
    expect((await getRecipeImage('good'))?.recipeId).toBe('rp')
    expect(await getRecipeImage('bad')).toBeNull()
  })

  it('a picture that fails to decode keeps its reference when the recipe already has that picture here', async () => {
    const original = imageBytes('image/webp', 300, 1)
    const mine = recipe({ id: 'rk', title: 'Here', updated: NOW - 9_000, imageIds: ['p'], coverImageId: 'p', coverThumb: 'data:image/webp;base64,AAAA' })
    await importRecords({ recipes: [mine], images: stored([{ id: 'p', recipeId: 'rk', mime: 'image/webp', width: 10, height: 10, bytes: original }]) }, { mode: 'merge' })
    const file = exportBackup({
      recipes: [{ ...mine, title: 'From the file', updated: NOW - 1_000 }],
      categories: [],
      settings: {},
      images: [{ id: 'p', recipeId: 'rk', mime: 'image/png', width: 10, height: 10, bytes: imageBytes('image/png', BAD_SIZE, 3) }],
      now: NOW,
      appVersion: '1',
    })
    const plans = await restorePlans(readKdiary(file), NOW)
    const result = await applyRestore(plans['replace-newer'], { codec })
    expect(result).toMatchObject({ written: 1, images: 0, failedImages: 1 })
    expect(findRecipe('rk')).toMatchObject({ title: 'From the file', imageIds: ['p'], coverImageId: 'p', coverThumb: 'data:image/webp;base64,AAAA' })
    const kept = await getRecipeImage('p')
    expect(kept?.recipeId).toBe('rk')
    expect(kept?.blob.size).toBe(original.length)
  })

  it('the merge writes no picture of a recipe it skipped', async () => {
    await importRecords({ recipes: [recipe({ id: 'rs', updated: NOW })] }, { mode: 'merge' })
    const { written } = await importRecords(
      {
        recipes: [recipe({ id: 'rs', updated: NOW - 5 }), recipe({ id: 'rn' })],
        images: stored([
          { id: 'q-skipped', recipeId: 'rs', mime: 'image/webp', width: 1, height: 1, bytes: imageBytes('image/webp') },
          { id: 'q-new', recipeId: 'rn', mime: 'image/webp', width: 1, height: 1, bytes: imageBytes('image/webp') },
        ]),
      },
      { mode: 'merge' },
    )
    expect(written).toBe(1)
    expect(await getRecipeImage('q-skipped')).toBeNull()
    expect((await getRecipeImage('q-new'))?.recipeId).toBe('rn')
  })

  it('brings back a recipe whose only trace here is a purged tombstone', async () => {
    await writeRecipe({ id: 'gone', title: 'Gone', minutes: null, servings: null, ingredients: [], favorite: false, difficulty: null, taste: null }).written
    const old = findRecipe('gone')!
    deleteRecipe('gone')
    purgeRecipe('gone')
    await whenSaved()
    const file = exportBackup({ recipes: [{ ...old, title: 'Gone, back' }], categories: [], settings: {}, images: [], now: NOW, appVersion: '1' })
    const plans = await restorePlans(readKdiary(file), Date.now())
    expect(plans.skip.summary.added).toBe(1)
    await applyRestore(plans.skip, { codec })
    expect(findRecipe('gone')).toMatchObject({ title: 'Gone, back', deleted: false })
    expect(trashedRecipes()).toEqual([])
  })

  it('a garbage file is refused with a sentence, before anything is planned', async () => {
    localStorage.setItem('kd.lang', 'en')
    const failure = await openKdiaryFile(new Blob(['hello, not a zip'])).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(KdiaryError)
    expect(describeError(failure)).toBe('This is not a Kitchen Diary file.')
    localStorage.setItem('kd.lang', 'uk')
    expect(describeError(failure)).toBe('Це не файл Kitchen Diary.')
  })
})

describe('someone else’s recipe', () => {
  const sharedBorshch = () =>
    readKdiary(
      exportRecipe({
        recipe: borshch(),
        categoryNames: ['супи', 'Нова категорія'],
        authorName: 'Оля',
        images: borshchImages(),
        now: NOW - 50_000,
        appVersion: '1',
      }),
    )

  it('is saved with new ids, its pictures re-encoded, its categories matched or created', async () => {
    await importRecords({ recipes: [], categories: CATEGORIES }, { mode: 'merge' })
    const { id, failedImages } = await saveImportedRecipe(sharedBorshch(), { createCategories: true, codec, now: NOW })
    expect(failedImages).toBe(0)
    expect(id).not.toBe('r-borshch')
    const saved = findRecipe(id)!
    expect(saved.title).toBe(borshch().title)
    expect(saved.source).toEqual({ kind: 'imported', authorName: 'Оля', importedAt: NOW })
    expect(saved).toMatchObject({ favorite: false, difficulty: null, taste: null })
    const created = allCategories().find((item) => item.name === 'Нова категорія')!
    expect(saved.categoryIds).toEqual(['cat-soup', created.id])
    expect(saved.imageIds).toHaveLength(2)
    expect(saved.imageIds).not.toContain('img-a')
    for (const imageId of saved.imageIds) expect((await getRecipeImage(imageId))?.recipeId).toBe(id)
    // The thumbnail is made here from the re-encoded cover, not taken from the file.
    expect(saved.coverThumb).toBe('data:image/webp;base64,AAAA')
  })

  it('the same file saved twice makes two separate recipes with their own pictures', async () => {
    const file = sharedBorshch()
    const first = await saveImportedRecipe(file, { createCategories: false, codec, now: NOW })
    const second = await saveImportedRecipe(file, { createCategories: false, codec, now: NOW })
    expect(first.id).not.toBe(second.id)
    const a = findRecipe(first.id)!
    const b = findRecipe(second.id)!
    expect(a.title).toBe(b.title)
    expect(a.imageIds.filter((id) => b.imageIds.includes(id))).toEqual([])
    for (const id of b.imageIds) expect((await getRecipeImage(id))?.recipeId).toBe(second.id)
  })

  it('creates no category when the person said no', async () => {
    await importRecords({ recipes: [], categories: CATEGORIES }, { mode: 'merge' })
    const { id } = await saveImportedRecipe(sharedBorshch(), { createCategories: false, codec, now: NOW })
    expect(findRecipe(id)!.categoryIds).toEqual(['cat-soup'])
    expect(allCategories()).toHaveLength(CATEGORIES.length)
  })
})

describe('sharing a recipe as a file', () => {
  it('holds this recipe only, without ratings, favourite, dates or anything of the diary', async () => {
    await seedBorshch()
    await importRecords({ recipes: [recipe({ id: 'other', title: 'Other' })] }, { mode: 'merge' })
    await writeSetting('theme', 'rose')
    const built = await buildRecipeFile(findRecipe('r-borshch')!, '  Оля  ', NOW)
    expect(built.name).toMatch(/\.kdiary$/)
    const files = unzipSync(built.bytes)
    expect(Object.keys(files).sort()).toEqual(['images.json', 'images/img-a.jpg', 'images/img-cover.webp', 'manifest.json', 'recipes/r-borshch.json'])
    const shared = JSON.parse(strFromU8(files['recipes/r-borshch.json']))
    for (const field of ['favorite', 'difficulty', 'taste', 'deleted', 'purged', 'dirty', 'created', 'updated', 'source', 'categoryIds']) {
      expect(shared).not.toHaveProperty(field)
    }
    expect(shared.categoryNames).toEqual(['Супи'])
    expect(shared.authorName).toBe('Оля')
    const everything = Object.entries(files)
      .filter(([name]) => name.endsWith('.json'))
      .map(([, bytes]) => strFromU8(bytes))
      .join('\n')
    expect(everything).not.toContain('Other')
    expect(everything).not.toContain('rose')

    const anonymous = unzipSync((await buildRecipeFile(findRecipe('r-borshch')!, '   ', NOW)).bytes)
    expect(strFromU8(anonymous['recipes/r-borshch.json'])).not.toContain('authorName')
  })
})

describe('restoring settings', () => {
  const backupWith = (settings: Record<string, unknown>) =>
    readKdiary(exportBackup({ recipes: [recipe({ id: 'rx' })], categories: [], settings, images: [], now: NOW, appVersion: '1' }))

  const fileSettings = {
    customProducts: [
      { id: 'p1', name: 'Theirs', kcal: 1 },
      { id: 'p2', name: 'New', kcal: 50, protein: 3, evil: '<script>' },
      { id: '', name: 'No id', kcal: 1 },
      { id: 'p3', name: 'No kcal' },
      'junk',
    ],
    fridge: { have: ['milk ', 'Eggs', ''], alwaysHave: ['Salt', 'Oil'], updated: 9_000_000_000_000 },
    theme: 'mono',
    lastBackupAt: 1,
    somethingNew: 3,
  }

  async function localSettings() {
    await writeSetting('customProducts', [{ id: 'p1', name: 'Mine', kcal: 100 }])
    await writeSetting('fridge', { have: ['Milk'], alwaysHave: ['salt'], updated: 5 })
  }

  it('merges own products by id and the fridge lists as sets: what is here stays, the rest is added', async () => {
    await localSettings()
    const parsed = backupWith(fileSettings)
    expect(planSettingsRestore(parsed.settings).added).toEqual({ products: 1, have: 1, alwaysHave: 1 })
    const before = (await getDatabase()!.get('meta', 'settings')) as { updated: number }
    const plans = await restorePlans(parsed, Date.now())
    const result = await applyRestore(plans.skip, { codec, settings: parsed.settings })
    expect(result.settings).toEqual({ products: 1, have: 1, alwaysHave: 1 })
    expect(readSetting('customProducts', null)).toEqual([
      { id: 'p1', name: 'Mine', kcal: 100 },
      { id: 'p2', name: 'New', kcal: 50, protein: 3 },
    ])
    const fridge = readSetting<{ have: string[]; alwaysHave: string[]; updated: number }>('fridge', { have: [], alwaysHave: [], updated: 0 })
    expect(fridge.have).toEqual(['Milk', 'Eggs'])
    expect(fridge.alwaysHave).toEqual(['salt', 'Oil'])
    // The file's far-future date is not taken.
    expect(fridge.updated).toBeLessThan(Date.now() + 1_000)
    // Keys that are not restored: device-only, outside the record, or unknown.
    expect(readSetting('lastBackupAt', null)).toBeNull()
    expect(readSetting('theme', null)).toBeNull()
    expect(readSetting('somethingNew', null)).toBeNull()
    // Stored in the same write, dirty, with a fresh `updated` for the sync.
    await restart()
    const record = (await getDatabase()!.get('meta', 'settings')) as { values: Record<string, unknown>; updated: number; dirty: boolean }
    expect(record.dirty).toBe(true)
    expect(record.updated).toBeGreaterThan(before.updated)
    expect(record.values.customProducts).toHaveLength(2)
    expect(findRecipe('rx')).toBeDefined()
  })

  it('a fridge not set here takes the file’s lists', async () => {
    const parsed = backupWith({ fridge: { have: ['Eggs'], alwaysHave: ['Oil'], updated: 1 } })
    await applyRestore((await restorePlans(parsed, NOW)).skip, { codec, settings: parsed.settings })
    expect(readSetting('fridge', null)).toMatchObject({ have: ['Eggs'], alwaysHave: ['Oil'] })
  })

  it('a value set here is never replaced or removed, and unreadable values are ignored', async () => {
    await localSettings()
    await writeSetting('somethingNew', 'mine')
    const parsed = backupWith({ customProducts: { not: 'a list' }, fridge: 'nonsense', somethingNew: 'theirs' })
    expect(planSettingsRestore(parsed.settings)).toEqual({ patch: {}, added: { products: 0, have: 0, alwaysHave: 0 } })
    const before = await getDatabase()!.get('meta', 'settings')
    await applyRestore((await restorePlans(parsed, NOW)).skip, { codec, settings: parsed.settings })
    expect(await getDatabase()!.get('meta', 'settings')).toEqual(before)
    expect(readSetting('somethingNew', null)).toBe('mine')
    expect(readSetting('customProducts', null)).toEqual([{ id: 'p1', name: 'Mine', kcal: 100 }])
  })

  it('all or nothing: a failed write leaves recipes and settings as they were', async () => {
    await localSettings()
    const parsed = backupWith(fileSettings)
    const plans = await restorePlans(parsed, NOW)
    const before = await getDatabase()!.get('meta', 'settings')
    // The settings record is refused after the recipe was already put in the same transaction.
    const original = IDBObjectStore.prototype.put
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
      if (this.name === 'meta' && key === 'settings') throw new DOMException('disk full', 'QuotaExceededError')
      return original.call(this, value, key)
    })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(applyRestore(plans.skip, { codec, settings: parsed.settings })).rejects.toThrow('disk full')
    vi.restoreAllMocks()
    expect(findRecipe('rx')).toBeUndefined()
    expect(readSetting('customProducts', null)).toEqual([{ id: 'p1', name: 'Mine', kcal: 100 }])
    expect(await getDatabase()!.get('meta', 'settings')).toEqual(before)
  })
})
