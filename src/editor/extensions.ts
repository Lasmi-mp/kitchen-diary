import type { AnyExtension } from '@tiptap/core'
import { Link } from '@tiptap/extension-link'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { Placeholder } from '@tiptap/extensions'
import { StarterKit } from '@tiptap/starter-kit'
import { HEADING_LEVELS, isSafeHref } from '../domain/doc'
import { t } from '../i18n'
import { ImageNode } from './image-node'
import { Highlight, TextColor } from './marks'

// The editor schema. It must stay a subset of the whitelist in src/domain/doc.ts
// (NODE_TYPES, MARK_TYPES): editor.test.tsx round-trips every feature through sanitizeDoc.

/** Accepts a full safe URL, or a bare "example.com" that linkify will complete with https. */
function allowedUri(url: string): boolean {
  if (isSafeHref(url)) return true
  return !/^[a-z][a-z0-9+.-]*:/i.test(url) && isSafeHref(`https://${url}`)
}

/** The link keeps only `href` in the document; rel and target are fixed at render time. */
const SafeLink = Link.extend({
  addAttributes() {
    return {
      href: {
        default: null,
        parseHTML: (element: HTMLElement) => element.getAttribute('href'),
      },
    }
  },
}).configure({
  openOnClick: false,
  autolink: true,
  linkOnPaste: true,
  defaultProtocol: 'https',
  isAllowedUri: allowedUri,
  HTMLAttributes: { rel: 'noopener noreferrer nofollow', target: '_blank', class: null },
})

export interface ExtensionOptions {
  /** A function is read on every redraw, so the text can follow the interface language. */
  placeholder?: string | (() => string)
}

export function buildExtensions({ placeholder }: ExtensionOptions = {}): AnyExtension[] {
  return [
    StarterKit.configure({
      heading: { levels: [...HEADING_LEVELS] },
      // Not in the recipe schema
      code: false,
      codeBlock: false,
      // Replaced by SafeLink below
      link: false,
    }),
    SafeLink,
    TaskList,
    TaskItem.configure({
      nested: true,
      a11y: { checkboxLabel: (node) => (node.textContent ? `${t('rt.task.done')}: ${node.textContent}` : t('rt.task.done')) },
    }),
    TextColor,
    Highlight,
    ImageNode,
    Placeholder.configure({ placeholder: typeof placeholder === 'function' ? () => placeholder() : (placeholder ?? '') }),
  ]
}
