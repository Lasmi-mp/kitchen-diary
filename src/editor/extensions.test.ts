import './test-helpers'
import { Editor } from '@tiptap/core'
import { HIGHLIGHT_COLORS, MARK_TYPES, NODE_TYPES, TEXT_COLORS, sanitizeDoc } from '../domain/doc'
import type { DocNode } from '../data/model'
import { buildExtensions } from './extensions'

let editor: Editor

beforeEach(() => {
  editor = new Editor({ extensions: buildExtensions({ placeholder: 'Write…' }) })
})

afterEach(() => editor.destroy())

function types(node: DocNode, nodes: Set<string>, marks: Set<string>): void {
  nodes.add(node.type)
  node.marks?.forEach((mark) => marks.add(mark.type))
  node.content?.forEach((child) => types(child, nodes, marks))
}

/** Builds a document with every feature through editor commands, as a person would. */
function everything(): DocNode {
  const c = () => editor.chain().focus('end')
  c().insertContent('Heading').setHeading({ level: 2 }).run()
  c().splitBlock().setParagraph().insertContent('Sub').setHeading({ level: 3 }).run()
  c().splitBlock().setParagraph().run()
  for (const [mark, toggle] of [
    ['bold', () => editor.commands.toggleBold()],
    ['italic', () => editor.commands.toggleItalic()],
    ['underline', () => editor.commands.toggleUnderline()],
    ['strike', () => editor.commands.toggleStrike()],
  ] as const) {
    toggle()
    c().insertContent(mark).run()
    toggle()
    c().insertContent(' ').run()
  }
  for (const color of TEXT_COLORS) {
    editor.commands.setTextColor(color)
    c().insertContent(color).run()
    editor.commands.unsetTextColor()
  }
  for (const color of HIGHLIGHT_COLORS) {
    editor.commands.setHighlight(color)
    c().insertContent(`hl-${color}`).run()
    editor.commands.unsetHighlight()
  }
  c().insertContent({ type: 'text', text: 'site', marks: [{ type: 'link', attrs: { href: 'https://example.com/a?b=1' } }] }).run()
  c().insertContent({ type: 'text', text: ' mail', marks: [{ type: 'link', attrs: { href: 'mailto:cook@example.com' } }] }).run()
  c().setHardBreak().insertContent('after break 😋').run()
  c().splitBlock().insertContent('bullet').toggleBulletList().run()
  c().splitListItem('listItem').sinkListItem('listItem').insertContent('nested').run()
  c().liftListItem('listItem').liftListItem('listItem').insertContent('numbered').toggleOrderedList().run()
  c().liftListItem('listItem').insertContent('task').toggleTaskList().run()
  c().splitListItem('taskItem').insertContent('done').run()
  editor.commands.command(({ tr, state }) => {
    // Tick the second task item
    state.doc.descendants((node, pos) => {
      if (node.type.name === 'taskItem' && node.textContent === 'done') tr.setNodeMarkup(pos, undefined, { checked: true })
    })
    return true
  })
  c().liftListItem('taskItem').insertContent('quoted').setBlockquote().run()
  c().lift('blockquote').setHorizontalRule().insertContent('end').run()
  // Pictures: with a caption and half width, and a bare one
  c().insertImage({ imageId: 'photo-1', caption: 'Golden crust', width: 'half' }).run()
  c().insertImage({ imageId: 'photo_2' }).run()
  // Nesting, a ticked step and a numbered list that starts later, as the schema parses them
  const p = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] })
  c().insertContent([
    { type: 'bulletList', content: [{ type: 'listItem', content: [p('outer'), { type: 'bulletList', content: [{ type: 'listItem', content: [p('inner')] }] }] }] },
    { type: 'orderedList', attrs: { start: 3 }, content: [{ type: 'listItem', content: [p('third')] }] },
    {
      type: 'taskList',
      content: [
        { type: 'taskItem', attrs: { checked: true }, content: [p('ticked'), { type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: false }, content: [p('sub-step')] }] }] },
      ],
    },
  ]).run()
  return editor.getJSON() as DocNode
}

test('everything the editor can produce survives sanitizeDoc unchanged', () => {
  const doc = everything()
  const nodes = new Set<string>()
  const marks = new Set<string>()
  types(doc, nodes, marks)
  // The document really exercises every node and mark the editor offers.
  expect([...nodes].sort()).toEqual([...NODE_TYPES].sort())
  expect([...marks].sort()).toEqual([...MARK_TYPES].sort())
  expect(sanitizeDoc(doc)).toEqual(doc)
})

test('the editor schema is a subset of the whitelist', () => {
  const schema = editor.schema
  expect(Object.keys(schema.nodes).every((name) => (NODE_TYPES as readonly string[]).includes(name))).toBe(true)
  expect(Object.keys(schema.marks).every((name) => (MARK_TYPES as readonly string[]).includes(name))).toBe(true)
})

test('a sanitised document loads into the editor as is', () => {
  const doc = everything()
  const other = new Editor({ extensions: buildExtensions(), content: sanitizeDoc(doc) })
  expect(other.getJSON()).toEqual(doc)
  other.destroy()
})

test('editor refuses javascript: links', () => {
  editor.commands.insertContent('x')
  editor.commands.selectAll()
  expect(editor.commands.setLink({ href: 'javascript:alert(1)' })).toBe(false)
  expect(editor.isActive('link')).toBe(false)
})

test('pasted HTML keeps only the schema', () => {
  editor.commands.setContent(
    '<p>a<script>alert(1)</script><a href="javascript:alert(1)">bad</a><span style="color:red" onclick="x()">c</span></p><iframe src="https://x"></iframe>',
  )
  const json = JSON.stringify(editor.getJSON())
  expect(json).not.toMatch(/script|javascript|onclick|iframe|style/)
})

test('image: only a reference and whitelisted attributes reach the document', () => {
  expect(editor.commands.insertImage({ imageId: 'bad id/../' })).toBe(false)
  editor.commands.insertImage({ imageId: 'ok', caption: 'ab', width: 'full' })
  const json = JSON.parse(JSON.stringify(editor.getJSON())) as DocNode
  const image = json.content!.find((node) => node.type === 'image')!
  // 'full' is the default look and is not stored; control characters become spaces
  expect(image).toEqual({ type: 'image', attrs: { imageId: 'ok', caption: 'a b' } })
  expect(sanitizeDoc(json)).toEqual(json)
})

test('pasted HTML: our own figure comes back, a foreign <img> does not', () => {
  editor.commands.setContent(
    '<figure data-image-id="photo-1" data-caption="Crust" data-width="half"></figure><p><img src="https://evil.example/x.png">x</p><figure data-image-id="../x"></figure>',
  )
  const json = JSON.parse(JSON.stringify(editor.getJSON())) as DocNode
  expect(json.content!.filter((node) => node.type === 'image')).toEqual([
    { type: 'image', attrs: { imageId: 'photo-1', caption: 'Crust', width: 'half' } },
  ])
  expect(JSON.stringify(json)).not.toContain('evil')
})
