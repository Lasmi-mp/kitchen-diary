import { act, fireEvent, render, screen } from '@testing-library/react'
import { setImageGetter } from '../data/image-url'
import type { DocNode } from '../data/model'
import { RichTextView } from './RichTextView'

const p = (text: string, marks?: DocNode['marks']): DocNode => ({
  type: 'paragraph',
  content: [marks ? { type: 'text', text, marks } : { type: 'text', text }],
})
const doc = (...content: unknown[]) => ({ type: 'doc', content }) as DocNode

function view(d: DocNode) {
  return render(<RichTextView doc={d} />).container.firstElementChild as HTMLElement
}

test('the view is notebook paper', () => {
  const root = view(doc(p('x')))
  expect(root).toHaveClass('kd-rt', 'kd-rt-view', 'kd-ruled')
})

test('paragraphs, headings, hard breaks, quote and divider', () => {
  const root = view(
    doc(
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Big' }] },
      { type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: 'Small' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'a' }, { type: 'hardBreak' }, { type: 'text', text: 'b' }] },
      { type: 'paragraph' },
      { type: 'blockquote', content: [p('quoted')] },
      { type: 'horizontalRule' },
    ),
  )
  expect(screen.getByRole('heading', { level: 3, name: 'Big' })).toHaveClass('kd-rt-h2')
  expect(screen.getByRole('heading', { level: 4, name: 'Small' })).toHaveClass('kd-rt-h3')
  const paragraphs = root.querySelectorAll(':scope > p')
  expect(paragraphs[0].innerHTML).toBe('a<br>b')
  // An empty paragraph keeps its line
  expect(paragraphs[1].innerHTML).toBe('<br>')
  expect(root.querySelector('blockquote > p')).toHaveTextContent('quoted')
  expect(root.querySelector('hr')).not.toBeNull()
})

test('marks nest in document order', () => {
  const root = view(
    doc(
      p('all', [
        { type: 'link', attrs: { href: 'https://example.com' } },
        { type: 'bold' },
        { type: 'italic' },
        { type: 'underline' },
        { type: 'strike' },
        { type: 'textColor', attrs: { color: 'red' } },
        { type: 'highlight', attrs: { color: 'yellow' } },
      ]),
    ),
  )
  const a = root.querySelector('p > a')!
  expect(a.innerHTML).toBe('<strong><em><u><s><span class="kd-rt-c kd-rt-c-red"><mark class="kd-rt-h kd-rt-h-yellow">all</mark></span></s></u></em></strong>')
})

test('palette marks render classes only, never inline styles', () => {
  const root = view(doc(p('x', [{ type: 'textColor', attrs: { color: 'blue' } }]), p('y', [{ type: 'highlight', attrs: { color: 'pink' } }])))
  expect(root.querySelector('.kd-rt-c-blue')).toHaveTextContent('x')
  expect(root.querySelector('mark.kd-rt-h-pink')).toHaveTextContent('y')
  expect(root.querySelector('[style]')).toBeNull()
})

test('lists: bullets, numbers with start, nested', () => {
  const root = view(
    doc(
      { type: 'bulletList', content: [{ type: 'listItem', content: [p('one'), { type: 'bulletList', content: [{ type: 'listItem', content: [p('inner')] }] }] }] },
      { type: 'orderedList', attrs: { start: 4, type: null }, content: [{ type: 'listItem', content: [p('four')] }] },
    ),
  )
  expect(root.querySelector('ul > li > ul > li')).toHaveTextContent('inner')
  const ol = root.querySelector('ol')!
  expect(ol.getAttribute('start')).toBe('4')
  expect(ol.hasAttribute('type')).toBe(false)
  expect(ol).toHaveTextContent('four')
})

