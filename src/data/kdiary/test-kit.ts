import { strToU8, zipSync, type Zippable } from 'fflate'
import type { Category, Recipe } from '../model'
import { normalizeRecipe } from '../normalize'
import type { ExportImage } from './export'

// Shared builders for the kdiary tests. Sample recipes live here, not in the app.

export const NOW = Date.UTC(2026, 11, 5, 10, 30, 0)

/** Bytes that pass the magic-bytes check of each type; the rest is filler. */
export function imageBytes(mime: 'image/webp' | 'image/jpeg' | 'image/png', size = 64, seed = 1): Uint8Array {
  const out = new Uint8Array(size)
  for (let i = 0; i < size; i++) out[i] = (i * 31 + seed * 17) & 0xff
  const head =
    mime === 'image/webp'
      ? [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]
      : mime === 'image/jpeg'
        ? [0xff, 0xd8, 0xff, 0xe0]
        : [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  out.set(head, 0)
  return out
}

export function recipe(overrides: Partial<Recipe> & { id: string }): Recipe {
  const base = normalizeRecipe({ schemaVersion: 2, title: 'Recipe', created: NOW - 1000, updated: NOW - 1000, ...overrides })
  if (!base) throw new Error('bad test recipe')
  return { ...base, dirty: overrides.dirty ?? false }
}

export const CATEGORIES: Category[] = [
  { id: 'cat-soup', name: 'Супи', emoji: '🍲' },
  { id: 'cat-bake', name: 'Випічка', emoji: '🥐', color: '#f5d0a9' },
]

/** A recipe that exercises every field: Cyrillic, emoji, groups, lists, images in the text. */
export function borshch(): Recipe {
  return recipe({
    id: 'r-borshch',
    title: 'Борщ бабусі 🍲 «з пампушками»',
    categoryIds: ['cat-soup'],
    tags: ['на свято', 'довго'],
    ingredients: [
      { name: 'Буряк', amount: 2, unit: 'pcs' },
      { name: 'Сіль', amount: null, unit: 'taste' },
      { name: 'Борошно', amount: 250, unit: 'g', group: 'Пампушки' },
      { name: 'Часник', amount: 3, unit: 'clove', group: 'Пампушки' },
    ],
    content: {
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Бульйон' }] },
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Варити ' },
            { type: 'text', text: 'дві', marks: [{ type: 'bold' }] },
            { type: 'text', text: ' години 😋' },
          ],
        },
        { type: 'image', attrs: { imageId: 'img-a', caption: 'Ось так' } },
        {
          type: 'orderedList',
          attrs: { start: 1, type: null },
          content: [
            { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Нарізати буряк' }] }] },
            { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Засмажити' }] }] },
          ],
        },
        {
          type: 'taskList',
          content: [
            { type: 'taskItem', attrs: { checked: true }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Купити сметану' }] }] },
          ],
        },
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'Джерело', marks: [{ type: 'link', attrs: { href: 'https://example.com/borshch' } }] }],
        },
      ],
    },
    servings: 6,
    minutes: 150,
    difficulty: 3,
    taste: 5,
    favorite: true,
    coverImageId: 'img-cover',
    coverThumb: 'data:image/webp;base64,UklGRg==',
    imageIds: ['img-cover', 'img-a'],
    appearance: { background: 'linen' },
    source: { kind: 'own' },
    created: NOW - 86_400_000,
    updated: NOW - 3_600_000,
  })
}

export function borshchImages(): ExportImage[] {
  return [
    { id: 'img-cover', recipeId: 'r-borshch', mime: 'image/webp', width: 1600, height: 1200, bytes: imageBytes('image/webp', 300, 1) },
    { id: 'img-a', recipeId: 'r-borshch', mime: 'image/jpeg', width: 800, height: 600, bytes: imageBytes('image/jpeg', 200, 2) },
  ]
}

/** A deterministic id generator: new-1, new-2, … */
export function ids(prefix = 'new'): () => string {
  let n = 0
  return () => `${prefix}-${++n}`
}

export const json = (value: unknown) => strToU8(JSON.stringify(value))

export const MANIFEST_V1 = {
  format: 'kitchen-diary',
  version: 1,
  kind: 'backup',
  exportedAt: '2026-12-05T10:30:00.000Z',
  app: { name: 'Kitchen Diary', version: 'test' },
  counts: { recipes: 0, images: 0, categories: 0 },
}

