import { strFromU8, unzipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import type { Recipe } from '../model'
import {
  BACKUP_LIMITS,
  KdiaryError,
  SHARED_LIMITS,
  backupFileName,
  exportBackup,
  exportRecipe,
  planBackupRestore,
  planRecipeImport,
  readKdiary,
  recipeFileName,
  type ParsedFile,
} from './index'
import { imageIdsInDoc as docImageIds } from '../recipe-images'
import { CATEGORIES, NOW, borshch, borshchImages, ids, imageBytes, recipe } from './test-kit'

function diary() {
  const trashed = recipe({
    id: 'r-trash',
    title: 'Невдалий пиріг',
    deleted: true,
    categoryIds: ['cat-bake'],
    updated: NOW - 5_000,
  })
  const tombstone = recipe({ id: 'r-gone', title: 'Old', deleted: true, purged: true })
  const plain = recipe({ id: 'r-plain', title: 'Каша', categoryIds: [], ingredients: [{ name: 'Пшоно', amount: 1, unit: 'cup' }] })
  const pancakes = recipe({
    id: 'r-pancakes',
    title: 'Млинці 🥞',
    categoryIds: ['cat-bake'],
    imageIds: ['img-p'],
    coverImageId: 'img-p',
    source: { kind: 'imported', authorName: 'Оля', importedAt: NOW - 50_000 },
  })
  return {
    recipes: [borshch(), trashed, tombstone, plain, pancakes],
    images: [
      ...borshchImages(),
      { id: 'img-p', recipeId: 'r-pancakes', mime: 'image/png', width: 10, height: 20, bytes: imageBytes('image/png', 120, 3) },
      // An image of a purged recipe does not travel.
      { id: 'img-gone', recipeId: 'r-gone', mime: 'image/webp', width: 1, height: 1, bytes: imageBytes('image/webp') },
    ],
  }
}

function backup(): Uint8Array {
  const { recipes, images } = diary()
  return exportBackup({ recipes, categories: CATEGORIES, settings: { theme: 'rose', textSize: 2 }, images, now: NOW, appVersion: '1.0.0' })
}

const dirty = (r: Recipe): Recipe => ({ ...r, dirty: true })

describe('backup round trip', () => {
  it('reproduces recipes, categories, settings and images on an empty diary', () => {
    const parsed = readKdiary(backup())
    expect(parsed.kind).toBe('backup')
    expect(parsed.version).toBe(1)
    expect(parsed.exportedAt).toBe('2026-12-05T10:30:00.000Z')
    expect(parsed.app).toEqual({ name: 'Kitchen Diary', version: '1.0.0' })
    expect(parsed.skipped).toEqual([])
    expect(parsed.settings).toEqual({ theme: 'rose', textSize: 2 })

    const plan = planBackupRestore(parsed, { recipes: [], categories: [] }, 'skip', { newId: ids(), now: NOW })
    const original = diary().recipes.filter((r) => !r.purged)
    const byId = (list: readonly Recipe[]) => [...list].sort((a, b) => a.id.localeCompare(b.id))
    expect(byId(plan.put)).toEqual(byId(original.map(dirty)))
    expect(plan.categories).toEqual(CATEGORIES)
    expect(plan.summary).toEqual({ added: 4, replaced: 0, skipped: 0, copied: 0 })

    const want = diary().images.filter((i) => i.recipeId !== 'r-gone')
    expect(plan.images).toHaveLength(want.length)
    for (const image of want) {
      const got = plan.images.find((i) => i.id === image.id)!
      expect(got).toMatchObject({ recipeId: image.recipeId, mime: image.mime, width: image.width, height: image.height })
      expect(Array.from(got.readBytes()!)).toEqual(Array.from(image.bytes))
    }
  })

  it('keeps the trash flagged and leaves purged tombstones out', () => {
    const parsed = readKdiary(backup())
    expect(parsed.recipes.find((r) => r.id === 'r-trash')?.deleted).toBe(true)
    expect(parsed.recipes.some((r) => r.id === 'r-gone')).toBe(false)
    expect(parsed.images.some((i) => i.id === 'img-gone')).toBe(false)
  })

  it('stores images without recompression and JSON deflated, with the extension of the mime', () => {
    const entries: Record<string, number> = {}
    unzipSync(backup(), {
      filter: (file) => {
        entries[file.name] = file.compression
        return false
      },
    })
    expect(entries['images/img-cover.webp']).toBe(0)
    expect(entries['images/img-a.jpg']).toBe(0)
    expect(entries['images/img-p.png']).toBe(0)
    expect(entries['manifest.json']).toBe(8)
    expect(entries['recipes/r-borshch.json']).toBe(8)
    expect(Object.keys(entries)[0]).toBe('manifest.json')
    expect(entries['recipes/r-gone.json']).toBeUndefined()
  })

  it('never writes device-only or derived fields', () => {
    const files = unzipSync(backup())
    const file = JSON.parse(strFromU8(files['recipes/r-borshch.json']))
    for (const key of ['dirty', 'purged', 'plainText', 'ingredientKeys']) expect(file).not.toHaveProperty(key)
    expect(file.favorite).toBe(true)
    expect(file.taste).toBe(5)
  })
})

describe('restore strategies', () => {
  const parsed = (): ParsedFile => readKdiary(backup())
  const local = () => {
    const older = { ...borshch(), title: 'Борщ (старий)', updated: NOW - 10 * 3_600_000 }
    const newer = recipe({ id: 'r-plain', title: 'Каша, моя правка', updated: NOW })
    return { recipes: [older, newer], categories: [{ id: 'mine', name: 'СУПИ', emoji: '' }] }
  }

  it('skip keeps everything that exists', () => {
    const plan = planBackupRestore(parsed(), local(), 'skip', { newId: ids(), now: NOW })
    expect(plan.summary).toEqual({ added: 2, replaced: 0, skipped: 2, copied: 0 })
    expect(plan.put.map((r) => r.id).sort()).toEqual(['r-pancakes', 'r-trash'])
    expect(plan.put.every((r) => r.dirty)).toBe(true)
    expect(plan.images.map((i) => i.id)).toEqual(['img-p'])
  })

  it('replace-newer replaces only when the file is newer', () => {
    const plan = planBackupRestore(parsed(), local(), 'replace-newer', { newId: ids(), now: NOW })
    expect(plan.summary).toEqual({ added: 2, replaced: 1, skipped: 1, copied: 0 })
    expect(plan.put.find((r) => r.id === 'r-borshch')?.title).toBe('Борщ бабусі 🍲 «з пампушками»')
    expect(plan.put.some((r) => r.id === 'r-plain')).toBe(false)
    expect(plan.images.map((i) => i.id).sort()).toEqual(['img-a', 'img-cover', 'img-p'])
  })

  it('copies adds file versions under new ids with images re-keyed everywhere', () => {
    const plan = planBackupRestore(parsed(), local(), 'copies', { newId: ids(), now: NOW })
    expect(plan.summary).toEqual({ added: 2, replaced: 0, skipped: 0, copied: 2 })
    const copy = plan.put.find((r) => r.title === 'Борщ бабусі 🍲 «з пампушками»')!
    expect(copy.id).not.toBe('r-borshch')
    expect(copy.dirty).toBe(true)
    const copyImages = plan.images.filter((i) => i.recipeId === copy.id)
    const newIds = copyImages.map((i) => i.id).sort()
    expect(newIds).not.toContain('img-cover')
    expect([...copy.imageIds].sort()).toEqual(newIds)
    expect(newIds).toContain(copy.coverImageId)
    expect(docImageIds(copy.content).every((id) => newIds.includes(id))).toBe(true)
    // Bytes travel with the new id.
    const cover = copyImages.find((i) => i.id === copy.coverImageId)!
    expect(Array.from(cover.readBytes()!)).toEqual(Array.from(borshchImages()[0].bytes))
  })

  it('merges categories by id, then by name without case, existing first', () => {
    const plan = planBackupRestore(parsed(), local(), 'skip', { newId: ids(), now: NOW })
    expect(plan.categories.map((c) => c.id)).toEqual(['mine', 'cat-bake'])
    // Supy from the file is "СУПИ" here: recipes follow the local category.
    const borshchCopy = planBackupRestore(parsed(), local(), 'copies', { newId: ids(), now: NOW }).put.find((r) => r.title.startsWith('Борщ бабусі'))!
    expect(borshchCopy.categoryIds).toEqual(['mine'])
  })

  it('restores a recipe that only exists here as a purged tombstone, outranking it', () => {
    const tombstone = recipe({ id: 'r-plain', title: 'Каша', deleted: true, purged: true, updated: NOW + 99 })
    const plan = planBackupRestore(parsed(), { recipes: [tombstone], categories: [] }, 'skip', { newId: ids(), now: NOW })
    const restored = plan.put.find((r) => r.id === 'r-plain')!
    expect(restored.purged).toBe(false)
    expect(restored.deleted).toBe(false)
    expect(restored.updated).toBe(NOW + 100)
    expect(plan.summary.added).toBe(4)
  })

  it('refuses a shared recipe', () => {
    const shared = readKdiary(exportRecipe({ recipe: borshch(), categoryNames: [], images: [], now: NOW, appVersion: '1' }))
    expect(() => planBackupRestore(shared, { recipes: [], categories: [] }, 'skip', { newId: ids(), now: NOW })).toThrow()
  })
})

describe('sharing one recipe', () => {
  const file = () =>
    exportRecipe({
      recipe: borshch(),
      categoryNames: ['Супи', 'Обід'],
      authorName: '  Марія  ',
      images: borshchImages(),
      now: NOW,
      appVersion: '1.0.0',
    })

  it('writes nothing personal', () => {
    const files = unzipSync(file())
    expect(Object.keys(files).sort()).toEqual(['images.json', 'images/img-a.jpg', 'images/img-cover.webp', 'manifest.json', 'recipes/r-borshch.json'])
    const data = JSON.parse(strFromU8(files['recipes/r-borshch.json']))
    for (const key of ['favorite', 'difficulty', 'taste', 'source', 'created', 'updated', 'deleted', 'categoryIds', 'dirty', 'purged']) {
      expect(data).not.toHaveProperty(key)
    }
    expect(data.categoryNames).toEqual(['Супи', 'Обід'])
    expect(data.authorName).toBe('Марія')
  })

  it('leaves the author out when none was given', () => {
    const bytes = exportRecipe({ recipe: borshch(), categoryNames: [], authorName: '  ', images: [], now: NOW, appVersion: '1' })
    expect(JSON.parse(strFromU8(unzipSync(bytes)['recipes/r-borshch.json']))).not.toHaveProperty('authorName')
  })

  it('imports with new ids everywhere, as the reader own recipe', () => {
    const parsed = readKdiary(file())
    expect(parsed.kind).toBe('recipe')
    expect(parsed.shared).toEqual({ categoryNames: ['Супи', 'Обід'], authorName: 'Марія' })
    const plan = planRecipeImport(parsed, { categories: [{ id: 'local-soup', name: 'супи', emoji: '' }] }, { newId: ids('x'), now: NOW + 1 })
    const r = plan.recipe
    expect(r.id).toBe('x-1')
    expect(plan.matchedCategoryIds).toEqual(['local-soup'])
    expect(plan.unknownCategoryNames).toEqual(['Обід'])
    expect(r.categoryIds).toEqual(['local-soup'])
    expect(r).toMatchObject({
      favorite: false,
      difficulty: null,
      taste: null,
      deleted: false,
      dirty: true,
      created: NOW + 1,
      updated: NOW + 1,
      source: { kind: 'imported', authorName: 'Марія', importedAt: NOW + 1 },
      title: 'Борщ бабусі 🍲 «з пампушками»',
    })
    const imageIds = plan.images.map((i) => i.id).sort()
    expect(imageIds).toEqual(['x-2', 'x-3'])
    expect(plan.images.every((i) => i.recipeId === 'x-1')).toBe(true)
    expect([...r.imageIds].sort()).toEqual(imageIds)
    expect(imageIds).toContain(r.coverImageId)
    expect(docImageIds(r.content).every((id) => imageIds.includes(id))).toBe(true)
    expect(JSON.stringify(r)).not.toContain('img-')
    expect(JSON.stringify(r)).not.toContain('r-borshch')
  })

  it('gives fresh ids to document images that did not travel', () => {
    const parsed = readKdiary(exportRecipe({ recipe: borshch(), categoryNames: [], images: [], now: NOW, appVersion: '1' }))
    expect(parsed.recipes[0].imageIds).toEqual([])
    expect(parsed.recipes[0].coverImageId).toBeNull()
    // The document keeps its image node: the viewer shows a placeholder.
    expect(docImageIds(parsed.recipes[0].content)).toEqual(['img-a'])
    const plan = planRecipeImport(parsed, { categories: [] }, { newId: ids('y'), now: NOW })
    expect(docImageIds(plan.recipe.content)).toEqual(['y-2'])
    expect(plan.recipe.source).toEqual({ kind: 'imported', importedAt: NOW })
  })

  it('refuses a backup', () => {
    expect(() => planRecipeImport(readKdiary(backup()), { categories: [] }, { newId: ids(), now: NOW })).toThrow()
  })
})

describe('file names', () => {
  it('names a backup by the day', () => {
    expect(backupFileName(new Date(2026, 11, 5, 23, 59))).toBe('kitchen-diary-2026-12-05.kdiary')
    expect(backupFileName(new Date(2027, 0, 9))).toBe('kitchen-diary-2027-01-09.kdiary')
  })

  it('makes a safe slug of a recipe title', () => {
    expect(recipeFileName('Борщ бабусі 🍲 «з пампушками»')).toBe('борщ-бабусі-з-пампушками.kdiary')
    expect(recipeFileName("М'ясо по-французьки")).toBe('мясо-по-французьки.kdiary')
    expect(recipeFileName('../../etc/passwd')).toBe('etc-passwd.kdiary')
    expect(recipeFileName('a<b>c:d"e/f\\g|h?i*j')).toBe('a-b-c-d-e-f-g-h-i-j.kdiary')
    expect(recipeFileName('   ')).toBe('recipe.kdiary')
    expect(recipeFileName('🍰🍰')).toBe('recipe.kdiary')
    expect(recipeFileName('CON')).toBe('con-recipe.kdiary')
    const long = recipeFileName('Дуже '.repeat(40))
    expect(Array.from(long.replace('.kdiary', '')).length).toBeLessThanOrEqual(60)
    expect(long.endsWith('-.kdiary')).toBe(false)
  })
})

const codeOf = (run: () => unknown) => {
  try {
    run()
    return 'no error'
  } catch (error) {
    return error instanceof KdiaryError ? error.code : String(error)
  }
}

describe('review round 2: writer and planner regressions', () => {
  /** A 36-character id like the app's UUIDs, so sizes are realistic. */
  const uuid = (prefix: string, n: number) => `${prefix}-${String(n).padStart(36 - prefix.length - 1, '0')}`

  it('a backup at the documented maxima is written and read back whole', () => {
    const { maxRecipes, maxImages } = BACKUP_LIMITS
    const perRecipe = maxImages / maxRecipes
    const tiny = imageBytes('image/webp', 16)
    const recipes: Recipe[] = []
    const images = []
    for (let r = 0; r < maxRecipes; r++) {
      const id = uuid('r', r)
      const imageIds = Array.from({ length: perRecipe }, (_, k) => uuid('i', r * perRecipe + k))
      recipes.push(recipe({ id, title: `Рецепт ${r}`, imageIds, coverImageId: imageIds[0] }))
      for (const imageId of imageIds) images.push({ id: imageId, recipeId: id, mime: 'image/webp', width: 1600, height: 1200, bytes: tiny })
    }
    const bytes = exportBackup({ recipes, categories: [], settings: {}, images, now: NOW, appVersion: '1' })
    const parsed = readKdiary(bytes)
    expect(parsed.skipped).toEqual([])
    expect(parsed.recipes).toHaveLength(maxRecipes)
    expect(parsed.images).toHaveLength(maxImages)
    expect(parsed.recipes.every((r) => r.imageIds.length === perRecipe)).toBe(true)
  }, 60_000)

  it('the writer refuses what its own reader would refuse or skip', () => {
    const base = { categories: [], settings: {}, now: NOW, appVersion: '1' }
    const many = Array.from({ length: 6 }, (_, i) => recipe({ id: `r${i}` }))
    expect(codeOf(() => exportBackup({ ...base, recipes: many, images: [], limits: { maxRecipes: 5 } }))).toBe('too-many-files')
    const huge = recipe({ id: 'huge', content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x'.repeat(3_000) }] }] } })
    expect(codeOf(() => exportBackup({ ...base, recipes: [huge], images: [], limits: { maxJsonBytes: 2_000 } }))).toBe('too-big')
    expect(codeOf(() => exportBackup({ ...base, recipes: [borshch()], images: borshchImages(), limits: { maxArchiveBytes: 1_000 } }))).toBe('too-big')
    expect(codeOf(() => exportBackup({ ...base, recipes: [borshch()], images: borshchImages(), limits: { maxImageBytes: 250 } }))).toBe('too-big')
    expect(codeOf(() => exportBackup({ ...base, recipes: [borshch()], images: borshchImages(), limits: { maxImagesPerRecipe: 1 } }))).toBe('too-many-files')
    // A share: at most SHARED_LIMITS.maxImagesPerRecipe pictures.
    const ids21 = Array.from({ length: SHARED_LIMITS.maxImagesPerRecipe + 1 }, (_, i) => `p${i}`)
    const full = recipe({ id: 'full', imageIds: ids21 })
    const pics = ids21.map((id) => ({ id, recipeId: 'full', mime: 'image/png', width: 1, height: 1, bytes: imageBytes('image/png') }))
    expect(codeOf(() => exportRecipe({ recipe: full, categoryNames: [], images: pics, now: NOW, appVersion: '1' }))).toBe('too-many-files')
    expect(codeOf(() => exportBackup({ ...base, settings: { ['k'.repeat(300)]: 1 }, recipes: [], images: [] }))).toBe('too-big')
  })

  /** Recipe B shows a picture that the library keeps under recipe A (pasted between recipes). */
  function pasted() {
    const a = recipe({ id: 'ra', title: 'A' })
    const b = recipe({ id: 'rb', title: 'B', content: { type: 'doc', content: [{ type: 'image', attrs: { imageId: 'shared-pic' } }] } })
    const pic = { id: 'shared-pic', recipeId: 'ra', mime: 'image/png', width: 2, height: 2, bytes: imageBytes('image/png', 50, 9) }
    return { a, b, pic }
  }

  it('a picture shown by another recipe than its owner survives a backup', () => {
    const { a, b, pic } = pasted()
    const both = readKdiary(exportBackup({ recipes: [a, b], categories: [], settings: {}, images: [pic], now: NOW, appVersion: '1' }))
    expect(both.images.map((i) => [i.id, i.recipeId])).toEqual([['shared-pic', 'ra']])
    const plan = planBackupRestore(both, { recipes: [], categories: [] }, 'skip', { newId: ids(), now: NOW })
    expect(plan.images.map((i) => [i.id, i.recipeId])).toEqual([['shared-pic', 'ra']])
    expect(docImageIds(plan.put.find((r) => r.id === 'rb')!.content)).toEqual(['shared-pic'])
    // Only B is exported: B owns it in the file.
    const onlyB = readKdiary(exportBackup({ recipes: [b], categories: [], settings: {}, images: [pic], now: NOW, appVersion: '1' }))
    expect(onlyB.images.map((i) => [i.id, i.recipeId])).toEqual([['shared-pic', 'rb']])
  })

  it('a picture shown by a shared recipe travels with it; unreferenced ones do not', () => {
    const { b, pic } = pasted()
    const draftOnly = { id: 'draft-pic', recipeId: 'rb', mime: 'image/png', width: 1, height: 1, bytes: imageBytes('image/png') }
    const files = unzipSync(exportRecipe({ recipe: b, categoryNames: [], images: [pic, draftOnly], now: NOW, appVersion: '1' }))
    expect(Object.keys(files).filter((n) => n.startsWith('images/'))).toEqual(['images/shared-pic.png'])
    expect(JSON.parse(strFromU8(files['images.json'])).items).toEqual([{ id: 'shared-pic', recipeId: 'rb', mime: 'image/png', width: 2, height: 2 }])
    const plan = planRecipeImport(readKdiary(exportRecipeBytes(b, [pic])), { categories: [] }, { newId: ids('n'), now: NOW })
    expect(plan.images.map((i) => [i.id, i.recipeId])).toEqual([['n-2', 'n-1']])
    expect(docImageIds(plan.recipe.content)).toEqual(['n-2'])
  })

  const exportRecipeBytes = (r: Recipe, images: Parameters<typeof exportRecipe>[0]['images']) =>
    exportRecipe({ recipe: r, categoryNames: [], images, now: NOW, appVersion: '1' })

  it('an incoming picture id that names a local picture of another recipe is re-keyed', () => {
    const parsed = readKdiary(exportBackup({ recipes: [borshch()], categories: [], settings: {}, images: borshchImages(), now: NOW, appVersion: '1' }))
    const plan = planBackupRestore(
      parsed,
      { recipes: [], categories: [], images: [{ id: 'img-a', recipeId: 'someone-else' }, { id: 'img-cover', recipeId: 'r-borshch' }] },
      'skip',
      { newId: ids('k'), now: NOW },
    )
    const r = plan.put[0]
    expect(plan.images.map((i) => i.id).sort()).toEqual(['img-cover', 'k-1'])
    expect([...r.imageIds].sort()).toEqual(['img-cover', 'k-1'])
    expect(docImageIds(r.content)).toEqual(['k-1'])
  })

  it('a document picture with no file gets a fresh id unless it is this recipe’s own local picture', () => {
    const parsed = readKdiary(exportBackup({ recipes: [borshch()], categories: [], settings: {}, images: [], now: NOW, appVersion: '1' }))
    const fresh = planBackupRestore(parsed, { recipes: [], categories: [] }, 'skip', { newId: ids('f'), now: NOW })
    expect(docImageIds(fresh.put[0].content)).toEqual(['f-1'])
    const own = planBackupRestore(parsed, { recipes: [], categories: [], images: [{ id: 'img-a', recipeId: 'r-borshch' }] }, 'skip', {
      newId: ids('f'),
      now: NOW,
    })
    expect(docImageIds(own.put[0].content)).toEqual(['img-a'])
  })

  it('dates from a clock that ran ahead are clamped to the local now, whatever exportedAt says', () => {
    const future = recipe({ id: 'fut', created: NOW + 10 * 86_400_000, updated: NOW + 20 * 86_400_000 })
    const parsed = readKdiary(exportBackup({ recipes: [future], categories: [], settings: {}, images: [], now: NOW, appVersion: '1' }))
    const plan = planBackupRestore(parsed, { recipes: [], categories: [] }, 'skip', { newId: ids(), now: NOW - 5 })
    expect(plan.put[0].created).toBe(NOW - 5)
    expect(plan.put[0].updated).toBe(NOW - 5)
    // A hostile file claiming a far-future export moment changes nothing.
    const hostile: ParsedFile = { ...parsed, exportedAt: '2999-01-01T00:00:00.000Z' }
    const again = planBackupRestore(hostile, { recipes: [], categories: [] }, 'replace-newer', { newId: ids(), now: NOW })
    expect(again.put[0].updated).toBe(NOW)
    expect(again.put[0].created).toBe(NOW)
  })

  /** A file with recipes X (owning picture p) and Y (showing p too), against a local X owning p. */
  function crossOwner(strategy: 'skip' | 'replace-newer', localUpdated: number) {
    const x = recipe({ id: 'rx', title: 'X', updated: NOW - 1_000 })
    const y = recipe({ id: 'ry', title: 'Y', content: { type: 'doc', content: [{ type: 'image', attrs: { imageId: 'p' } }] } })
    const pic = { id: 'p', recipeId: 'rx', mime: 'image/png', width: 2, height: 2, bytes: imageBytes('image/png', 40, 3) }
    const parsed = readKdiary(exportBackup({ recipes: [x, y], categories: [], settings: {}, images: [pic], now: NOW, appVersion: '1' }))
    expect(parsed.images.map((i) => [i.id, i.recipeId])).toEqual([['p', 'rx']])
    const localX = recipe({ id: 'rx', title: 'X here', updated: localUpdated, imageIds: ['p'] })
    return planBackupRestore(parsed, { recipes: [localX], categories: [], images: [{ id: 'p', recipeId: 'rx' }] }, strategy, {
      newId: ids('z'),
      now: NOW,
    })
  }

  it('a picture of a local recipe the plan skips is never overwritten through another recipe', () => {
    for (const [strategy, localUpdated] of [
      ['skip', NOW - 50_000],
      ['replace-newer', NOW],
    ] as const) {
      const plan = crossOwner(strategy, localUpdated)
      expect(plan.put.map((r) => r.id)).toEqual(['ry'])
      const written = new Set(plan.put.map((r) => r.id))
      expect(plan.images.every((i) => written.has(i.recipeId))).toBe(true)
      expect(plan.images.map((i) => [i.id, i.recipeId])).toEqual([['z-1', 'ry']])
      expect(docImageIds(plan.put[0].content)).toEqual(['z-1'])
    }
  })

  it('a picture keeps its id when its owner is written and already owns it here', () => {
    const plan = crossOwner('replace-newer', NOW - 50_000)
    expect(plan.put.map((r) => r.id).sort()).toEqual(['rx', 'ry'])
    expect(plan.images.map((i) => [i.id, i.recipeId])).toEqual([['p', 'rx']])
    expect(docImageIds(plan.put.find((r) => r.id === 'ry')!.content)).toEqual(['p'])
  })

  it('a shared file carries no ZIP dates of the moment of sharing', () => {
    const dates = (bytes: Uint8Array) => {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      const out: number[] = []
      for (let i = 0; i + 4 < bytes.length; i++) if (view.getUint32(i, true) === 0x04034b50) out.push(view.getUint32(i + 10, true))
      return out
    }
    const early = dates(exportRecipe({ recipe: borshch(), categoryNames: [], images: borshchImages(), now: NOW, appVersion: '1' }))
    const late = dates(exportRecipe({ recipe: borshch(), categoryNames: [], images: borshchImages(), now: NOW + 400 * 86_400_000, appVersion: '1' }))
    expect(early).toEqual(late)
    expect(new Set(early).size).toBe(1)
  })
})
