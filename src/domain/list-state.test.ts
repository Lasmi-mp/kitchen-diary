import { describe, expect, it } from 'vitest'
import {
  decodeListState,
  emptyListState,
  encodeListState,
  isDefaultListState,
  MAX_LIST_ITEMS,
  MAX_QUERY_LENGTH,
  normalizeListState,
  SORT_KEYS,
  type ListState,
} from './list-state'

const state = (over: Partial<ListState> = {}): ListState => ({ ...emptyListState(), ...over })

describe('encodeListState', () => {
  it('is empty for the default state', () => {
    expect(encodeListState(emptyListState())).toBe('')
    expect(isDefaultListState(state())).toBe(true)
    expect(isDefaultListState(state({ fav: true }))).toBe(false)
  })

  it('writes keys in a fixed order, percent-encoded, lists joined by commas', () => {
    const s = state({ sort: 'title', fav: true, without: ['гриби'], has: ['курка', 'рис'], category: 'c1', q: 'борщ' })
    expect(encodeListState(s)).toBe(
      '?q=%D0%B1%D0%BE%D1%80%D1%89&c=c1&has=%D0%BA%D1%83%D1%80%D0%BA%D0%B0,%D1%80%D0%B8%D1%81&no=%D0%B3%D1%80%D0%B8%D0%B1%D0%B8&fav=1&sort=title',
    )
    expect(encodeListState(state({ photo: true, imported: true, minDifficulty: 2, maxDifficulty: 4, minTaste: 3, tags: ['a b'] }))).toBe(
      '?tag=a%20b&photo=1&imp=1&dmin=2&dmax=4&tmin=3',
    )
  })

  it('escapes separators inside values', () => {
    const enc = encodeListState(state({ q: 'a&b=c,d%e?f/g#h+i', has: ['x,y', '50%'] }))
    expect(enc).toBe('?q=a%26b%3Dc%2Cd%25e%3Ff%2Fg%23h%2Bi&has=x%2Cy,50%25')
    expect(enc.slice(1)).not.toMatch(/[?/#]/)
  })
})

describe('decodeListState', () => {
  it('reads the example format, with or without the "?" or the "#/"', () => {
    const expected = state({ q: 'борщ', category: 'abc', has: ['курка', 'рис'], without: ['гриби'], fav: true, sort: 'title' })
    const raw = 'q=%D0%B1%D0%BE%D1%80%D1%89&c=abc&has=%D0%BA%D1%83%D1%80%D0%BA%D0%B0,%D1%80%D0%B8%D1%81&no=%D0%B3%D1%80%D0%B8%D0%B1%D0%B8&fav=1&sort=title'
    expect(decodeListState(raw)).toEqual(expected)
    expect(decodeListState('?' + raw)).toEqual(expected)
    expect(decodeListState('#/?' + raw)).toEqual(expected)
    // unencoded Cyrillic typed by hand also works
    expect(decodeListState('q=борщ&has=курка,рис')).toMatchObject({ q: 'борщ', has: ['курка', 'рис'] })
  })

  it('tolerates garbage', () => {
    expect(decodeListState('')).toEqual(emptyListState())
    expect(decodeListState('#/')).toEqual(emptyListState())
    expect(decodeListState('&&=&x=1&q')).toEqual(emptyListState())
    expect(decodeListState('q=%E0%A4%A&has=%ZZ,ok&fav=yes&sort=random&dmin=9&tmin=0&dmax=2.5')).toEqual(state({ has: ['ok'] }))
    expect(decodeListState('has=,,%20,a,a,A')).toEqual(state({ has: ['a', 'A'] }))
    expect(decodeListState('tag=Суп,суп,СУП')).toEqual(state({ tags: ['Суп'] }))
    expect(decodeListState('q=a+b')).toEqual(state({ q: 'a b' }))
    expect(decodeListState(undefined as unknown as string)).toEqual(emptyListState())
  })

  it('caps lengths', () => {
    const long = decodeListState('q=' + 'й'.repeat(500) + '&tag=' + Array.from({ length: 100 }, (_, i) => 't' + i).join(','))
    expect(long.q).toBe('й'.repeat(MAX_QUERY_LENGTH))
    expect(long.tags).toHaveLength(MAX_LIST_ITEMS)
    expect(decodeListState('q=' + '😀'.repeat(150)).q).toBe('😀'.repeat(MAX_QUERY_LENGTH))
  })
})

// ── Round trip over many states ─────────────────────────────────────────────────────────────

/** A small deterministic generator, so a failure is reproducible. */
function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

const ALPHABET = [...'абвгґдеєжзиіїйклмнопрстуфхцчшщьюяАБҐЄЇІ', ...'abcXYZ019', ' ', ',', '&', '=', '%', '?', '#', '/', '+', "'", 'ʼ', '’', '-', '😀', ' ', '%25', '%D0']

function randomText(next: () => number, max: number): string {
  const n = Math.floor(next() * max)
  let out = ''
  for (let i = 0; i < n; i++) out += ALPHABET[Math.floor(next() * ALPHABET.length)]
  return out
}

function randomState(next: () => number): ListState {
  const list = () => Array.from({ length: Math.floor(next() * 5) }, () => randomText(next, 12))
  const rating = () => (next() < 0.5 ? null : 1 + Math.floor(next() * 5))
  return {
    q: next() < 0.2 ? '' : randomText(next, 30),
    category: next() < 0.3 ? null : next() < 0.2 ? 'none' : randomText(next, 10),
    tags: list(),
    has: list(),
    without: list(),
    fav: next() < 0.5,
    photo: next() < 0.5,
    imported: next() < 0.5,
    minDifficulty: rating(),
    maxDifficulty: rating(),
    minTaste: rating(),
    sort: SORT_KEYS[Math.floor(next() * SORT_KEYS.length)],
  }
}

describe('round trip', () => {
  it('decode(encode(s)) is the canonical form of s, and encoding it again is identical', () => {
    const next = rng(20261205)
    for (let i = 0; i < 2000; i++) {
      const s = randomState(next)
      const encoded = encodeListState(s)
      const decoded = decodeListState(encoded)
      expect(decoded, encoded).toEqual(normalizeListState(s))
      expect(encodeListState(decoded)).toBe(encoded)
      // the router splits the hash on "/": an encoded state never contains one
      expect(encoded.includes('/')).toBe(false)
    }
  })

  it('keeps hand-picked tricky values exactly', () => {
    const s = state({
      q: '  м’ясо & 50% «жирне», 100%  ',
      category: 'cat,1&2',
      tags: ['Святкове', 'a=b'],
      has: ['сир, твердий', '%D0%B1', 'хліб/булка'],
      without: ['гриби?', '#хештег'],
      sort: 'taste',
    })
    expect(decodeListState(encodeListState(s))).toEqual(s)
  })
})
