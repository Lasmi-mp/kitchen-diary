import './test-helpers'
import type { Editor } from '@tiptap/core'
import { Slice } from '@tiptap/pm/model'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import type { DocNode, RichDoc } from '../data/model'
import { EMPTY_DOC, sanitizeDoc } from '../domain/doc'
import { setImageGetter } from '../data/image-url'
import { setLang, useLang } from '../i18n'
import { RichTextEditor, normalizeHref } from './RichTextEditor'
import { searchEmoji } from './emoji'

const p = (text: string, marks?: DocNode['marks']): DocNode => ({
  type: 'paragraph',
  content: [marks ? { type: 'text', text, marks } : { type: 'text', text }],
})
const doc = (...content: DocNode[]): RichDoc => ({ type: 'doc', content })

beforeEach(() => setLang('en'))

/** TipTap keeps its instance on the editable element. */
function editorOf(container: HTMLElement): Editor {
  return (container.querySelector('.ProseMirror') as unknown as { editor: Editor }).editor
}

function setup(value: RichDoc = doc(p('Stir the soup'))) {
  const onChange = vi.fn<(doc: RichDoc) => void>()
  const utils = render(
    <>
      <h2 id="method">Method</h2>
      <RichTextEditor value={value} onChange={onChange} ariaLabelledBy="method" placeholder="Write the steps" />
    </>,
  )
  const editor = editorOf(utils.container)
  return { ...utils, onChange, editor, last: () => onChange.mock.lastCall?.[0] as RichDoc }
}

function selectAll(editor: Editor) {
  act(() => {
    editor.commands.selectAll()
  })
}

test('mounts with the value on ruled paper, labelled by the heading', () => {
  const { container } = setup()
  const box = screen.getByRole('textbox', { name: 'Method' })
  expect(box).toHaveTextContent('Stir the soup')
  expect(box).toHaveClass('kd-rt', 'kd-ruled')
  expect(box).toHaveAttribute('aria-multiline', 'true')
  expect(container.querySelector('[role="toolbar"]')).toHaveAccessibleName('Text formatting')
})

test('a hostile value is sanitised before it reaches the editor', () => {
  const { editor } = setup({
    type: 'doc',
    content: [
      { type: 'script', content: [{ type: 'text', text: 'x' }] },
      p('a', [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }]),
    ],
  })
  expect(JSON.stringify(editor.getJSON())).not.toMatch(/script|javascript/)
})

test.each([
  ['Bold', 'bold'],
  ['Italic', 'italic'],
  ['Underline', 'underline'],
  ['Strikethrough', 'strike'],
])('%s toggles the %s mark through onChange, with aria-pressed', (label, mark) => {
  const { editor, last } = setup()
  selectAll(editor)
  const button = screen.getByRole('button', { name: label })
  expect(button).toHaveAttribute('aria-pressed', 'false')
  fireEvent.click(button)
  expect(last()).toEqual(doc(p('Stir the soup', [{ type: mark }])))
  expect(button).toHaveAttribute('aria-pressed', 'true')
  fireEvent.click(button)
  expect(last()).toEqual(doc(p('Stir the soup')))
})

