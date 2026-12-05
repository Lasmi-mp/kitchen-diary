import type { DocNode } from '../data/model'
import {
  DOC_LIMITS,
  EMPTY_DOC,
  docFromPlainText,
  docToPlainText,
  isEmptyDoc,
  isSafeHref,
  sanitizeDoc,
} from './doc'

const p = (text: string, marks?: DocNode['marks']): DocNode => ({
  type: 'paragraph',
  content: [marks ? { type: 'text', text, marks } : { type: 'text', text }],
})
const doc = (...content: unknown[]) => ({ type: 'doc', content })

describe('docToPlainText', () => {
  test('headings, lists, tasks and breaks become lines', () => {
    const input: DocNode = {
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Dough' }] },
        { type: 'bulletList', content: [{ type: 'listItem', content: [p('flour')] }, { type: 'listItem', content: [p('water')] }] },
        { type: 'orderedList', attrs: { start: 1, type: null }, content: [{ type: 'listItem', content: [p('mix')] }] },
        {
          type: 'taskList',
          content: [
            { type: 'taskItem', attrs: { checked: true }, content: [p('knead')] },
            { type: 'taskItem', attrs: { checked: false }, content: [p('rest')] },
          ],
        },
        { type: 'paragraph', content: [{ type: 'text', text: 'a' }, { type: 'hardBreak' }, { type: 'text', text: 'b' }] },
        { type: 'horizontalRule' },
        { type: 'image', attrs: { imageId: 'img1', caption: 'Ready' } },
      ],
    }
    expect(docToPlainText(input)).toBe('Dough\nflour\nwater\nmix\nknead\nrest\na\nb\n\nReady')
  })

  test('empty and broken inputs', () => {
    expect(docToPlainText(null)).toBe('')
    expect(docToPlainText(undefined)).toBe('')
    expect(docToPlainText(EMPTY_DOC)).toBe('')
    expect(isEmptyDoc(EMPTY_DOC)).toBe(true)
    expect(isEmptyDoc(sanitizeDoc(doc({ type: 'image', attrs: { imageId: 'a' } })))).toBe(false)
  })

  test('docFromPlainText round-trips through docToPlainText', () => {
    expect(docToPlainText(docFromPlainText('one\r\ntwo'))).toBe('one\ntwo')
  })
})

describe('isSafeHref', () => {
  test.each([
    'https://example.com',
    'http://example.com/a?b=c#d',
    'mailto:cook@example.com',
  ])('accepts %s', (href) => expect(isSafeHref(href)).toBe(true))

  test.each([
    'javascript:alert(1)',
    'JAVASCRIPT:alert(1)',
    ' javascript:alert(1)',
    'java\tscript:alert(1)',
    'vbscript:x',
    'data:text/html,<script>alert(1)</script>',
    'file:///etc/passwd',
    '/relative',
    'example.com',
    '',
    ' https://example.com',
    `https://example.com/${'a'.repeat(DOC_LIMITS.maxHrefLength)}`,
  ])('rejects %j', (href) => expect(isSafeHref(href)).toBe(false))

  test('rejects non-strings', () => {
    for (const value of [null, undefined, 1, {}, ['https://x.y'], { toString: () => 'https://x.y' }]) {
      expect(isSafeHref(value)).toBe(false)
    }
  })
})