test('task list checkboxes start from the saved state and tick locally', () => {
  const d = doc({
    type: 'taskList',
    content: [
      { type: 'taskItem', attrs: { checked: true }, content: [p('preheat')] },
      { type: 'taskItem', attrs: { checked: false }, content: [p('bake')] },
    ],
  })
  const before = JSON.stringify(d)
  render(<RichTextView doc={d} />)
  const preheat = screen.getByRole('checkbox', { name: 'preheat' })
  const bake = screen.getByRole('checkbox', { name: 'bake' })
  expect(preheat).toBeChecked()
  expect(bake).not.toBeChecked()
  fireEvent.click(bake)
  expect(bake).toBeChecked()
  // The document itself is not touched
  expect(JSON.stringify(d)).toBe(before)
})

test('unknown nodes and marks are dropped, their text kept', () => {
  const root = view(
    doc(
      { type: 'script', content: [{ type: 'text', text: 'alert(1)' }] },
      { type: 'iframe', attrs: { src: 'https://evil.example' } },
      p('styled', [{ type: 'style', attrs: { css: 'position:fixed' } }, { type: 'bold' }]),
      { type: 'image', attrs: { imageId: 'photo1', caption: 'Later' } },
    ),
  )
  expect(root.querySelector('script, iframe, img, style')).toBeNull()
  expect(root.querySelector('p > strong')).toHaveTextContent('styled')
  expect(root).toHaveTextContent('alert(1)')
  // No image getter is wired here: the picture is a placeholder box with its caption
  expect(root.querySelector('figure .kd-rt-figure-placeholder')).not.toBeNull()
  expect(root.querySelector('figcaption')).toHaveTextContent('Later')
})

test('links: only http, https and mailto, always with safe rel and new tab', () => {
  const root = view(
    doc(
      p('good', [{ type: 'link', attrs: { href: 'https://example.com/x' } }]),
      p('mail', [{ type: 'link', attrs: { href: 'mailto:a@b.c' } }]),
      p('evil', [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }]),
      p('data', [{ type: 'link', attrs: { href: 'data:text/html,x' } }]),
      p('tricky', [{ type: 'link', attrs: { href: 'https://x.y', target: '_self', rel: 'opener', onclick: 'x()' } }]),
    ),
  )
  const links = Array.from(root.querySelectorAll('a'))
  expect(links.map((a) => a.getAttribute('href'))).toEqual(['https://example.com/x', 'mailto:a@b.c', 'https://x.y'])
  for (const a of links) {
    expect(a.getAttribute('rel')).toBe('noopener noreferrer nofollow')
    expect(a.getAttribute('target')).toBe('_blank')
    expect(a.hasAttribute('onclick')).toBe(false)
  }
  expect(root).toHaveTextContent('evil')
  expect(root.innerHTML).not.toMatch(/javascript|data:/)
})

test('garbage renders as an empty page instead of throwing', () => {
  for (const bad of [null, 'x', 42, { type: 'doc', content: 'nope' }]) {
    const root = view(bad as unknown as DocNode)
    expect(root.innerHTML).toBe('<p><br></p>')
  }
})

// ----------------------------------------------------------------------------- pictures

