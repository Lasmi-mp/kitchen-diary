import { Mark, mergeAttributes } from '@tiptap/core'
import { isHighlightColor, isTextColor, type HighlightKey, type TextColorKey } from '../domain/doc'

// Text colour and marker pen. Both keep a palette KEY (never a CSS value), so a document
// stays theme-independent and cannot carry arbitrary styles. richtext.css maps key → var(--kd-rt-…).

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    textColor: {
      setTextColor: (color: TextColorKey) => ReturnType
      unsetTextColor: () => ReturnType
    }
    highlight: {
      setHighlight: (color: HighlightKey) => ReturnType
      unsetHighlight: () => ReturnType
    }
  }
}

export const TextColor = Mark.create({
  name: 'textColor',

  addAttributes() {
    return {
      color: {
        default: null,
        parseHTML: (element) => {
          const value = element.getAttribute('data-text-color')
          return isTextColor(value) ? value : null
        },
        renderHTML: (attributes) =>
          isTextColor(attributes.color)
            ? { 'data-text-color': attributes.color, class: `kd-rt-c kd-rt-c-${attributes.color}` }
            : {},
      },
    }
  },

  parseHTML() {
    return [{ tag: 'span[data-text-color]', getAttrs: (el) => (isTextColor(el.getAttribute('data-text-color')) ? null : false) }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes), 0]
  },

  addCommands() {
    return {
      setTextColor:
        (color) =>
        ({ commands }) =>
          isTextColor(color) ? commands.setMark(this.name, { color }) : false,
      unsetTextColor:
        () =>
        ({ commands }) =>
          commands.unsetMark(this.name),
    }
  },
})

export const Highlight = Mark.create({
  name: 'highlight',

  addAttributes() {
    return {
      color: {
        default: null,
        parseHTML: (element) => {
          const value = element.getAttribute('data-highlight')
          return isHighlightColor(value) ? value : null
        },
        renderHTML: (attributes) =>
          isHighlightColor(attributes.color)
            ? { 'data-highlight': attributes.color, class: `kd-rt-h kd-rt-h-${attributes.color}` }
            : {},
      },
    }
  },

  parseHTML() {
    return [{ tag: 'mark[data-highlight]', getAttrs: (el) => (isHighlightColor(el.getAttribute('data-highlight')) ? null : false) }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['mark', mergeAttributes(HTMLAttributes), 0]
  },

  addCommands() {
    return {
      setHighlight:
        (color) =>
        ({ commands }) =>
          isHighlightColor(color) ? commands.setMark(this.name, { color }) : false,
      unsetHighlight:
        () =>
        ({ commands }) =>
          commands.unsetMark(this.name),
    }
  },
})
