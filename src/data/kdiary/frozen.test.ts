import { strFromU8, unzipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { exportBackup, exportRecipe, planBackupRestore, readKdiary } from './index'
import { NOW, ids, imageBytes, recipe } from './test-kit'

// The `.kdiary` format v1 is FROZEN. If one of these tests fails, the format changed: either
// undo the change, or make it a compatible addition and update docs/kdiary-format.md and the
// expected strings here in the same commit. Never regenerate the fixture to "fix" a failure.

function small() {
  return recipe({
    id: 'r1',
    title: 'Узвар',
    categoryIds: ['c1'],
    tags: ['зима'],
    ingredients: [
      { name: 'Сухофрукти', amount: 200, unit: 'g' },
      { name: 'Мед', amount: null, unit: 'taste', group: 'Наприкінці' },
    ],
    content: {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Варити ' },
            { type: 'text', text: '20 хв', marks: [{ type: 'bold' }, { type: 'highlight', attrs: { color: 'yellow' } }] },
            { type: 'text', text: ' (' },
            { type: 'text', text: 'джерело', marks: [{ type: 'link', attrs: { href: 'https://example.com/uzvar' } }] },
            { type: 'text', text: ').' },
          ],
        },
        { type: 'image', attrs: { imageId: 'i1', caption: 'Готово', width: 'half' } },
      ],
    },
    servings: 4,
    minutes: 30,
    difficulty: 1,
    taste: 4,
    favorite: true,
    coverImageId: 'i1',
    coverThumb: 'data:image/webp;base64,UklGRg==',
    imageIds: ['i1'],
    appearance: { background: 'linen' },
    source: { kind: 'imported', authorName: 'Оля', importedAt: 1_699_000_000_000 },
    created: 1_700_000_000_000,
    updated: 1_700_000_500_000,
    deleted: true,
  })
}

const image = { id: 'i1', recipeId: 'r1', mime: 'image/webp', width: 4, height: 3, bytes: imageBytes('image/webp', 40, 7) }

function smallBackup(): Uint8Array {
  return exportBackup({
    recipes: [small()],
    categories: [{ id: 'c1', name: 'Напої', emoji: '🍹', color: '#c8e6c9' }],
    settings: { theme: 'mint' },
    images: [image],
    now: NOW,
    appVersion: '1.0.0',
  })
}

describe('format v1 is frozen', () => {
  it('backup: manifest.json, a recipe file and the other JSON files, exactly', () => {
    const files = unzipSync(smallBackup())
    expect(Object.keys(files)).toEqual([
      'manifest.json',
      'categories.json',
      'settings.json',
      'images.json',
      'recipes/r1.json',
      'images/i1.webp',
    ])
    expect(strFromU8(files['manifest.json'])).toBe(
      '{"format":"kitchen-diary","version":1,"kind":"backup","exportedAt":"2026-12-05T10:30:00.000Z",' +
        '"app":{"name":"Kitchen Diary","version":"1.0.0"},"counts":{"recipes":1,"images":1,"categories":1}}',
    )
    expect(strFromU8(files['recipes/r1.json'])).toBe(
      '{"id":"r1","schemaVersion":2,"title":"Узвар","categoryIds":["c1"],"tags":["зима"],' +
        '"ingredients":[{"name":"Сухофрукти","amount":200,"unit":"g"},{"name":"Мед","amount":null,"unit":"taste","group":"Наприкінці"}],' +
        '"content":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Варити "},' +
        '{"type":"text","text":"20 хв","marks":[{"type":"bold"},{"type":"highlight","attrs":{"color":"yellow"}}]},{"type":"text","text":" ("},' +
        '{"type":"text","text":"джерело","marks":[{"type":"link","attrs":{"href":"https://example.com/uzvar"}}]},{"type":"text","text":")."}]},' +
        '{"type":"image","attrs":{"imageId":"i1","caption":"Готово","width":"half"}}]},' +
        '"servings":4,"minutes":30,"difficulty":1,"taste":4,"favorite":true,"coverImageId":"i1","coverThumb":"data:image/webp;base64,UklGRg==",' +
        '"imageIds":["i1"],"appearance":{"background":"linen"},"source":{"kind":"imported","authorName":"Оля","importedAt":1699000000000},' +
        '"created":1700000000000,"updated":1700000500000,"deleted":true}',
    )
    expect(strFromU8(files['categories.json'])).toBe('{"items":[{"id":"c1","name":"Напої","emoji":"🍹","color":"#c8e6c9"}]}')
    expect(strFromU8(files['settings.json'])).toBe('{"values":{"theme":"mint"}}')
    expect(strFromU8(files['images.json'])).toBe('{"items":[{"id":"i1","recipeId":"r1","mime":"image/webp","width":4,"height":3}]}')
  })

  it('shared recipe: manifest.json and the recipe file, exactly', () => {
    const files = unzipSync(
      exportRecipe({ recipe: small(), categoryNames: ['Напої'], authorName: 'Ліда', images: [image], now: NOW, appVersion: '1.0.0' }),
    )
    expect(Object.keys(files)).toEqual(['manifest.json', 'images.json', 'recipes/r1.json', 'images/i1.webp'])
    expect(strFromU8(files['manifest.json'])).toBe(
      '{"format":"kitchen-diary","version":1,"kind":"recipe","exportedAt":"2026-12-05T10:30:00.000Z",' +
        '"app":{"name":"Kitchen Diary","version":"1.0.0"},"counts":{"recipes":1,"images":1,"categories":0}}',
    )
    expect(strFromU8(files['recipes/r1.json'])).toBe(
      '{"id":"r1","schemaVersion":2,"title":"Узвар","categoryNames":["Напої"],"tags":["зима"],' +
        '"ingredients":[{"name":"Сухофрукти","amount":200,"unit":"g"},{"name":"Мед","amount":null,"unit":"taste","group":"Наприкінці"}],' +
        '"content":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Варити "},' +
        '{"type":"text","text":"20 хв","marks":[{"type":"bold"},{"type":"highlight","attrs":{"color":"yellow"}}]},{"type":"text","text":" ("},' +
        '{"type":"text","text":"джерело","marks":[{"type":"link","attrs":{"href":"https://example.com/uzvar"}}]},{"type":"text","text":")."}]},' +
        '{"type":"image","attrs":{"imageId":"i1","caption":"Готово","width":"half"}}]},' +
        '"servings":4,"minutes":30,"coverImageId":"i1","coverThumb":"data:image/webp;base64,UklGRg==","imageIds":["i1"],' +
        '"appearance":{"background":"linen"},"authorName":"Ліда"}',
    )
  })

  it('shared recipe without an author: the field is absent, nothing else changes', () => {
    const withAuthor = unzipSync(
      exportRecipe({ recipe: small(), categoryNames: ['Напої'], authorName: 'Ліда', images: [image], now: NOW, appVersion: '1.0.0' }),
    )
    const without = unzipSync(exportRecipe({ recipe: small(), categoryNames: ['Напої'], images: [image], now: NOW, appVersion: '1.0.0' }))
    expect(strFromU8(without['recipes/r1.json'])).toBe(strFromU8(withAuthor['recipes/r1.json']).replace(',"authorName":"Ліда"', ''))
    expect(strFromU8(without['recipes/r1.json']).endsWith('"appearance":{"background":"linen"}}')).toBe(true)
  })
})