test('block buttons produce headings, lists, checklists, quotes and dividers', () => {
  const { editor, last } = setup()
  // A cursor in the first block (StarterKit's trailing node adds an empty paragraph after
  // a heading, so "select all" would span two blocks).
  act(() => {
    editor.commands.setTextSelection(2)
  })
  fireEvent.click(screen.getByRole('button', { name: 'Heading' }))
  expect(last().content![0]).toEqual({ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Stir the soup' }] })
  fireEvent.click(screen.getByRole('button', { name: 'Subheading' }))
  expect(last().content![0].attrs).toEqual({ level: 3 })
  fireEvent.click(screen.getByRole('button', { name: 'Subheading' }))
  expect(last().content![0].type).toBe('paragraph')

  fireEvent.click(screen.getByRole('button', { name: 'Checklist' }))
  expect(last().content![0]).toEqual({
    type: 'taskList',
    content: [{ type: 'taskItem', attrs: { checked: false }, content: [p('Stir the soup')] }],
  })
  expect(screen.getByRole('button', { name: 'Checklist' })).toHaveAttribute('aria-pressed', 'true')
  fireEvent.click(screen.getByRole('button', { name: 'Numbered list' }))
  expect(last().content![0].type).toBe('orderedList')
  fireEvent.click(screen.getByRole('button', { name: 'Bulleted list' }))
  expect(last().content![0].type).toBe('bulletList')
  fireEvent.click(screen.getByRole('button', { name: 'Bulleted list' }))
  fireEvent.click(screen.getByRole('button', { name: 'Quote' }))
  expect(last().content![0]).toEqual({ type: 'blockquote', content: [p('Stir the soup')] })
  fireEvent.click(screen.getByRole('button', { name: 'Divider' }))
  expect(JSON.stringify(last())).toContain('{"type":"horizontalRule"}')
  // Everything the toolbar made is inside the whitelist
  expect(sanitizeDoc(last())).toEqual(last())
})

test('text colour and background store palette keys', () => {
  const { editor, last } = setup()
  selectAll(editor)
  const colour = screen.getByRole('button', { name: 'Text colour' })
  fireEvent.click(colour)
  expect(colour).toHaveAttribute('aria-expanded', 'true')
  fireEvent.click(screen.getByRole('button', { name: 'Green' }))
  expect(last()).toEqual(doc(p('Stir the soup', [{ type: 'textColor', attrs: { color: 'green' } }])))
  expect(screen.getByRole('button', { name: 'Green' })).toHaveAttribute('aria-pressed', 'true')
  fireEvent.click(screen.getByRole('button', { name: 'No colour' }))
  expect(last()).toEqual(doc(p('Stir the soup')))

  fireEvent.click(screen.getByRole('button', { name: 'Text background' }))
  fireEvent.click(screen.getByRole('button', { name: 'Yellow marker' }))
  expect(last()).toEqual(doc(p('Stir the soup', [{ type: 'highlight', attrs: { color: 'yellow' } }])))
})

test('link: add through the inline form, refuse javascript:, then remove', () => {
  const { editor, last } = setup()
  selectAll(editor)
  fireEvent.click(screen.getByRole('button', { name: 'Link' }))
  const field = screen.getByRole('textbox', { name: 'Web address' })
  expect(field).toHaveFocus()

  fireEvent.change(field, { target: { value: 'javascript:alert(1)' } })
  fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
  expect(screen.getByRole('alert')).toHaveTextContent('Only web')
  expect(field).toHaveAttribute('aria-invalid', 'true')
  expect(JSON.stringify(last() ?? {})).not.toContain('javascript')

  fireEvent.change(field, { target: { value: 'example.com/borscht' } })
  fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
  expect(last()).toEqual(doc(p('Stir the soup', [{ type: 'link', attrs: { href: 'https://example.com/borscht' } }])))
  expect(screen.queryByRole('textbox', { name: 'Web address' })).toBeNull()

  act(() => {
    editor.commands.setTextSelection(3)
  })
  fireEvent.click(screen.getByRole('button', { name: 'Link' }))
  expect(screen.getByRole('textbox', { name: 'Web address' })).toHaveValue('https://example.com/borscht')
  fireEvent.click(screen.getByRole('button', { name: 'Remove link' }))
  expect(last()).toEqual(doc(p('Stir the soup')))
})

test('Escape closes a panel and returns focus to its button', () => {
  setup()
  const button = screen.getByRole('button', { name: 'Emoji' })
  fireEvent.click(button)
  const search = screen.getByRole('searchbox', { name: 'Search emoji' })
  fireEvent.keyDown(search, { key: 'Escape' })
  expect(screen.queryByRole('searchbox')).toBeNull()
  expect(button).toHaveFocus()
  expect(button).toHaveAttribute('aria-expanded', 'false')
})

test('emoji: search in English and Ukrainian, insert into the text', () => {
  const { editor, last } = setup()
  act(() => {
    editor.commands.focus('end')
  })
  fireEvent.click(screen.getByRole('button', { name: 'Emoji' }))
  const search = screen.getByRole('searchbox', { name: 'Search emoji' })
  fireEvent.change(search, { target: { value: 'tomat' } })
  fireEvent.click(screen.getByRole('button', { name: 'tomato' }))
  expect(last()).toEqual(doc(p('Stir the soup🍅')))
  fireEvent.change(search, { target: { value: 'нічогоподібного' } })
  expect(screen.getByRole('status')).toHaveTextContent('No emoji found.')
})

test('emoji search helper', () => {
  expect(searchEmoji('борщ').map((e) => e.emoji)).toContain('🍲')
  expect(searchEmoji('смач').map((e) => e.emoji)).toContain('😋')
  expect(searchEmoji('cheese').map((e) => e.emoji)).toEqual(['🧀'])
  expect(searchEmoji('').length).toBeGreaterThanOrEqual(150)
})

test('undo and redo', () => {
  const { editor, last } = setup()
  const undo = screen.getByRole('button', { name: 'Undo' })
  expect(undo).toHaveAttribute('aria-disabled', 'true')
  selectAll(editor)
  fireEvent.click(screen.getByRole('button', { name: 'Bold' }))
  expect(undo).not.toHaveAttribute('aria-disabled')
  fireEvent.click(undo)
  expect(last()).toEqual(doc(p('Stir the soup')))
  fireEvent.click(screen.getByRole('button', { name: 'Redo' }))
  expect(last()).toEqual(doc(p('Stir the soup', [{ type: 'bold' }])))
})

test('toolbar: one tab stop, arrows move between buttons', () => {
  setup()
  const buttons = screen.getAllByRole('button')
  expect(buttons.filter((b) => b.tabIndex === 0)).toHaveLength(1)
  const bold = screen.getByRole('button', { name: 'Bold' })
  act(() => bold.focus())
  fireEvent.keyDown(bold, { key: 'ArrowRight' })
  expect(screen.getByRole('button', { name: 'Italic' })).toHaveFocus()
  fireEvent.keyDown(document.activeElement!, { key: 'End' })
  expect(screen.getByRole('button', { name: 'Redo' })).toHaveFocus()
  fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' })
  expect(bold).toHaveFocus()
})

test('labels follow the interface language', () => {
  setup()
  act(() => setLang('uk'))
  expect(screen.getByRole('button', { name: 'Жирний' })).toBeInTheDocument()
  expect(screen.getByRole('toolbar')).toHaveAccessibleName('Форматування тексту')
})

test('an outside value change replaces the content without echoing back', () => {
  function Host() {
    const [value, setValue] = useState<RichDoc>(doc(p('first')))
    return (
      <>
        <button type="button" onClick={() => setValue(doc(p('restored draft')))}>
          restore
        </button>
        <RichTextEditor value={value} onChange={setValue} />
      </>
    )
  }
  const { container } = render(<Host />)
  const editor = editorOf(container)
  fireEvent.click(screen.getByRole('button', { name: 'restore' }))
  expect(editor.getJSON()).toEqual(doc(p('restored draft')))

  // The editor's own output going round through the parent's state does not reset the cursor
  act(() => {
    editor.commands.setTextSelection(4)
    editor.commands.insertContent('X')
  })
  expect(editor.getJSON()).toEqual(doc(p('resXtored draft')))
  expect(editor.state.selection.from).toBe(5)
})

test('normalizeHref', () => {
  expect(normalizeHref('example.com')).toBe('https://example.com')
  expect(normalizeHref('  http://a.b/c ')).toBe('http://a.b/c')
  expect(normalizeHref('cook@example.com')).toBe('mailto:cook@example.com')
  expect(normalizeHref('javascript:alert(1)')).toBeNull()
  expect(normalizeHref('data:text/html,x')).toBeNull()
  expect(normalizeHref('')).toBeNull()
})

test('an empty document shows the placeholder', () => {
  const { container } = setup(EMPTY_DOC)
  expect(container.querySelector('[data-placeholder="Write the steps"]')).not.toBeNull()
})

// ----------------------------------------------------------------------------- pictures

describe('pictures', () => {
  const png = () => new File([new Uint8Array([1, 2, 3])], 'photo.png', { type: 'image/png' })
  const text = () => new File(['hello'], 'notes.txt', { type: 'text/plain' })

  beforeEach(() => {
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => 'blob:test/1')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    setImageGetter(async () => new Blob(['x'], { type: 'image/webp' }))
  })
  afterEach(() => setImageGetter(null))

  function setupWithImages(add: (file: Blob) => Promise<string | null>, value: RichDoc = doc(p('Stir the soup'))) {
    const onAddImage = vi.fn(add)
    const onChange = vi.fn<(doc: RichDoc) => void>()
    const utils = render(<RichTextEditor value={value} onChange={onChange} onAddImage={onAddImage} />)
    const editor = editorOf(utils.container)
    const last = () => JSON.parse(JSON.stringify(onChange.mock.lastCall?.[0] ?? null)) as RichDoc
    return { ...utils, editor, onAddImage, onChange, last }
  }

  const fileInput = (container: HTMLElement) => container.querySelector<HTMLInputElement>('input[type="file"]')

  test('without onAddImage there is no picture button and pasted pictures are ignored', async () => {
    const { container, editor, onChange } = setup()
    expect(screen.queryByRole('button', { name: 'Insert picture' })).toBeNull()
    expect(fileInput(container)).toBeNull()
    const pasted = fireEvent.paste(editor.view.dom, { clipboardData: { files: [png()], types: ['Files'], getData: () => '' } })
    await act(async () => {})
    expect(pasted).toBe(false) // default prevented: the browser does nothing either
    expect(onChange).not.toHaveBeenCalled()
  })

  test('the toolbar button opens the picker; a chosen file becomes an image node', async () => {
    const { container, editor, onAddImage, last } = setupWithImages(async () => 'img-1')
    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {})
    act(() => {
      editor.commands.focus('end')
    })
    fireEvent.click(screen.getByRole('button', { name: 'Insert picture' }))
    expect(click).toHaveBeenCalledTimes(1)
    const input = fileInput(container)!
    expect(input).toHaveAttribute('accept', 'image/*')
    const file = png()
    await act(async () => {
      fireEvent.change(input, { target: { files: [file] } })
    })
    expect(onAddImage).toHaveBeenCalledWith(file)
    const json = last()
    expect(json.content).toContainEqual({ type: 'image', attrs: { imageId: 'img-1' } })
    expect(sanitizeDoc(json)).toEqual(json)
    // The picture shows in the editor through the URL cache
    expect(container.querySelector('.ProseMirror figure img, .ProseMirror .kd-rt-figure img')).toHaveAttribute('src', 'blob:test/1')
  })

  test('pasting a picture file stores it and inserts it; other files are left alone', async () => {
    const { editor, onAddImage, last } = setupWithImages(async () => 'pasted')
    act(() => {
      editor.commands.focus('end')
    })
    fireEvent.paste(editor.view.dom, { clipboardData: { files: [text()], types: ['Files'], getData: () => '' } })
    await act(async () => {})
    expect(onAddImage).not.toHaveBeenCalled()
    await act(async () => {
      fireEvent.paste(editor.view.dom, { clipboardData: { files: [png()], types: ['Files'], getData: () => '' } })
    })
    expect(onAddImage).toHaveBeenCalledTimes(1)
    expect(last().content).toContainEqual({ type: 'image', attrs: { imageId: 'pasted' } })
  })

  test('dropping picture files inserts them at the drop point, in order', async () => {
    let n = 0
    const { editor, onAddImage, last } = setupWithImages(async () => `drop-${++n}`, doc(p('one'), p('two')))
    // jsdom has no layout, so the drop is handed straight to the editor's drop handler
    // with a known position (after the first paragraph).
    const event = { dataTransfer: { files: [png(), png(), text()] }, preventDefault: vi.fn(), clientX: 0, clientY: 0 }
    vi.spyOn(editor.view, 'posAtCoords').mockReturnValue({ pos: 5, inside: -1, affinity: 0 })
    let handled = false
    await act(async () => {
      handled = editor.view.someProp('handleDrop', (f) => f(editor.view, event as unknown as DragEvent, Slice.empty, false)) === true
    })
    expect(handled).toBe(true)
    expect(event.preventDefault).toHaveBeenCalled()
    expect(onAddImage).toHaveBeenCalledTimes(2)
    expect(last().content).toEqual([
      p('one'),
      { type: 'image', attrs: { imageId: 'drop-1' } },
      { type: 'image', attrs: { imageId: 'drop-2' } },
      p('two'),
    ])
  })

  test('a refused picture inserts nothing and stops the rest', async () => {
    const { container, onAddImage, onChange } = setupWithImages(async () => null)
    await act(async () => {
      fireEvent.change(fileInput(container)!, { target: { files: [png(), png()] } })
    })
    expect(onAddImage).toHaveBeenCalledTimes(1)
    expect(onChange).not.toHaveBeenCalled()
  })

  test('the picture in the editor: caption, half width and remove', async () => {
    const { container, last } = setupWithImages(async () => 'x', doc(p('a'), { type: 'image', attrs: { imageId: 'pic' } }, p('b')))
    // The node view re-renders through a portal after each transaction
    const settle = (fn: () => void) => act(async () => fn())
    await settle(() => {})
    const caption = screen.getByRole('textbox', { name: 'Picture caption' })
    await settle(() => fireEvent.change(caption, { target: { value: 'Golden crust' } }))
    expect(last().content![1]).toEqual({ type: 'image', attrs: { imageId: 'pic', caption: 'Golden crust' } })
    expect(container.querySelector('.ProseMirror img')).toHaveAttribute('alt', 'Golden crust')
    expect(screen.getByRole('textbox', { name: 'Picture caption' })).toHaveValue('Golden crust')

    const half = screen.getByRole('button', { name: 'Half width' })
    expect(half).toHaveAttribute('aria-pressed', 'false')
    await settle(() => fireEvent.click(half))
    expect(last().content![1]).toEqual({ type: 'image', attrs: { imageId: 'pic', caption: 'Golden crust', width: 'half' } })
    expect(screen.getByRole('button', { name: 'Half width' })).toHaveAttribute('aria-pressed', 'true')
    expect(container.querySelector('.ProseMirror .kd-rt-figure-half')).not.toBeNull()
    await settle(() => fireEvent.click(screen.getByRole('button', { name: 'Half width' })))
    expect(last().content![1]).toEqual({ type: 'image', attrs: { imageId: 'pic', caption: 'Golden crust' } })

    await settle(() => fireEvent.change(screen.getByRole('textbox', { name: 'Picture caption' }), { target: { value: '' } }))
    expect(last().content![1]).toEqual({ type: 'image', attrs: { imageId: 'pic' } })
    await settle(() => fireEvent.click(screen.getByRole('button', { name: 'Remove picture' })))
    expect(last()).toEqual(doc(p('a'), p('b')))
    expect(sanitizeDoc(last())).toEqual(last())
  })
})