/** A hand-made archive, for files our exporter would never write. */
export function zip(files: Record<string, Uint8Array | string | object>): Uint8Array {
  const out: Zippable = {}
  for (const [name, value] of Object.entries(files)) {
    out[name] = value instanceof Uint8Array ? value : typeof value === 'string' ? strToU8(value) : json(value)
  }
  return zipSync(out, { level: 6 })
}

export interface RawEntry {
  name: string
  /** The bytes as they sit in the archive (already deflated when method is 8). */
  data: Uint8Array
  method: 0 | 8
  crc: number
  originalSize: number
}

/**
 * A ZIP written byte by byte, for layouts no honest writer makes: `aliases` adds central
 * directory entries with new names that point at the local data of an existing entry.
 */
export function rawZip(entries: RawEntry[], aliases: { name: string; of: number }[] = [], comment: Uint8Array = new Uint8Array()): Uint8Array {
  const parts: Uint8Array[] = []
  const offsets: number[] = []
  let offset = 0
  const header = (size: number, write: (view: DataView, bytes: Uint8Array) => void) => {
    const bytes = new Uint8Array(size)
    write(new DataView(bytes.buffer), bytes)
    parts.push(bytes)
    offset += size
  }
  for (const entry of entries) {
    const name = strToU8(entry.name)
    offsets.push(offset)
    header(30 + name.length, (v, b) => {
      v.setUint32(0, 0x04034b50, true)
      v.setUint16(4, 20, true)
      v.setUint16(6, 0x800, true)
      v.setUint16(8, entry.method, true)
      v.setUint32(14, entry.crc, true)
      v.setUint32(18, entry.data.length, true)
      v.setUint32(22, entry.originalSize, true)
      v.setUint16(26, name.length, true)
      b.set(name, 30)
    })
    parts.push(entry.data)
    offset += entry.data.length
  }
  const directoryOffset = offset
  const central = [...entries.map((entry, i) => ({ entry, name: entry.name, at: offsets[i] })), ...aliases.map((a) => ({ entry: entries[a.of], name: a.name, at: offsets[a.of] }))]
  for (const { entry, name: text, at } of central) {
    const name = strToU8(text)
    header(46 + name.length, (v, b) => {
      v.setUint32(0, 0x02014b50, true)
      v.setUint16(4, 20, true)
      v.setUint16(6, 20, true)
      v.setUint16(8, 0x800, true)
      v.setUint16(10, entry.method, true)
      v.setUint32(16, entry.crc, true)
      v.setUint32(20, entry.data.length, true)
      v.setUint32(24, entry.originalSize, true)
      v.setUint16(28, name.length, true)
      v.setUint32(42, at, true)
      b.set(name, 46)
    })
  }
  const directorySize = offset - directoryOffset
  header(22 + comment.length, (v, b) => {
    v.setUint32(0, 0x06054b50, true)
    v.setUint16(8, Math.min(central.length, 0xffff), true)
    v.setUint16(10, Math.min(central.length, 0xffff), true)
    v.setUint32(12, directorySize, true)
    v.setUint32(16, directoryOffset, true)
    v.setUint16(20, comment.length, true)
    b.set(comment, 22)
  })
  const out = new Uint8Array(offset)
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

/** Rewrites the central-directory sizes of one entry, the way a hostile archive would lie. */
export function patchCentralSizes(archive: Uint8Array, name: string, sizes: { size?: number; originalSize?: number }): Uint8Array {
  const out = archive.slice()
  const view = new DataView(out.buffer)
  const wanted = strToU8(name)
  for (let i = 0; i + 46 < out.length; i++) {
    if (view.getUint32(i, true) !== 0x02014b50) continue
    const nameLength = view.getUint16(i + 28, true)
    const entryName = out.subarray(i + 46, i + 46 + nameLength)
    if (entryName.length !== wanted.length || !entryName.every((byte, k) => byte === wanted[k])) continue
    if (sizes.size !== undefined) view.setUint32(i + 20, sizes.size, true)
    if (sizes.originalSize !== undefined) view.setUint32(i + 24, sizes.originalSize, true)
    return out
  }
  throw new Error(`no central entry ${name}`)
}