// The binary fixture was written by this exporter at format v1. Every later version of the app
// must still read it. Regenerate ONLY when knowingly creating it for the first time:
//   KDIARY_WRITE_FIXTURE=1 npx vitest run src/data/kdiary/frozen.test.ts
interface NodeFs {
  readFileSync(path: string): Uint8Array
  writeFileSync(path: string, data: Uint8Array): void
}
interface NodePath {
  resolve(...parts: string[]): string
}
// Through a computed name: the app's tsconfig has no Node types and this test is the only Node user
// here. Resolved from the project root (vitest's working directory): under jsdom import.meta.url
// is not a file: URL Node's fs accepts.
const nodeModule = (name: string): Promise<unknown> => import(/* @vite-ignore */ ['node', name].join(':'))
async function fixture(): Promise<{ fs: NodeFs; path: string }> {
  const fs = (await nodeModule('fs')) as NodeFs
  const path = (await nodeModule('path')) as NodePath
  return { fs, path: path.resolve('src', 'data', 'kdiary', 'fixtures', 'v1-sample.kdiary') }
}

describe('v1 fixture', () => {
  it.runIf(import.meta.env.KDIARY_WRITE_FIXTURE === '1')('writes the fixture', async () => {
    const { fs, path } = await fixture()
    fs.writeFileSync(path, smallBackup())
  })

  it('still reads the v1 sample written by the first exporter', async () => {
    const { fs, path } = await fixture()
    const bytes = new Uint8Array(fs.readFileSync(path))
    const parsed = readKdiary(bytes)
    expect(parsed).toMatchObject({
      kind: 'backup',
      version: 1,
      exportedAt: '2026-12-05T10:30:00.000Z',
      app: { name: 'Kitchen Diary', version: '1.0.0' },
      categories: [{ id: 'c1', name: 'Напої', emoji: '🍹', color: '#c8e6c9' }],
      settings: { theme: 'mint' },
      skipped: [],
    })
    const plan = planBackupRestore(parsed, { recipes: [], categories: [] }, 'skip', { newId: ids(), now: NOW })
    expect(plan.put).toEqual([{ ...small(), dirty: true }])
    expect(plan.images).toHaveLength(1)
    expect(plan.images[0]).toMatchObject({ id: 'i1', recipeId: 'r1', mime: 'image/webp', width: 4, height: 3 })
    expect(Array.from(plan.images[0].readBytes()!)).toEqual(Array.from(image.bytes))
  })
})
