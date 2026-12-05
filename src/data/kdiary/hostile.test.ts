import { deflateSync, strToU8, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { BACKUP_LIMITS, KdiaryError, exportBackup, readKdiary, type KdiaryErrorCode } from './index'
import { CATEGORIES, MANIFEST_V1, NOW, borshch, borshchImages, imageBytes, patchCentralSizes, rawZip, zip, type RawEntry } from './test-kit'
import { crc32 } from './zip'

function codeOf(run: () => unknown): KdiaryErrorCode | 'no error' | 'other error' {
  try {
    run()
    return 'no error'
  } catch (error) {
    return error instanceof KdiaryError ? error.code : 'other error'
  }
}

function indexOf(haystack: Uint8Array, needle: ArrayLike<number>, from = 0): number {
  outer: for (let i = from; i + needle.length <= haystack.length; i++) {
    for (let k = 0; k < needle.length; k++) if (haystack[i + k] !== needle[k]) continue outer
    return i
  }
  return -1
}

const recipeManifest ={ ...MANIFEST_V1, kind: 'recipe' }
const goodBackup = () =>
  exportBackup({ recipes: [borshch()], categories: CATEGORIES, settings: {}, images: borshchImages(), now: NOW, appVersion: '1' })

describe('files that are not ours', () => {
  it('not a zip', () => {
    expect(codeOf(() => readKdiary(strToU8('hello, this is text')))).toBe('not-zip')
    expect(codeOf(() => readKdiary(new Uint8Array()))).toBe('not-zip')
    expect(codeOf(() => readKdiary(imageBytes('image/png', 100)))).toBe('not-zip')
  })

  it('an empty zip', () => {
    expect(codeOf(() => readKdiary(zipSync({})))).toBe('not-kdiary')
  })

  it('a zip without a manifest', () => {
    expect(codeOf(() => readKdiary(zip({ 'recipes/a.json': { id: 'a', title: 'x' } })))).toBe('not-kdiary')
  })

  it('a manifest of another format', () => {
    expect(codeOf(() => readKdiary(zip({ 'manifest.json': { ...MANIFEST_V1, format: 'other-app' } })))).toBe('not-kdiary')
  })

  it('a newer version', () => {
    expect(codeOf(() => readKdiary(zip({ 'manifest.json': { ...MANIFEST_V1, version: 2, kind: 'something-new' } })))).toBe('newer-version')
  })

  it('a broken manifest', () => {
    expect(codeOf(() => readKdiary(zip({ 'manifest.json': '{not json' })))).toBe('bad-manifest')
    expect(codeOf(() => readKdiary(zip({ 'manifest.json': [MANIFEST_V1] })))).toBe('bad-manifest')
    expect(codeOf(() => readKdiary(zip({ 'manifest.json': { ...MANIFEST_V1, version: '1' } })))).toBe('bad-manifest')
    expect(codeOf(() => readKdiary(zip({ 'manifest.json': { ...MANIFEST_V1, version: 0.5 } })))).toBe('bad-manifest')
    expect(codeOf(() => readKdiary(zip({ 'manifest.json': { ...MANIFEST_V1, kind: 'everything' } })))).toBe('bad-manifest')
  })

  it('a manifest with unknown extra keys and files is fine', () => {
    const parsed = readKdiary(zip({ 'manifest.json': { ...MANIFEST_V1, futureField: 1 }, 'notes/readme.txt': 'hi', 'thumbs/a.webp': 'x' }))
    expect(parsed.recipes).toEqual([])
    expect(parsed.kind).toBe('backup')
  })
})

describe('archives that try something', () => {
  it('path traversal and foreign names', () => {
    for (const name of ['../evil.json', 'recipes/../../evil.json', '/etc/passwd', 'recipes\\..\\..\\a.json', '\\x.json', 'C:/x.json', 'images/a\u0000.webp']) {
      expect(codeOf(() => readKdiary(zip({ 'manifest.json': MANIFEST_V1, [name]: 'x' })))).toBe('corrupt')
    }
  })

  it('a recipe or image declared over its limit is skipped before inflating; structural files are fatal', () => {
    const big = patchCentralSizes(goodBackup(), 'recipes/r-borshch.json', { originalSize: BACKUP_LIMITS.maxJsonBytes + 1 })
    const parsed = readKdiary(big)
    expect(parsed.recipes).toEqual([])
    expect(parsed.skipped.filter((s) => s.kind === 'recipe')).toEqual([{ kind: 'recipe', file: 'recipes/r-borshch.json', id: 'r-borshch', reason: 'too big' }])
    const bigImage = patchCentralSizes(goodBackup(), 'images/img-cover.webp', { originalSize: BACKUP_LIMITS.maxImageBytes + 1 })
    const withoutCover = readKdiary(bigImage)
    expect(withoutCover.images.map((i) => i.id)).toEqual(['img-a'])
    expect(withoutCover.recipes[0].coverImageId).toBeNull()
    expect(withoutCover.skipped).toEqual([{ kind: 'image', file: 'images/img-cover.webp', id: 'img-cover', reason: 'too big' }])
    const bigIndex = patchCentralSizes(goodBackup(), 'images.json', { originalSize: BACKUP_LIMITS.maxImages * 256 + 4097 })
    expect(codeOf(() => readKdiary(bigIndex))).toBe('too-big')
    expect(codeOf(() => readKdiary(goodBackup(), { maxTotalBytes: 100 }))).toBe('too-big')
    expect(codeOf(() => readKdiary(goodBackup(), { maxArchiveBytes: 100 }))).toBe('too-big')
  })

  it('a zip bomb is not expanded past its declared size', () => {
    // 50 MB of zeros deflate to a few dozen KB; the header claims 1 KB.
    const bomb = zipSync({ 'manifest.json': strToU8(JSON.stringify(MANIFEST_V1)), 'recipes/a.json': new Uint8Array(50 * 1024 * 1024) }, { level: 9 })
    const lying = patchCentralSizes(bomb, 'recipes/a.json', { originalSize: 1024 })
    const started = Date.now()
    const parsed = readKdiary(lying)
    // Inflation stopped as soon as the output passed the declared 1 KB: the entry is damaged.
    expect(parsed.recipes).toEqual([])
    expect(parsed.skipped).toEqual([{ kind: 'recipe', file: 'recipes/a.json', id: 'a', reason: 'damaged' }])
    expect(Date.now() - started).toBeLessThan(2_000)
    // And honestly declared, it is simply too big: skipped without inflating.
    expect(readKdiary(bomb).skipped).toEqual([{ kind: 'recipe', file: 'recipes/a.json', id: 'a', reason: 'too big' }])
  })

  it('too many entries, recipes or images', () => {
    const files: Record<string, object> = { 'manifest.json': MANIFEST_V1 }
    for (let i = 0; i < 12; i++) files[`recipes/r${i}.json`] = { id: `r${i}`, title: 't' }
    const archive = zip(files)
    expect(codeOf(() => readKdiary(archive, { maxEntries: 10 }))).toBe('too-many-files')
    expect(codeOf(() => readKdiary(archive, { maxRecipes: 10 }))).toBe('too-many-files')
    expect(readKdiary(archive).recipes).toHaveLength(12)
    expect(codeOf(() => readKdiary(goodBackup(), { maxImages: 1 }))).toBe('too-many-files')
    // Over the per-recipe limit: the extra photos are skipped, the file is read.
    const limited = readKdiary(goodBackup(), { maxImagesPerRecipe: 1 })
    expect(limited.images.map((i) => i.id)).toEqual(['img-cover'])
    expect(limited.recipes[0].imageIds).toEqual(['img-cover'])
    expect(limited.skipped.map((s) => [s.id, s.reason])).toEqual([['img-a', 'too many images in the recipe']])
  })

  it('a truncated archive', () => {
    const bytes = goodBackup()
    expect(codeOf(() => readKdiary(bytes.subarray(0, Math.floor(bytes.length / 2))))).toBe('corrupt')
    expect(codeOf(() => readKdiary(bytes.subarray(0, bytes.length - 10)))).toBe('corrupt')
  })

  it('damaged compressed data', () => {
    const bytes = goodBackup().slice()
    // Overwrite the middle of the first deflated entry (the manifest).
    for (let i = 60; i < 90; i++) bytes[i] = 0xff
    expect(codeOf(() => readKdiary(bytes))).toBe('corrupt')
  })

  it('a damaged recipe entry is skipped by its checksum, the rest is read', () => {
    const files = { 'manifest.json': MANIFEST_V1, 'recipes/a.json': { id: 'a', title: 'A' }, 'recipes/b.json': { id: 'b', title: 'B' } }
    const archive = zip(files)
    const at = indexOf(archive, strToU8('recipes/a.json')) + 'recipes/a.json'.length
    const broken = archive.slice()
    broken[at + 2] ^= 0x55
    const parsed = readKdiary(broken)
    expect(parsed.recipes.map((r) => r.id)).toEqual(['b'])
    expect(parsed.skipped).toEqual([{ kind: 'recipe', file: 'recipes/a.json', id: 'a', reason: 'damaged' }])
  })

  it('unknown compression methods and ZIP64 markers are refused', () => {
    const archive = zip({ 'manifest.json': MANIFEST_V1, 'recipes/a.json': { id: 'a', title: 'A' } })
    const central = indexOf(archive, [0x50, 0x4b, 0x01, 0x02], indexOf(archive, strToU8('recipes/a.json')) + 1)
    const lzma = archive.slice()
    lzma[central + 10] = 14
    expect(codeOf(() => readKdiary(lzma))).toBe('corrupt')
    const zip64 = patchCentralSizes(archive, 'recipes/a.json', { originalSize: 0xffffffff })
    expect(codeOf(() => readKdiary(zip64))).toBe('corrupt')
  })
})

describe('JSON that tries something', () => {
  const backupWith = (files: Record<string, unknown>) => zip({ 'manifest.json': MANIFEST_V1, ...(files as Record<string, object>) })

  it('a recipe that is an array, not JSON or nameless is skipped, the rest is kept', () => {
    const parsed = readKdiary(
      backupWith({
        'recipes/good.json': { id: 'good', title: 'Добре' },
        'recipes/array.json': [{ id: 'array', title: 'x' }],
        'recipes/text.json': '"just a string"',
        'recipes/broken.json': '{"id": "broken",',
        'recipes/other.json': { id: 'not-other', title: 'name mismatch' },
        'recipes/types.json': { id: 'types', title: 42 },
      }),
    )
    expect(parsed.recipes.map((r) => r.id)).toEqual(['good'])
    expect(parsed.skipped.map((s) => s.file).sort()).toEqual([
      'recipes/array.json',
      'recipes/broken.json',
      'recipes/other.json',
      'recipes/text.json',
      'recipes/types.json',
    ])
    expect(parsed.skipped.every((s) => s.kind === 'recipe' && s.reason.length > 0)).toBe(true)
  })

  it('__proto__ keys do not reach any prototype', () => {
    const raw =
      '{"id":"p","title":"Proto","__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}},' +
      '"ingredients":[{"name":"x","amount":1,"unit":"g","__proto__":{"polluted":true}}]}'
    const parsed = readKdiary(
      backupWith({
        'recipes/p.json': raw,
        'settings.json': '{"values":{"__proto__":{"polluted":true},"theme":"rose"}}',
      }),
    )
    expect(parsed.recipes[0].title).toBe('Proto')
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
    expect(Object.getPrototypeOf(parsed.recipes[0])).toBe(Object.prototype)
    expect(parsed.settings).toEqual({ theme: 'rose' })
    expect(Object.getPrototypeOf(parsed.settings)).toBe(Object.prototype)
  })

  it('a script-like document and javascript: links come out sanitised', () => {
    const content = {
      type: 'doc',
      content: [
        { type: 'script', content: [{ type: 'text', text: 'alert(1)' }] },
        { type: 'iframe', attrs: { src: 'https://evil.example' } },
        {
          type: 'paragraph',
          attrs: { onclick: 'alert(1)', style: 'background:url(https://track.example)' },
          content: [
            { type: 'text', text: 'click', marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }] },
            { type: 'text', text: ' me', marks: [{ type: 'link', attrs: { href: 'data:text/html,<script>' } }] },
          ],
        },
        { type: 'image', attrs: { imageId: '../../x', src: 'https://evil.example/x.png' } },
      ],
    }
    const parsed = readKdiary(
      backupWith({
        'recipes/s.json': {
          id: 's',
          title: '<img src=x onerror=alert(1)>',
          content,
          appearance: { background: 'url(https://track.example/pixel)' },
          coverThumb: 'data:text/html;base64,PHNjcmlwdD4=',
        },
      }),
    )
    const r = parsed.recipes[0]
    const json = JSON.stringify(r.content)
    expect(json).not.toMatch(/script"|iframe|javascript:|data:text|onclick|evil|track/)
    expect(r.content).toEqual({
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'alert(1)' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'click' }, { type: 'text', text: ' me' }] },
      ],
    })
    expect(r.plainText).toBe('alert(1)\nclick me')
    // The title is text: the UI renders it as text, so it is kept as written.
    expect(r.title).toBe('<img src=x onerror=alert(1)>')
    expect(r.appearance).toBeNull()
    expect(r.coverThumb).toBeNull()
  })

  it('an image with a lying mime is dropped, and references to it with it', () => {
    const archive = zip({
      'manifest.json': MANIFEST_V1,
      'recipes/r.json': {
        id: 'r',
        title: 'R',
        imageIds: ['liar', 'good'],
        coverImageId: 'liar',
        content: { type: 'doc', content: [{ type: 'image', attrs: { imageId: 'liar' } }] },
      },
      'images.json': {
        items: [
          { id: 'liar', recipeId: 'r', mime: 'image/webp', width: 1, height: 1 },
          { id: 'good', recipeId: 'r', mime: 'image/png', width: 1, height: 1 },
          { id: 'svg', recipeId: 'r', mime: 'image/svg+xml', width: 1, height: 1 },
        ],
      },
      'images/liar.webp': strToU8('<html><script>alert(1)</script></html>'),
      'images/good.png': imageBytes('image/png'),
    })
    const parsed = readKdiary(archive)
    expect(parsed.images.map((i) => i.id)).toEqual(['good'])
    expect(parsed.recipes[0].imageIds).toEqual(['good'])
    expect(parsed.recipes[0].coverImageId).toBeNull()
    // The node stays: the viewer shows a placeholder.
    expect(parsed.recipes[0].content.content?.[0]).toEqual({ type: 'image', attrs: { imageId: 'liar' } })
    expect(parsed.skipped.map((s) => [s.kind, s.id ?? null, s.reason])).toEqual([
      ['image', 'liar', 'content is not image/webp'],
      ['image', null, expect.stringContaining('mime')],
    ])
  })

  it('duplicate ids: the second image is skipped, duplicate entry names are refused', () => {
    const parsed = readKdiary(
      zip({
        'manifest.json': MANIFEST_V1,
        'recipes/r.json': { id: 'r', title: 'R', imageIds: ['a'] },
        'images.json': {
          items: [
            { id: 'a', recipeId: 'r', mime: 'image/png', width: 1, height: 1 },
            { id: 'a', recipeId: 'r', mime: 'image/png', width: 2, height: 2 },
          ],
        },
        'images/a.png': imageBytes('image/png'),
        'categories.json': { items: [{ id: 'c', name: 'One', emoji: '' }, { id: 'c', name: 'Two', emoji: '' }] },
      }),
    )
    expect(parsed.images.map((i) => [i.id, i.width])).toEqual([['a', 1]])
    expect(parsed.categories.map((c) => c.name)).toEqual(['One'])
    expect(parsed.skipped.map((s) => s.reason)).toEqual(['duplicate id', 'duplicate id'])

    // Two entries with one name: fflate's writer will not make that, so rename one in place.
    const twin = zip({ 'manifest.json': MANIFEST_V1, 'recipes/a.json': { id: 'a', title: '1' }, 'recipes/b.json': { id: 'a', title: '2' } })
    const patched = twin.slice()
    const wanted = strToU8('recipes/b.json')
    for (let at = indexOf(patched, wanted); at >= 0; at = indexOf(patched, wanted, at + 1)) patched[at + 8] = 0x61 // b → a
    expect(codeOf(() => readKdiary(patched))).toBe('corrupt')
  })

  it('images of recipes that are not in the file, and missing image files', () => {
    const parsed = readKdiary(
      zip({
        'manifest.json': MANIFEST_V1,
        'recipes/r.json': { id: 'r', title: 'R', imageIds: ['gone'] },
        'images.json': {
          items: [
            { id: 'orphan', recipeId: 'nobody', mime: 'image/png', width: 1, height: 1 },
            { id: 'gone', recipeId: 'r', mime: 'image/png', width: 1, height: 1 },
          ],
        },
        'images/orphan.png': imageBytes('image/png'),
      }),
    )
    expect(parsed.images).toEqual([])
    expect(parsed.recipes[0].imageIds).toEqual([])
    expect(parsed.skipped.map((s) => [s.id, s.reason])).toEqual([
      ['orphan', 'not used by any recipe'],
      ['gone', 'missing'],
    ])
  })

  it('structural files that are not objects make the file corrupt', () => {
    expect(codeOf(() => readKdiary(zip({ 'manifest.json': MANIFEST_V1, 'images.json': [] })))).toBe('corrupt')
    expect(codeOf(() => readKdiary(zip({ 'manifest.json': MANIFEST_V1, 'categories.json': '{' })))).toBe('corrupt')
  })

  it('a shared recipe file must hold exactly one readable recipe', () => {
    expect(codeOf(() => readKdiary(zip({ 'manifest.json': recipeManifest })))).toBe('corrupt')
    expect(codeOf(() => readKdiary(zip({ 'manifest.json': recipeManifest, 'recipes/a.json': [] })))).toBe('corrupt')
    const two = zip({ 'manifest.json': recipeManifest, 'recipes/a.json': { id: 'a', title: 'A' }, 'recipes/b.json': { id: 'b', title: 'B' } })
    expect(codeOf(() => readKdiary(two))).toBe('too-many-files')
    expect(codeOf(() => readKdiary(two, { maxRecipes: 2 }))).toBe('corrupt')
  })

  it('a shared recipe cannot bring personal fields or categories by id', () => {
    const parsed = readKdiary(
      zip({
        'manifest.json': recipeManifest,
        'recipes/a.json': {
          id: 'a',
          title: 'A',
          favorite: true,
          taste: 5,
          difficulty: 1,
          deleted: true,
          categoryIds: ['cat-soup'],
          source: { kind: 'own' },
          categoryNames: [' Супи ', '', 'Супи'],
        },
        'categories.json': { items: [{ id: 'x', name: 'Smuggled', emoji: '' }] },
        'settings.json': { values: { theme: 'x' } },
      }),
    )
    expect(parsed.recipes[0]).toMatchObject({ favorite: false, taste: null, difficulty: null, deleted: false, categoryIds: [] })
    expect(parsed.categories).toEqual([])
    expect(parsed.settings).toBeNull()
    expect(parsed.shared).toEqual({ categoryNames: ['Супи'], authorName: null })
  })
})