describe('sanitizeDoc', () => {
  test.each([null, undefined, 0, 1, 'doc', true, [], [1, 2], () => 1, { type: 'paragraph' }, { type: 'DOC' }, { content: [] }])(
    'garbage %j gives an empty document',
    (input) => expect(sanitizeDoc(input)).toEqual(EMPTY_DOC),
  )

  test('a document with no usable content gives an empty document', () => {
    expect(sanitizeDoc(doc())).toEqual(EMPTY_DOC)
    expect(sanitizeDoc({ type: 'doc', content: 'text' })).toEqual(EMPTY_DOC)
    expect(sanitizeDoc(doc(null, 1, 'x', [], { type: 42 }))).toEqual(EMPTY_DOC)
  })

  test('returns a fresh object, never the shared EMPTY_DOC', () => {
    const out = sanitizeDoc(null)
    expect(out).not.toBe(EMPTY_DOC)
    out.content!.push({ type: 'horizontalRule' })
    expect(EMPTY_DOC.content).toHaveLength(1)
  })

  test('a valid document comes back equal', () => {
    const input = doc(
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Hi' }] },
      p('bold', [{ type: 'bold' }, { type: 'link', attrs: { href: 'https://example.com' } }]),
      { type: 'blockquote', content: [p('q')] },
      { type: 'horizontalRule' },
      { type: 'image', attrs: { imageId: 'abc_1-2', caption: 'Soup', width: 'half' } },
    )
    expect(sanitizeDoc(input)).toEqual(input)
  })

  test('script, iframe and other unknown nodes are dropped, their text kept as text', () => {
    const out = sanitizeDoc(
      doc(
        { type: 'script', content: [{ type: 'text', text: 'alert(1)' }] },
        { type: 'iframe', attrs: { src: 'https://evil.example' } },
        { type: 'paragraph', content: [{ type: 'text', text: 'a' }, { type: 'mention', attrs: { id: 1 }, content: [{ type: 'text', text: 'b' }] }] },
        { type: 'div', content: [p('inside div')] },
        { type: 'codeBlock', attrs: { language: 'js' }, content: [{ type: 'text', text: 'code' }] },
      ),
    )
    expect(out).toEqual(
      doc(
        p('alert(1)'),
        { type: 'paragraph', content: [{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }] },
        p('inside div'),
        p('code'),
      ),
    )
    expect(JSON.stringify(out)).not.toMatch(/script|iframe|evil|mention|language/)
  })

  test('javascript: and other unsafe links lose the link mark, keep the text', () => {
    for (const href of ['javascript:alert(1)', 'data:text/html,x', '//evil.example', 42, { href: 'x' }]) {
      const out = sanitizeDoc(doc(p('click', [{ type: 'link', attrs: { href } }, { type: 'italic' }])))
      expect(out).toEqual(doc(p('click', [{ type: 'italic' }])))
    }
  })

  test('link marks keep only href (no target, rel, onclick, class)', () => {
    const out = sanitizeDoc(
      doc(p('x', [{ type: 'link', attrs: { href: 'https://a.b', target: '_self', rel: 'opener', onclick: 'x()', class: 'c', style: 'x' } }])),
    )
    expect(out).toEqual(doc(p('x', [{ type: 'link', attrs: { href: 'https://a.b' } }])))
  })

  test('unknown marks, duplicates and bad palette keys are dropped', () => {
    const out = sanitizeDoc(
      doc(
        p('x', [
          { type: 'bold' },
          { type: 'bold' },
          { type: 'code' },
          { type: 'style', attrs: { css: 'position:fixed' } },
          { type: 'textColor', attrs: { color: 'red; background:url(x)' } },
          { type: 'highlight', attrs: { color: '#ff0000' } },
          { type: 'bold', attrs: { evil: true } },
          'italic',
          null,
        ] as never),
        p('y', [{ type: 'textColor', attrs: { color: 'green' } }, { type: 'highlight', attrs: { color: 'yellow', extra: 1 } }]),
      ),
    )
    expect(out).toEqual(
      doc(
        p('x', [{ type: 'bold' }]),
        p('y', [{ type: 'textColor', attrs: { color: 'green' } }, { type: 'highlight', attrs: { color: 'yellow' } }]),
      ),
    )
  })

  test('attrs with objects inside are not passed through', () => {
    const out = sanitizeDoc(
      doc(
        { type: 'heading', attrs: { level: { valueOf: () => 2 }, id: { nested: true } }, content: [{ type: 'text', text: 'H' }] },
        { type: 'orderedList', attrs: { start: { n: 5 }, type: { a: 1 } }, content: [{ type: 'listItem', content: [p('i')] }] },
        { type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: { yes: true } }, content: [p('t')] }] },
        { type: 'paragraph', attrs: { style: { color: 'red' } }, content: [{ type: 'text', text: { s: 'x' } }, { type: 'text', text: 'ok' }] },
        { type: 'image', attrs: { imageId: { id: 'a' } } },
        { type: 'image', attrs: { imageId: 'ok', caption: { x: 1 }, width: ['full'] } },
      ),
    )
    expect(out).toEqual(
      doc(
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'H' }] },
        { type: 'orderedList', attrs: { start: 1, type: null }, content: [{ type: 'listItem', content: [p('i')] }] },
        { type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: false }, content: [p('t')] }] },
        p('ok'),
        { type: 'image', attrs: { imageId: 'ok' } },
      ),
    )
  })

  test('heading levels are clamped to 2 and 3, list start to a sane integer', () => {
    const h = (level: unknown) => ({ type: 'heading', attrs: { level }, content: [{ type: 'text', text: 'h' }] })
    const levels = sanitizeDoc(doc(h(1), h(2), h(3), h(6), h(NaN), h('3'))).content!.map((n) => n.attrs?.level)
    expect(levels).toEqual([2, 2, 3, 3, 2, 2])
    const ol = (start: unknown) => ({ type: 'orderedList', attrs: { start }, content: [{ type: 'listItem', content: [p('x')] }] })
    const starts = sanitizeDoc(doc(ol(5), ol(-1), ol(1.5), ol(1e9), ol('7'))).content!.map((n) => n.attrs?.start)
    expect(starts).toEqual([5, 1, 1, 1, 1])
  })

  test('image: id pattern, caption and width', () => {
    const img = (attrs: unknown) => sanitizeDoc(doc({ type: 'image', attrs }))
    expect(img({ imageId: 'abc' })).toEqual(doc({ type: 'image', attrs: { imageId: 'abc' } }))
    expect(img({ imageId: '../etc' })).toEqual(EMPTY_DOC)
    expect(img({ imageId: 'a'.repeat(81) })).toEqual(EMPTY_DOC)
    expect(img({ imageId: 'x', src: 'https://evil/x.png', width: 'huge' })).toEqual(doc({ type: 'image', attrs: { imageId: 'x' } }))
    expect(img({ imageId: 'x', caption: 'a'.repeat(1000) }).content![0].attrs!.caption).toHaveLength(DOC_LIMITS.maxCaptionLength)
    // An image inside a paragraph is not allowed there (images are blocks)
    expect(sanitizeDoc(doc({ type: 'paragraph', content: [{ type: 'image', attrs: { imageId: 'x' } }] }))).toEqual(doc({ type: 'paragraph' }))
  })

  test('structure is repaired: stray text wrapped, lists fixed, empty containers filled', () => {
    const out = sanitizeDoc(
      doc(
        { type: 'text', text: 'loose' },
        { type: 'bulletList', content: [p('not an item'), { type: 'taskItem', attrs: { checked: true }, content: [p('was a task')] }] },
        { type: 'taskList', content: [{ type: 'listItem', content: [p('now a task')] }] },
        { type: 'bulletList', content: [] },
        { type: 'listItem', content: [{ type: 'bulletList', content: [{ type: 'listItem', content: [p('deep')] }] }] },
        { type: 'blockquote', content: [] },
        { type: 'paragraph', content: [{ type: 'text', text: '' }] },
      ),
    )
    expect(out).toEqual(
      doc(
        p('loose'),
        {
          type: 'bulletList',
          content: [
            { type: 'listItem', content: [p('not an item')] },
            { type: 'listItem', content: [p('was a task')] },
          ],
        },
        { type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: false }, content: [p('now a task')] }] },
        {
          type: 'bulletList',
          content: [
            {
              type: 'listItem',
              content: [{ type: 'paragraph' }, { type: 'bulletList', content: [{ type: 'listItem', content: [p('deep')] }] }],
            },
          ],
        },
        { type: 'blockquote', content: [{ type: 'paragraph' }] },
        { type: 'paragraph' },
      ),
    )
  })

  test('absurd nesting is cut at the depth limit without throwing', () => {
    let node: unknown = p('bottom')
    for (let i = 0; i < 10_000; i++) node = { type: 'blockquote', content: [node] }
    const out = sanitizeDoc(doc(node))
    let depth = 0
    let cursor: DocNode | undefined = out
    while (cursor?.content?.[0]) {
      cursor = cursor.content[0]
      depth++
    }
    expect(depth).toBeLessThanOrEqual(DOC_LIMITS.maxDepth + 2)
    expect(JSON.stringify(out)).not.toContain('bottom')
  })

  test('cycles do not hang or throw', () => {
    const quote: { type: string; content: unknown[] } = { type: 'blockquote', content: [] }
    quote.content.push(quote)
    expect(() => sanitizeDoc(doc(quote))).not.toThrow()
  })

  test('the total number of nodes is capped', () => {
    const many = Array.from({ length: DOC_LIMITS.maxNodes * 2 }, (_, i) => p(`line ${i}`))
    const out = sanitizeDoc(doc(...many))
    let count = 0
    const walk = (n: DocNode) => {
      count++
      n.content?.forEach(walk)
    }
    walk(out)
    expect(count).toBeLessThanOrEqual(DOC_LIMITS.maxNodes + 1)
    expect(count).toBeGreaterThan(DOC_LIMITS.maxNodes / 2)
  })

  test('long text is split into nodes with the same marks, never cut', () => {
    const long = 'x'.repeat(DOC_LIMITS.maxTextLength * 2 + 5)
    const out = sanitizeDoc(doc({ type: 'paragraph', content: [{ type: 'text', text: long, marks: [{ type: 'bold' }] }] }))
    const pieces = out.content![0].content!
    expect(pieces.map((n) => n.text!.length)).toEqual([DOC_LIMITS.maxTextLength, DOC_LIMITS.maxTextLength, 5])
    expect(pieces.every((n) => n.marks?.[0]?.type === 'bold')).toBe(true)
    expect(pieces.map((n) => n.text).join('')).toBe(long)
  })

  test('a long text is not split inside an emoji', () => {
    const long = 'x'.repeat(DOC_LIMITS.maxTextLength - 1) + '😋' + 'y'
    const pieces = sanitizeDoc(doc(p(long))).content![0].content!
    expect(pieces.map((n) => n.text).join('')).toBe(long)
    expect(pieces[1].text!.startsWith('😋')).toBe(true)
  })

  test('hostile getters and proxies give an empty document', () => {
    const hostile = {
      type: 'doc',
      get content(): unknown {
        throw new Error('boom')
      },
    }
    expect(sanitizeDoc(hostile)).toEqual(EMPTY_DOC)
    const proxy = new Proxy({}, { get: () => { throw new Error('trap') } })
    expect(sanitizeDoc(proxy)).toEqual(EMPTY_DOC)
  })

  test('prototype keys in input do not leak into output', () => {
    const input = JSON.parse('{"type":"doc","content":[{"type":"paragraph","__proto__":{"polluted":true},"content":[{"type":"text","text":"x","__proto__":{"marks":[{"type":"bold"}]}}]}]}')
    const out = sanitizeDoc(input)
    expect(out).toEqual(doc(p('x')))
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })

  test('output is pure JSON (survives a JSON round trip unchanged)', () => {
    const out = sanitizeDoc(doc(p('a', [{ type: 'bold' }]), { type: 'horizontalRule', attrs: { x: 1 } }))
    expect(JSON.parse(JSON.stringify(out))).toEqual(out)
    expect(out.content![1]).toEqual({ type: 'horizontalRule' })
  })
})
