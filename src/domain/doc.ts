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

// Blocks that end a line. Containers (lists, items, quotes) hold blocks that already do.
const BLOCKS = new Set(['paragraph', 'heading', 'codeBlock', 'horizontalRule', 'image'])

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

// ---------------------------------------------------------------------------
// The schema whitelist. The editor (src/editor/extensions.ts) is built from these same
// lists, and the sanitiser below accepts nothing else, so the two cannot drift apart.
// ---------------------------------------------------------------------------

/** Text colours: a palette KEY is stored, the theme maps it to `var(--kd-rt-c-<key>)`. */
export const TEXT_COLORS = ['red', 'green', 'blue', 'brown'] as const
export type TextColorKey = (typeof TEXT_COLORS)[number]

/** Text backgrounds (marker pen): mapped to `var(--kd-rt-h-<key>)`. */
export const HIGHLIGHT_COLORS = ['yellow', 'pink', 'green', 'blue'] as const
export type HighlightKey = (typeof HIGHLIGHT_COLORS)[number]

export const HEADING_LEVELS = [2, 3] as const
export const IMAGE_WIDTHS = ['full', 'half'] as const
export const IMAGE_ID_PATTERN = /^[A-Za-z0-9_-]{1,80}$/
export const LINK_PROTOCOLS = ['http:', 'https:', 'mailto:'] as const
export const ORDERED_LIST_TYPES = ['1', 'a', 'A', 'i', 'I'] as const

/** Every node type a document may contain. */
export const NODE_TYPES = [
  'doc', 'paragraph', 'text', 'hardBreak', 'heading', 'bulletList', 'orderedList', 'listItem',
  'taskList', 'taskItem', 'blockquote', 'horizontalRule', 'image',
] as const
export type NodeType = (typeof NODE_TYPES)[number]

/** Every mark type a text node may carry. */
export const MARK_TYPES = ['bold', 'italic', 'underline', 'strike', 'link', 'textColor', 'highlight'] as const
export type MarkType = (typeof MARK_TYPES)[number]

export const DOC_LIMITS = {
  maxDepth: 24,
  maxNodes: 20_000,
  maxTextLength: 10_000,
  maxHrefLength: 2_048,
  maxCaptionLength: 300,
  maxListStart: 100_000,
} as const

const CONTROL_CHARS = /[\u0000-\u001F\u007F-\u009F]/

/** Only absolute http:, https: and mailto: links (no javascript:, data:, relative paths…). */
export function isSafeHref(href: unknown): href is string {
  if (typeof href !== 'string' || href.length === 0 || href.length > DOC_LIMITS.maxHrefLength) return false
  if (href !== href.trim() || CONTROL_CHARS.test(href)) return false
  let url: URL
  try {
    url = new URL(href)
  } catch {
    return false
  }
  return (LINK_PROTOCOLS as readonly string[]).includes(url.protocol)
}

export function isTextColor(value: unknown): value is TextColorKey {
  return typeof value === 'string' && (TEXT_COLORS as readonly string[]).includes(value)
}

export function isHighlightColor(value: unknown): value is HighlightKey {
  return typeof value === 'string' && (HIGHLIGHT_COLORS as readonly string[]).includes(value)
}

// --- sanitiser ---------------------------------------------------------------

type Mark = NonNullable<DocNode['marks']>[number]

const INLINE = new Set(['text', 'hardBreak'])
const LIST_ITEM_OF: Record<string, 'listItem' | 'taskItem'> = {
  bulletList: 'listItem',
  orderedList: 'listItem',
  taskList: 'taskItem',
}