describe('review round 2: regressions', () => {
  const manifestEntry = (): RawEntry => {
    const data = strToU8(JSON.stringify(MANIFEST_V1))
    return { name: 'manifest.json', data, method: 0, crc: crc32(data), originalSize: data.length }
  }

  it('entries sharing one stream of empty deflate blocks are refused at once', () => {
    // 1 M empty stored blocks: 5 MB that inflate to nothing but cost CPU each time they are read.
    const blocks = new Uint8Array(5 * 1_000_000)
    for (let i = 0; i < 1_000_000; i++) blocks.set([i === 999_999 ? 1 : 0, 0, 0, 0xff, 0xff], i * 5)
    const empty: RawEntry = { name: 'recipes/r0.json', data: blocks, method: 8, crc: 0, originalSize: 0 }
    const aliases = Array.from({ length: 199 }, (_, i) => ({ name: `recipes/r${i + 1}.json`, of: 1 }))
    const archive = rawZip([manifestEntry(), empty], aliases)
    const started = Date.now()
    expect(codeOf(() => readKdiary(archive))).toBe('corrupt')
    expect(Date.now() - started).toBeLessThan(500)
  })

  it('entries sharing one stream of zeros are refused before inflating', () => {
    const zeros = new Uint8Array(BACKUP_LIMITS.maxJsonBytes)
    const data = deflateSync(zeros, { level: 9 })
    const bomb: RawEntry = { name: 'recipes/r0.json', data, method: 8, crc: crc32(zeros), originalSize: zeros.length }
    const aliases = Array.from({ length: 39 }, (_, i) => ({ name: `recipes/r${i + 1}.json`, of: 1 }))
    const started = Date.now()
    expect(codeOf(() => readKdiary(rawZip([manifestEntry(), bomb], aliases)))).toBe('corrupt')
    expect(Date.now() - started).toBeLessThan(500)
    // One such entry alone is just a damaged (not-JSON) recipe.
    expect(readKdiary(rawZip([manifestEntry(), bomb])).skipped.map((s) => s.reason)).toEqual(['not JSON'])
  })

  it('an archive comment containing the end-record signature is not misread', () => {
    const comment = new Uint8Array([0x50, 0x4b, 0x05, 0x06, ...new Array(30).fill(0x41)])
    const recipe = strToU8(JSON.stringify({ id: 'a', title: 'A' }))
    const archive = rawZip(
      [manifestEntry(), { name: 'recipes/a.json', data: recipe, method: 0, crc: crc32(recipe), originalSize: recipe.length }],
      [],
      comment,
    )
    expect(readKdiary(archive).recipes.map((r) => r.id)).toEqual(['a'])
  })

  it('reads archives re-made by Windows and macOS archivers', () => {
    const windows = zip({ 'manifest.json': MANIFEST_V1, 'recipes\\a.json': { id: 'a', title: 'A' } })
    expect(readKdiary(windows).recipes.map((r) => r.id)).toEqual(['a'])
    const folder = zip({
      'Борщ/manifest.json': MANIFEST_V1,
      'Борщ/recipes/a.json': { id: 'a', title: 'A' },
      'Борщ/': new Uint8Array(),
    })
    expect(readKdiary(folder).recipes.map((r) => r.id)).toEqual(['a'])
    const mac = zip({
      'Backup/manifest.json': MANIFEST_V1,
      'Backup/recipes/a.json': { id: 'a', title: 'A' },
      '__MACOSX/Backup/._manifest.json': 'resource fork',
    })
    expect(readKdiary(mac).recipes.map((r) => r.id)).toEqual(['a'])
    // Two different top-level folders: not stripped, so no manifest.
    const two = zip({ 'A/manifest.json': MANIFEST_V1, 'B/recipes/a.json': { id: 'a', title: 'A' } })
    expect(codeOf(() => readKdiary(two))).toBe('not-kdiary')
  })

  it('unknown units keep their meaning, unknown source kinds stay foreign, long authors are cut', () => {
    const parsed = readKdiary(
      zip({
        'manifest.json': MANIFEST_V1,
        'recipes/a.json': {
          id: 'a',
          title: 'A',
          ingredients: [
            { name: 'Flour', amount: 8, unit: 'oz' },
            { name: 'Salt', amount: null, unit: 'smidgen' },
            { name: 'Milk', amount: 200, unit: 'ml' },
          ],
          source: { kind: 'gift', authorName: 'Я'.repeat(500), importedAt: 5 },
        },
      }),
    )
    const r = parsed.recipes[0]
    expect(r.ingredients).toEqual([
      { name: 'Flour (8 oz)', amount: null, unit: 'pcs' },
      { name: 'Salt (smidgen)', amount: null, unit: 'pcs' },
      { name: 'Milk', amount: 200, unit: 'ml' },
    ])
    expect(r.source).toEqual({ kind: 'imported', authorName: 'Я'.repeat(100), importedAt: 5 })
  })

  it('one bad element costs only that element', () => {
    const parsed = readKdiary(
      zip({
        'manifest.json': MANIFEST_V1,
        'recipes/a.json': {
          id: 'a',
          title: 'Т'.repeat(3_000),
          categoryIds: ['ok', 'bad id!', 7],
          imageIds: ['../x'],
          ingredients: [{ name: 'Б'.repeat(600), amount: 1, unit: 'g' }, 42, { amount: 1 }, { name: 'Сіль', amount: 'a lot', unit: 'taste' }],
          tags: ['ok', 5],
          servings: 'four',
          favorite: 'yes',
        },
      }),
    )
    expect(parsed.skipped).toEqual([])
    const r = parsed.recipes[0]
    expect(Array.from(r.title)).toHaveLength(200)
    expect(r.categoryIds).toEqual(['ok'])
    expect(r.ingredients).toEqual([
      { name: 'Б'.repeat(200), amount: 1, unit: 'g' },
      { name: 'Сіль', amount: null, unit: 'taste' },
    ])
    expect(r.tags).toEqual(['ok'])
    expect(r.servings).toBeNull()
    expect(r.favorite).toBe(false)
  })

  it('image bytes are read lazily, one by one, and a damaged one reads as null', () => {
    const archive = goodBackup()
    const parsed = readKdiary(archive)
    const cover = parsed.images.find((i) => i.id === 'img-cover')!
    expect(Array.from(cover.readBytes()!)).toEqual(Array.from(borshchImages()[0].bytes))
    // Flip a byte inside the stored cover after its magic bytes: the peek passes, the CRC does not.
    const name = strToU8('images/img-cover.webp')
    const at = indexOf(archive, name) + name.length + 20
    const broken = archive.slice()
    broken[at] ^= 0xff
    const again = readKdiary(broken).images.find((i) => i.id === 'img-cover')!
    expect(again.readBytes()).toBeNull()
  })

  it('a shared recipe gets the strict limits even if the caller passed none', () => {
    const files: Record<string, unknown> = { 'manifest.json': recipeManifest, 'recipes/a.json': { id: 'a', title: 'A' } }
    for (let i = 0; i < 21; i++) files[`images/i${i}.png`] = imageBytes('image/png')
    expect(codeOf(() => readKdiary(zip(files as Record<string, object>)))).toBe('too-many-files')
  })
})
