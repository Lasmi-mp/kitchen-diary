// jsdom has no layout: ProseMirror asks for rectangles and hit-testing when it scrolls the
// cursor into view or maps coordinates. Empty answers are enough for the tests.
// Import this module at the top of a test file that mounts the editor.

function emptyRect(): DOMRect {
  return { x: 0, y: 0, width: 0, height: 0, top: 0, right: 0, bottom: 0, left: 0, toJSON: () => ({}) } as DOMRect
}

function emptyRectList(): DOMRectList {
  const list = [] as unknown as DOMRectList & DOMRect[]
  Object.defineProperty(list, 'item', { value: () => null })
  return list
}

export function stubLayout(): void {
  if (typeof Range !== 'undefined') {
    if (!Range.prototype.getClientRects) Range.prototype.getClientRects = emptyRectList
    if (!Range.prototype.getBoundingClientRect) Range.prototype.getBoundingClientRect = emptyRect
  }
  if (!Element.prototype.getClientRects) Element.prototype.getClientRects = emptyRectList
  if (!document.elementFromPoint) document.elementFromPoint = () => null
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {}
}

stubLayout()
