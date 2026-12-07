import { deflateSync, strToU8 } from 'fflate'
import { describe, expect, it } from 'vitest'
import {
  LINK_VERSION,
  MAX_LINK_DATA,
  MAX_LINK_JSON_BYTES,
  MAX_LINK_LENGTH,
  RecipeLinkError,
  buildRecipeLink,
  decodeRecipeLink,
  encodeRecipeLink,
  planRecipeImport,
  recipeWithoutImages,
  type LinkErrorCode,
} from './index'
import { docWithoutImages, linkJson } from './link'
import { CATEGORIES, NOW, borshch, ids, recipe } from './test-kit'

const BASE = 'https://example.github.io/kitchen-diary/'

const b64url = (bytes: Uint8Array) => {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
/** A link made by hand from any JSON (or text), for links our writer would never make. */
const handMade = (value: unknown, version = LINK_VERSION) =>
  `v${version}.${b64url(deflateSync(strToU8(typeof value === 'string' ? value : JSON.stringify(value))))}`

const dataOf = (url: string) => url.slice(url.indexOf('#/s/') + 4)

function codeOf(data: string): LinkErrorCode | 'no error' {
  try {
    decodeRecipeLink(data)
    return 'no error'
  } catch (error) {
    expect(error).toBeInstanceOf(RecipeLinkError)
    return (error as RecipeLinkError).code
  }
}

/** Deterministic text that compresses about as badly as real prose with many different words. */
function noise(length: number, seed: number): string {
  const letters = 'абвгґдеєжзиіїйклмнопрстуфхцчшщьюяabcdefghijklmnopqrstuvwxyz '
  let x = seed
  let out = ''
  for (let i = 0; i < length; i++) {
    x = (x * 1103515245 + 12345) & 0x7fffffff
    out += letters[x % letters.length]
  }
  return out
}

describe('recipe → link → recipe', () => {
  it('carries everything a shared file carries except the pictures, and nothing personal', () => {
    const original = borshch()
    const link = buildRecipeLink({ recipe: original, categoryNames: ['Супи'], authorName: '  Оля ', base: BASE + '#/recipe/r-borshch' })
    if (!link.ok) throw new Error('no link')
    expect(link.url.startsWith(`${BASE}#/s/v1.`)).toBe(true)
    expect(link.url).toMatch(/^[A-Za-z0-9:/._#-]+$/)

    const parsed = decodeRecipeLink(dataOf(link.url))
    expect(parsed.kind).toBe('recipe')
    expect(parsed.images).toEqual([])
    expect(parsed.skipped).toEqual([])
    expect(parsed.shared).toEqual({ categoryNames: ['Супи'], authorName: 'Оля' })

    const plan = planRecipeImport(parsed, { categories: CATEGORIES }, { newId: ids(), now: NOW })
    const saved = plan.recipe
    const expected = recipeWithoutImages(original)
    expect(saved.id).toBe('new-1')
    expect(saved.title).toBe(expected.title)
    expect(saved.tags).toEqual(expected.tags)
    expect(saved.ingredients).toEqual(expected.ingredients)
    expect(saved.content).toEqual(expected.content)
    expect(saved.servings).toBe(expected.servings)
    expect(saved.minutes).toBe(expected.minutes)
    expect(saved.appearance).toEqual(expected.appearance)
    expect(saved.categoryIds).toEqual(['cat-soup'])
    // No pictures of any kind.
    expect(saved.coverImageId).toBeNull()
    expect(saved.coverThumb).toBeNull()
    expect(saved.imageIds).toEqual([])
    expect(JSON.stringify(saved.content)).not.toContain('"image"')
    // The caption of the dropped picture is still there as text.
    expect(JSON.stringify(saved.content)).toContain('Ось так')
    // Nothing of the sender's: their ratings, heart, dates and source are not taken.
    expect(saved.favorite).toBe(false)
    expect(saved.difficulty).toBeNull()
    expect(saved.taste).toBeNull()
    expect(saved.source).toEqual({ kind: 'imported', authorName: 'Оля', importedAt: NOW })
    expect(saved.created).toBe(NOW)
  })

  it('the JSON inside holds only shared-file fields, no pictures, no personal fields', () => {
    const data = JSON.parse(linkJson(borshch(), ['Супи'], 'Оля')) as Record<string, unknown>
    expect(Object.keys(data).sort()).toEqual(
      ['appearance', 'authorName', 'categoryNames', 'content', 'id', 'ingredients', 'minutes', 'schemaVersion', 'servings', 'tags', 'title'].sort(),
    )
    for (const field of ['favorite', 'difficulty', 'taste', 'deleted', 'created', 'updated', 'source', 'categoryIds', 'coverThumb', 'coverImageId', 'imageIds']) {
      expect(data).not.toHaveProperty(field)
    }
  })

  it('a bare recipe (no author, no categories, empty text) comes back too', () => {
    const bare = recipe({ id: 'r-bare', title: 'Чай' })
    const parsed = decodeRecipeLink(encodeRecipeLink(bare, []))
    expect(parsed.recipes[0].title).toBe('Чай')
    expect(parsed.shared).toEqual({ categoryNames: [], authorName: null })
  })

  it('a picture that is the only thing in a list item leaves a valid empty item', () => {
    const doc = docWithoutImages({
      type: 'doc',
      content: [{ type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'image', attrs: { imageId: 'x' } }] }] }],
    })
    expect(doc).toEqual({ type: 'doc', content: [{ type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph' }] }] }] })
  })

  it('a normal recipe makes a link of a sensible length', () => {
    const link = buildRecipeLink({ recipe: borshch(), categoryNames: ['Супи'], authorName: 'Оля', base: BASE })
    expect(link.ok).toBe(true)
    if (link.ok) expect(link.url.length).toBeLessThan(1500)
  })
})

describe('the length limit', () => {
  it('a recipe too long for a messenger makes no link and says how long it would be', () => {
    const long = recipe({
      id: 'r-long',
      title: 'Довгий',
      content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: noise(8000, 7) }] }] },
    })
    const link = buildRecipeLink({ recipe: long, categoryNames: [], base: BASE })
    expect(link.ok).toBe(false)
    if (!link.ok) {
      expect(link.reason).toBe('too-long')
      expect(link.length).toBeGreaterThan(MAX_LINK_LENGTH)
    }
  })

  it('the limit counts the whole address, the app part included', () => {
    const mid = recipe({
      id: 'r-mid',
      title: 'Середній',
      content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: noise(3500, 3) }] }] },
    })
    const short = buildRecipeLink({ recipe: mid, categoryNames: [], base: BASE })
    if (!short.ok) throw new Error('expected a link')
    const room = MAX_LINK_LENGTH - short.url.length
    const longBase = `${BASE}${'x'.repeat(room + 1)}/`
    expect(buildRecipeLink({ recipe: mid, categoryNames: [], base: longBase }).ok).toBe(false)
  })
})