interface Budget {
  nodes: number
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function sanitizeMarks(raw: unknown): Mark[] {
  if (!Array.isArray(raw)) return []
  const out: Mark[] = []
  const seen = new Set<string>()
  for (const item of raw.slice(0, MARK_TYPES.length * 2)) {
    if (!isRecord(item) || typeof item.type !== 'string' || seen.has(item.type)) continue
    const attrs = isRecord(item.attrs) ? item.attrs : {}
    let mark: Mark | null = null
    switch (item.type) {
      case 'bold':
      case 'italic':
      case 'underline':
      case 'strike':
        mark = { type: item.type }
        break
      case 'link':
        if (isSafeHref(attrs.href)) mark = { type: 'link', attrs: { href: attrs.href } }
        break
      case 'textColor':
        if (isTextColor(attrs.color)) mark = { type: 'textColor', attrs: { color: attrs.color } }
        break
      case 'highlight':
        if (isHighlightColor(attrs.color)) mark = { type: 'highlight', attrs: { color: attrs.color } }
        break
    }
    if (mark) {
      seen.add(mark.type)
      out.push(mark)
    }
  }
  return out
}

/** A text node, split into consecutive nodes with the same marks when it is longer than
    maxTextLength: a long text is never cut (that would lose data on every round trip). Each
    piece counts against the node budget, so the document as a whole stays bounded. */
function pushText(text: string, marks: Mark[], budget: Budget, out: DocNode[]): void {
  let start = 0
  while (start < text.length && budget.nodes > 0) {
    let end = Math.min(start + DOC_LIMITS.maxTextLength, text.length)
    // Never split a surrogate pair (an emoji) between two nodes.
    const last = text.charCodeAt(end - 1)
    if (end < text.length && last >= 0xd800 && last <= 0xdbff) end--
    const node: DocNode = { type: 'text', text: text.slice(start, end) }
    if (marks.length > 0) node.marks = marks.map((mark) => ({ ...mark }))
    out.push(node)
    budget.nodes--
    start = end
  }
}

function children(raw: Record<string, unknown>): unknown[] {
  return Array.isArray(raw.content) ? raw.content : []
}

/** Inline content: text and hard breaks; anything else gives up its text. */
function sanitizeInline(items: unknown[], depth: number, budget: Budget, out: DocNode[]): void {
  for (const item of items) {
    if (budget.nodes <= 0 || depth > DOC_LIMITS.maxDepth) return
    if (!isRecord(item)) continue
    if (item.type === 'text') {
      if (typeof item.text !== 'string' || item.text === '') continue
      pushText(item.text, sanitizeMarks(item.marks), budget, out)
    } else if (item.type === 'hardBreak') {
      budget.nodes--
      out.push({ type: 'hardBreak' })
    } else {
      // Unknown or misplaced: keep only its text.
      sanitizeInline(children(item), depth + 1, budget, out)
    }
  }
}

function inlineBlock(type: 'paragraph' | 'heading', raw: Record<string, unknown>, depth: number, budget: Budget): DocNode {
  const node: DocNode = { type }
  if (type === 'heading') {
    const attrs = isRecord(raw.attrs) ? raw.attrs : {}
    const level = typeof attrs.level === 'number' && Number.isFinite(attrs.level) ? attrs.level : 2
    node.attrs = { level: level <= 2 ? 2 : 3 }
  }
  const content: DocNode[] = []
  sanitizeInline(children(raw), depth + 1, budget, content)
  if (content.length > 0) node.content = content
  return node
}

function emptyParagraph(): DocNode {
  return { type: 'paragraph' }
}

/** A list item: `paragraph block*` (the editor's content expression). */
function listItem(type: 'listItem' | 'taskItem', raw: Record<string, unknown>, depth: number, budget: Budget): DocNode | null {
  const blocks: DocNode[] = []
  sanitizeBlocks(children(raw), depth + 1, budget, blocks)
  if (blocks.length === 0 || blocks[0].type !== 'paragraph') blocks.unshift(emptyParagraph())
  const node: DocNode = { type, content: blocks }
  if (type === 'taskItem') {
    const attrs = isRecord(raw.attrs) ? raw.attrs : {}
    node.attrs = { checked: attrs.checked === true }
  }
  return node
}

function list(type: 'bulletList' | 'orderedList' | 'taskList', raw: Record<string, unknown>, depth: number, budget: Budget): DocNode | null {
  const itemType = LIST_ITEM_OF[type]
  const items: DocNode[] = []
  for (const child of children(raw)) {
    if (budget.nodes <= 0) break
    if (!isRecord(child)) continue
    if (child.type === 'listItem' || child.type === 'taskItem') {
      budget.nodes--
      const item = listItem(itemType, child, depth + 1, budget)
      if (item) items.push(item)
    } else {
      // A stray block inside a list becomes an item of its own.
      const blocks: DocNode[] = []
      sanitizeBlocks([child], depth + 1, budget, blocks)
      if (blocks.length > 0) {
        budget.nodes--
        const item = listItem(itemType, { content: blocks }, depth + 1, budget)
        if (item) items.push(item)
      }
    }
  }
  if (items.length === 0) return null
  const node: DocNode = { type, content: items }
  if (type === 'orderedList') {
    const attrs = isRecord(raw.attrs) ? raw.attrs : {}
    const start = attrs.start
    const listType = attrs.type
    node.attrs = {
      start:
        typeof start === 'number' && Number.isInteger(start) && start >= 0 && start <= DOC_LIMITS.maxListStart
          ? start
          : 1,
      type:
        typeof listType === 'string' && (ORDERED_LIST_TYPES as readonly string[]).includes(listType) ? listType : null,
    }
  }
  return node
}

function image(raw: Record<string, unknown>): DocNode | null {
  const attrs = isRecord(raw.attrs) ? raw.attrs : {}
  if (typeof attrs.imageId !== 'string' || !IMAGE_ID_PATTERN.test(attrs.imageId)) return null
  const clean: Record<string, unknown> = { imageId: attrs.imageId }
  if (typeof attrs.caption === 'string' && attrs.caption !== '') {
    clean.caption = attrs.caption.replace(/[\u0000-\u001F\u007F]/g, ' ').slice(0, DOC_LIMITS.maxCaptionLength)
  }
  if (typeof attrs.width === 'string' && (IMAGE_WIDTHS as readonly string[]).includes(attrs.width)) {
    clean.width = attrs.width
  }
  return { type: 'image', attrs: clean }
}

/** Block content. Unknown blocks are unwrapped; stray inline content is wrapped in a paragraph. */
function sanitizeBlocks(items: unknown[], depth: number, budget: Budget, out: DocNode[]): void {
  let pendingInline: unknown[] = []
  const flushInline = () => {
    if (pendingInline.length === 0) return
    const paragraph = inlineBlock('paragraph', { content: pendingInline }, depth, budget)
    pendingInline = []
    if (paragraph.content) out.push(paragraph)
  }
  for (const item of items) {
    if (budget.nodes <= 0 || depth > DOC_LIMITS.maxDepth) break
    if (!isRecord(item) || typeof item.type !== 'string') continue
    if (INLINE.has(item.type)) {
      pendingInline.push(item)
      continue
    }
    flushInline()
    budget.nodes--
    switch (item.type) {
      case 'paragraph':
      case 'heading':
        out.push(inlineBlock(item.type, item, depth, budget))
        break
      case 'bulletList':
      case 'orderedList':
      case 'taskList': {
        const node = list(item.type, item, depth, budget)
        if (node) out.push(node)
        break
      }
      case 'listItem':
      case 'taskItem': {
        // An item outside a list: give it the list it needs.
        const node = list(item.type === 'taskItem' ? 'taskList' : 'bulletList', { content: [item] }, depth, budget)
        if (node) out.push(node)
        break
      }
      case 'blockquote': {
        const inner: DocNode[] = []
        sanitizeBlocks(children(item), depth + 1, budget, inner)
        out.push({ type: 'blockquote', content: inner.length > 0 ? inner : [emptyParagraph()] })
        break
      }
      case 'horizontalRule':
        out.push({ type: 'horizontalRule' })
        break
      case 'image': {
        const node = image(item)
        if (node) out.push(node)
        break
      }
      case 'codeBlock':
        // Not offered by the editor: keep the text as a plain paragraph.
        out.push(inlineBlock('paragraph', item, depth, budget))
        break
      default:
        // script, iframe, anything unknown: drop the node itself but keep the text inside it.
        sanitizeBlocks(children(item), depth + 1, budget, out)
    }
  }
  flushInline()
}

/**
 * The security boundary for documents from outside (imports, links, the cloud): a strict
 * whitelist by node type, mark type and attribute. Always returns a valid document.
 */
export function sanitizeDoc(input: unknown): RichDoc {
  try {
    if (!isRecord(input) || input.type !== 'doc') return structuredClone(EMPTY_DOC)
    const content: DocNode[] = []
    sanitizeBlocks(children(input), 1, { nodes: DOC_LIMITS.maxNodes }, content)
    return content.length > 0 ? { type: 'doc', content } : structuredClone(EMPTY_DOC)
  } catch {
    // Hostile getters, proxies, cycles: nothing of it is kept.
    return structuredClone(EMPTY_DOC)
  }
}