// ----------------------------------------------------------------------------- review fixes

test('an OLDER document the editor emitted, rendered back late, does not replace the content', () => {
  const emittedDocs: RichDoc[] = []
  let render2: (value: RichDoc) => void = () => {}
  function Host() {
    const [value, setValue] = useState<RichDoc>(doc(p('ab')))
    render2 = setValue
    return (
      <RichTextEditor
        value={value}
        onChange={(next) => {
          emittedDocs.push(next)
          // A parent that lags behind: it does not store the editor's output at once
        }}
      />
    )
  }
  const { container } = render(<Host />)
  const editor = editorOf(container)
  act(() => {
    editor.commands.setTextSelection(3)
    editor.commands.insertContent('c')
  })
  act(() => {
    editor.commands.insertContent('d')
  })
  expect(emittedDocs).toHaveLength(2)
  // The parent now renders the FIRST emitted document (one keystroke behind)
  act(() => render2(emittedDocs[0]))
  expect(editor.getJSON()).toEqual(doc(p('abcd')))
  expect(editor.state.selection.from).toBe(5)
  // A document the editor never emitted (a restored draft) still replaces the content
  act(() => render2(doc(p('restored'))))
  expect(editor.getJSON()).toEqual(doc(p('restored')))
})

test('the placeholder follows the placeholder prop (a new interface language)', () => {
  function Host() {
    const lang = useLang()
    return <RichTextEditor value={EMPTY_DOC} onChange={() => {}} placeholder={lang === 'uk' ? 'Опишіть кроки' : 'Write the steps'} />
  }
  const { container } = render(<Host />)
  expect(container.querySelector('[data-placeholder="Write the steps"]')).not.toBeNull()
  act(() => setLang('uk'))
  expect(container.querySelector('[data-placeholder="Опишіть кроки"]')).not.toBeNull()
  expect(container.querySelector('[data-placeholder="Write the steps"]')).toBeNull()
})