describe('links that are not what they say', () => {
  const good = () => encodeRecipeLink(borshch(), ['Супи'], 'Оля')

  it.each([
    ['an old-style id', 'abc', 'not-link'],
    ['an old-style long id', '1AbC_xyz-09', 'not-link'],
    ['empty', '', 'not-link'],
    ['version 0', 'v0.AAAA', 'not-link'],
    ['no data', 'v1.', 'corrupt'],
    ['not base64url', 'v1.ab+c/d==', 'corrupt'],
    ['an impossible base64 length', 'v1.abcde', 'corrupt'],
    ['garbage that is base64 but not deflate', 'v1.' + 'A'.repeat(40), 'corrupt'],
    ['deflate of something that is not JSON', handMade('not json at all'), 'corrupt'],
    ['JSON that is not a recipe', handMade({ hello: 'world' }), 'corrupt'],
    ['a recipe without a title', handMade({ id: 'r1' }), 'corrupt'],
    ['a recipe with a bad id', handMade({ id: '../../x', title: 'x' }), 'corrupt'],
    ['JSON array', handMade([1, 2, 3]), 'corrupt'],
    ['a newer version', 'v2.' + good().slice(3), 'newer-version'],
    ['a much newer version', 'v9999.AAAA', 'newer-version'],
  ] as const)('%s → %s', (_name, data, code) => {
    expect(codeOf(data)).toBe(code)
  })

  it('a link cut short anywhere is "damaged", never a half recipe', () => {
    const data = good()
    for (const cut of [4, 10, Math.floor(data.length / 3), Math.floor(data.length / 2), data.length - 2, data.length - 1]) {
      expect(codeOf(data.slice(0, cut))).toBe('corrupt')
    }
  })

  it('a changed character is caught or gives a valid recipe, never a throw of another kind', () => {
    const data = good()
    for (let i = 3; i < data.length; i += 7) {
      const changed = data.slice(0, i) + (data[i] === 'A' ? 'B' : 'A') + data.slice(i + 1)
      const code = codeOf(changed)
      expect(['no error', 'corrupt']).toContain(code)
    }
  })

  it('longer than any link is refused before anything is decoded', () => {
    expect(codeOf('v1.' + 'A'.repeat(MAX_LINK_DATA + 100))).toBe('too-big')
  })

  it('a decompression bomb stops at the JSON limit', () => {
    // A few kilobytes that would inflate to 4 MB of spaces around a valid recipe.
    const bomb = `{"id":"r1","title":"x"${' '.repeat(4 * 1024 * 1024)}}`
    const data = handMade(bomb)
    expect(data.length).toBeLessThan(MAX_LINK_DATA)
    expect(bomb.length).toBeGreaterThan(MAX_LINK_JSON_BYTES)
    expect(codeOf(data)).toBe('corrupt')
  })

  it('hostile content goes through the file’s sanitiser: scripts, unknown nodes and personal fields are dropped', () => {
    const data = handMade({
      id: 'r1',
      title: 'Пиріг',
      favorite: true,
      taste: 5,
      source: { kind: 'own' },
      categoryIds: ['cat-soup'],
      coverImageId: 'img-x',
      coverThumb: 'data:image/png;base64,AAAA',
      imageIds: ['img-x'],
      content: {
        type: 'doc',
        content: [
          { type: 'paragraph', content: [{ type: 'text', text: 'ok', marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }] }] },
          { type: 'iframe', attrs: { src: 'https://evil.example' } },
          { type: 'image', attrs: { imageId: 'img-x' } },
        ],
      },
      appearance: { background: 'url(https://evil.example/x.png)' },
    })
    const parsed = decodeRecipeLink(data)
    const r = parsed.recipes[0]
    const text = JSON.stringify(r)
    expect(text).not.toContain('javascript:')
    expect(text).not.toContain('iframe')
    expect(text).not.toContain('evil.example')
    expect(text).not.toContain('"image"')
    expect(r.favorite).toBe(false)
    expect(r.taste).toBeNull()
    expect(r.categoryIds).toEqual([])
    expect(r.coverImageId).toBeNull()
    expect(r.coverThumb).toBeNull()
    expect(r.imageIds).toEqual([])
  })
})
