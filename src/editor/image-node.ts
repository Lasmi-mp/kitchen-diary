import { Node, mergeAttributes } from '@tiptap/core'
import { ReactNodeViewRenderer } from '@tiptap/react'
import { IMAGE_ID_PATTERN, IMAGE_WIDTHS } from '../domain/doc'
import { cleanCaption, cleanWidth } from './image-attrs'
import { ImageNodeView } from './ImageNodeView'

// A picture in the text (architecture §7). The node keeps only a REFERENCE (`imageId`) to a
// record of the `images` store, plus an optional caption and width — exactly the attributes
// sanitizeDoc accepts. The editor never sees bytes: the app stores the file and hands back an id.

export interface ImageAttrs {
  imageId: string
  caption?: string
  width?: 'full' | 'half'
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    image: {
      insertImage: (attrs: ImageAttrs, position?: number) => ReturnType
    }
  }
}

export const ImageNode = Node.create({
  name: 'image',
  group: 'block',
  atom: true,
  draggable: true,
  selectable: true,

  // `default: undefined` (not null): getJSON then leaves the attribute out in practice, and the
  // document equals its sanitised form (sanitizeDoc drops empty attributes).
  addAttributes() {
    return {
      imageId: {
        default: undefined,
        parseHTML: (element: HTMLElement) => {
          const id = element.getAttribute('data-image-id')
          return id && IMAGE_ID_PATTERN.test(id) ? id : undefined
        },
        renderHTML: (attributes: Record<string, unknown>) =>
          typeof attributes.imageId === 'string' ? { 'data-image-id': attributes.imageId } : {},
      },
      caption: {
        default: undefined,
        parseHTML: (element: HTMLElement) => cleanCaption(element.getAttribute('data-caption')),
        renderHTML: (attributes: Record<string, unknown>) =>
          typeof attributes.caption === 'string' ? { 'data-caption': attributes.caption } : {},
      },
      width: {
        default: undefined,
        parseHTML: (element: HTMLElement) => cleanWidth(element.getAttribute('data-width')),
        renderHTML: (attributes: Record<string, unknown>) =>
          (IMAGE_WIDTHS as readonly unknown[]).includes(attributes.width) ? { 'data-width': attributes.width as string } : {},
      },
    }
  },

  // Only our own figures (copied inside the editor) are parsed back; a pasted <img> from the
  // web has no id in the store and is dropped by the schema.
  parseHTML() {
    return [
      {
        tag: 'figure[data-image-id]',
        getAttrs: (element) => (IMAGE_ID_PATTERN.test((element as HTMLElement).getAttribute('data-image-id') ?? '') ? null : false),
      },
    ]
  },

  renderHTML({ HTMLAttributes }) {
    return ['figure', mergeAttributes(HTMLAttributes, { class: 'kd-rt-figure' })]
  },

  addCommands() {
    return {
      insertImage:
        (attrs, position) =>
        ({ commands, state }) => {
          if (!IMAGE_ID_PATTERN.test(attrs.imageId)) return false
          const node: { type: string; attrs: Record<string, string> } = { type: this.name, attrs: { imageId: attrs.imageId } }
          const caption = cleanCaption(attrs.caption)
          if (caption) node.attrs.caption = caption
          const width = cleanWidth(attrs.width)
          if (width) node.attrs.width = width
          if (position === undefined) return commands.insertContent(node)
          return commands.insertContentAt(Math.max(0, Math.min(position, state.doc.content.size)), node)
        },
    }
  },

  addNodeView() {
    return ReactNodeViewRenderer(ImageNodeView, { className: 'kd-rt-figure-host' })
  },
})