describe('pictures', () => {
  let created = 0
  beforeEach(() => {
    created = 0
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:test/${++created}`)
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  })
  afterEach(() => setImageGetter(null))

  test('a stored picture: figure, lazy img with the caption as alt, figcaption, width class', async () => {
    setImageGetter(async (id) => (id === 'photo1' ? new Blob(['x'], { type: 'image/webp' }) : null))
    const root = view(
      doc(
        { type: 'image', attrs: { imageId: 'photo1', caption: 'Golden crust', width: 'half' } },
        { type: 'image', attrs: { imageId: 'photo1' } },
      ),
    )
    await act(async () => {})
    const figures = root.querySelectorAll('figure')
    expect(figures).toHaveLength(2)
    expect(figures[0]).toHaveClass('kd-rt-figure', 'kd-rt-figure-half')
    expect(figures[1]).toHaveClass('kd-rt-figure-full')
    const img = figures[0].querySelector('img')!
    expect(img).toHaveAttribute('src', 'blob:test/1')
    expect(img).toHaveAttribute('alt', 'Golden crust')
    expect(img).toHaveAttribute('loading', 'lazy')
    expect(figures[0].querySelector('figcaption')).toHaveTextContent('Golden crust')
    // One URL for the same picture shown twice; no caption, no figcaption
    expect(figures[1].querySelector('img')).toHaveAttribute('src', 'blob:test/1')
    expect(figures[1].querySelector('figcaption')).toBeNull()
    expect(created).toBe(1)
  })

  test('a missing picture is a neutral box, never a broken image', async () => {
    setImageGetter(async () => null)
    const root = view(doc({ type: 'image', attrs: { imageId: 'gone', caption: 'Soup' } }))
    await act(async () => {})
    expect(root.querySelector('img')).toBeNull()
    expect(screen.getByRole('img', { name: 'Soup' })).toHaveClass('kd-rt-figure-placeholder')
  })

  test('a picture that fails to decode falls back to the box', async () => {
    setImageGetter(async () => new Blob(['x']))
    const root = view(doc({ type: 'image', attrs: { imageId: 'bad' } }))
    await act(async () => {})
    fireEvent.error(root.querySelector('img')!)
    expect(root.querySelector('img')).toBeNull()
    expect(screen.getByRole('img', { name: 'Picture not available on this device yet' })).toBeInTheDocument()
  })

  test('an image node with a hostile id renders nothing', () => {
    const root = view(doc({ type: 'image', attrs: { imageId: '../../etc' } }, p('after')))
    expect(root.querySelector('figure')).toBeNull()
  })
})

describe('a method with pictures is shown step by step', () => {
  const image = (id: string): DocNode => ({ type: 'image', attrs: { imageId: id } })

  test('some text and the pictures after it make a step; text after a picture starts the next', () => {
    const root = view(doc(p('Melt the butter'), p('Add flour'), image('a'), image('b'), p('Pour in milk'), image('c'), p('Bake')))
    expect(root).toHaveClass('kd-rt', 'kd-rt-view', 'kd-rt-parts')
    // The ruling is under the text only, the pictures lie on clean paper.
    expect(root).not.toHaveClass('kd-ruled')
    const parts = [...root.querySelectorAll('.kd-rt-part')]
    expect(parts.map((part) => part.querySelector('.kd-rt-part-label')?.textContent)).toEqual(['Step 1', 'Step 2', 'Step 3'])
    expect(parts.map((part) => part.querySelectorAll('.kd-rt-part-text p').length)).toEqual([2, 1, 1])
    expect(parts.map((part) => part.querySelectorAll('.kd-rt-part-figures figure').length)).toEqual([2, 1, 0])
    expect(parts[0].querySelector('.kd-rt-part-text')).toHaveClass('kd-ruled')
    expect(root.querySelector('.kd-rt-part-text figure')).toBeNull()
  })

  test('pictures before any text are a part without a label and take no number', () => {
    const root = view(doc(image('a'), p('Melt the butter'), image('b')))
    const parts = [...root.querySelectorAll('.kd-rt-part')]
    expect(parts.map((part) => part.querySelector('.kd-rt-part-label')?.textContent)).toEqual([undefined, 'Step 1'])
  })

  test('in cooking mode the text of a step can still be ticked off', () => {
    render(<RichTextView doc={doc(p('Melt the butter'), image('a'), p('Bake'))} steps />)
    expect(screen.getAllByRole('checkbox', { name: 'Step done' })).toHaveLength(2)
  })

  test('a method without pictures stays one sheet of ruled paper', () => {
    const root = view(doc(p('Melt the butter'), p('Bake')))
    expect(root).toHaveClass('kd-ruled')
    expect(root.querySelector('.kd-rt-part')).toBeNull()
  })
})
