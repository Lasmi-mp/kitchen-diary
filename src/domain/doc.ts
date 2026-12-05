import type { DocNode, RichDoc } from '../data/model'

// Helpers for the rich-text document. The document is plain JSON (architecture §2.4);
// the editor and the viewer both go through this module.

export const EMPTY_DOC: RichDoc = { type: 'doc', content: [{ type: 'paragraph' }] }

/** Plain text (the stage 1 "method" field) as a document: one paragraph per line. */
export function docFromPlainText(text: string): RichDoc {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const content: DocNode[] = lines.map((line) =>
    line === '' ? { type: 'paragraph' } : { type: 'paragraph', content: [{ type: 'text', text: line }] },
  )
  return { type: 'doc', content: content.length > 0 ? content : [{ type: 'paragraph' }] }
}

const BLOCKS = new Set([
  'paragraph', 'heading', 'blockquote', 'listItem', 'taskItem', 'codeBlock', 'horizontalRule', 'image',
])

function collect(node: DocNode, out: string[]): void {
  if (typeof node.text === 'string') out.push(node.text)
  if (node.type === 'hardBreak') out.push('\n')
  if (node.type === 'image' && typeof node.attrs?.caption === 'string') out.push(node.attrs.caption)
  node.content?.forEach((child) => collect(child, out))
  if (BLOCKS.has(node.type)) out.push('\n')
}

/** The document without formatting: block per line, no trailing blank lines. */
export function docToPlainText(doc: RichDoc | null | undefined): string {
  if (!doc || typeof doc !== 'object') return ''
  const out: string[] = []
  collect(doc, out)
  return out.join('').replace(/\n{3,}/g, '\n\n').trim()
}

export function isEmptyDoc(doc: RichDoc | null | undefined): boolean {
  if (!doc) return true
  const hasImage = (node: DocNode): boolean => node.type === 'image' || (node.content ?? []).some(hasImage)
  return docToPlainText(doc) === '' && !hasImage(doc)
}
