import { EditorContent, useEditor, useEditorState, type Editor } from '@tiptap/react'
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import type { EditorView } from '@tiptap/pm/view'
import type { RichDoc } from '../data/model'
import { HIGHLIGHT_COLORS, TEXT_COLORS, isSafeHref, sanitizeDoc } from '../domain/doc'
import { t, useLang, type Lang } from '../i18n'
import type { StringKey } from '../i18n/strings'
import { EMOJI_GROUPS, searchEmoji } from './emoji'
import { buildExtensions } from './extensions'
import { ICONS } from './icons'
import './richtext.css'

export interface RichTextEditorProps {
  value: RichDoc
  onChange(doc: RichDoc): void
  ariaLabelledBy?: string
  placeholder?: string
  /**
   * Stores a picture the person chose, pasted or dropped and returns its new imageId, or null
   * when it is refused (limit reached, not a picture…; the app tells the person why). Without
   * it the picture button is hidden and pasted or dropped pictures are ignored.
   */
  onAddImage?: (file: Blob) => Promise<string | null>
}

type Panel = 'link' | 'color' | 'highlight' | 'emoji'

/** What the user typed into the link field, as a safe absolute URL (or null). */
export function normalizeHref(input: string): string | null {
  const text = input.trim()
  if (text === '') return null
  let href = text
  if (!/^[a-z][a-z0-9+.-]*:/i.test(text)) {
    href = /^[^\s/@]+@[^\s/@]+\.[^\s/@]+$/.test(text) ? `mailto:${text}` : `https://${text.replace(/^\/\/+/, '')}`
  }
  return isSafeHref(href) ? href : null
}

function sameDoc(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

/** The picture files of a paste or a drop (other files and plain text are not ours). */
export function imageFilesOf(data: DataTransfer | null | undefined): File[] {
  if (!data) return []
  return Array.from(data.files ?? []).filter((file) => file.type.toLowerCase().startsWith('image/'))
}

/**
 * Hands the files to the app one by one and inserts each accepted picture: at `position`
 * (a drop) or at the cursor. Stops at the first refusal: the rest would be refused too.
 */
export async function insertImages(
  editor: Editor,
  files: readonly Blob[],
  onAddImage: (file: Blob) => Promise<string | null>,
  position?: number,
): Promise<number> {
  let inserted = 0
  let at = position
  for (const file of files) {
    let id: string | null
    try {
      id = await onAddImage(file)
    } catch {
      id = null
    }
    if (!id || editor.isDestroyed) break
    if (at === undefined) {
      editor.chain().focus().insertImage({ imageId: id }).run()
    } else {
      const before = editor.state.doc.content.size
      editor.chain().insertImage({ imageId: id }, at).run()
      // The next dropped picture goes after this one.
      at += editor.state.doc.content.size - before
    }
    inserted++
  }
  return inserted
}

export function RichTextEditor({ value, onChange, ariaLabelledBy, placeholder, onAddImage }: RichTextEditorProps) {
  const lang = useLang()
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  const onAddImageRef = useRef(onAddImage)
  onAddImageRef.current = onAddImage
  const placeholderRef = useRef(placeholder ?? '')
  placeholderRef.current = placeholder ?? ''
  // Every document this editor handed out. A parent may render one of them back late (IME and
  // Android input run effects after paint), even an older one than the latest: none of them may
  // replace the content, or the last keystroke would be lost and the cursor would jump.
  const emitted = useRef(new WeakSet<object>())

  // Stable options: useEditor compares them on every render and pushes changes into the editor.
  const [initialContent] = useState(() => sanitizeDoc(value))
  // The placeholder is read through a ref, so a new text (another language) needs no new editor.
  const [extensions] = useState(() => buildExtensions({ placeholder: () => placeholderRef.current }))
  const editorProps = useMemo(
    () => ({
      attributes: {
        class: 'kd-rt kd-rt-content kd-ruled',
        role: 'textbox',
        'aria-multiline': 'true',
        ...(ariaLabelledBy ? { 'aria-labelledby': ariaLabelledBy } : {}),
      },
      handlePaste: (_view: EditorView, event: ClipboardEvent) => {
        const files = imageFilesOf(event.clipboardData)
        if (files.length === 0) return false
        event.preventDefault()
        const add = onAddImageRef.current
        const editor = editorRef.current
        if (add && editor) void insertImages(editor, files, add)
        // Without onAddImage a pasted picture is ignored (not pasted as anything else).
        return true
      },
      handleDrop: (view: EditorView, event: DragEvent, _slice: unknown, moved: boolean) => {
        if (moved) return false
        const files = imageFilesOf(event.dataTransfer)
        if (files.length === 0) return false
        // Always take the drop: otherwise the browser would open the file instead of the app.
        event.preventDefault()
        const add = onAddImageRef.current
        const editor = editorRef.current
        if (add && editor) {
          const at = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos
          void insertImages(editor, files, add, at)
        }
        return true
      },
    }),
    [ariaLabelledBy],
  )
  const editorRef = useRef<Editor | null>(null)

  const editor = useEditor({
    extensions,
    content: initialContent,
    immediatelyRender: true,
    shouldRerenderOnTransaction: false,
    editorProps,
    onUpdate: ({ editor }) => {
      const doc = editor.getJSON() as RichDoc
      emitted.current.add(doc)
      onChangeRef.current(doc)
    },
  })
  editorRef.current = editor

  // A new value from outside (a restored draft, say) replaces the content; any of the
  // editor's own outputs coming back through `value` is ignored, so typing never jumps the cursor.
  useEffect(() => {
    if (value && typeof value === 'object' && emitted.current.has(value)) return
    const next = sanitizeDoc(value)
    if (sameDoc(next, editor.getJSON())) return
    editor.commands.setContent(next, { emitUpdate: false })
  }, [editor, value])

  // Placeholder decorations are drawn per transaction: an empty one redraws them in the new text.
  useEffect(() => {
    if (editor.isDestroyed) return
    editor.view.dispatch(editor.state.tr.setMeta('addToHistory', false))
  }, [editor, placeholder, lang])

  const fileRef = useRef<HTMLInputElement>(null)

  return (
    <div className="kd-rt-editor">
      <Toolbar editor={editor} onPickImage={onAddImage ? () => fileRef.current?.click() : undefined} />
      {onAddImage && (
        <input
          ref={fileRef}
          className="kd-rt-hidden"
          type="file"
          // On phones this offers the gallery and the camera.
          accept="image/*"
          multiple
          tabIndex={-1}
          aria-hidden="true"
          onChange={(event) => {
            const input = event.currentTarget
            const files = Array.from(input.files ?? [])
            // Choosing the same file again must fire change again.
            input.value = ''
            const add = onAddImageRef.current
            if (add && files.length > 0) void insertImages(editor, files, add)
          }}
        />
      )}
      <EditorContent editor={editor} />
    </div>
  )
}

// ----------------------------------------------------------------------------- toolbar

const PICTURE_ICON = (
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <circle cx="9" cy="10" r="1.5" />
    <path d="M21 16l-5-5-8 8" />
  </svg>
)

interface ToolbarState {
  bold: boolean
  italic: boolean
  underline: boolean
  strike: boolean
  h2: boolean
  h3: boolean
  bulletList: boolean
  orderedList: boolean
  taskList: boolean
  blockquote: boolean
  link: boolean
  href: string
  color: string | null
  highlight: string | null
  canUndo: boolean
  canRedo: boolean
}

function readState(editor: Editor): ToolbarState {
  return {
    bold: editor.isActive('bold'),
    italic: editor.isActive('italic'),
    underline: editor.isActive('underline'),
    strike: editor.isActive('strike'),
    h2: editor.isActive('heading', { level: 2 }),
    h3: editor.isActive('heading', { level: 3 }),
    bulletList: editor.isActive('bulletList'),
    orderedList: editor.isActive('orderedList'),
    taskList: editor.isActive('taskList'),
    blockquote: editor.isActive('blockquote'),
    link: editor.isActive('link'),
    href: String(editor.getAttributes('link').href ?? ''),
    color: (editor.getAttributes('textColor').color as string | undefined) ?? null,
    highlight: (editor.getAttributes('highlight').color as string | undefined) ?? null,
    canUndo: editor.can().undo(),
    canRedo: editor.can().redo(),
  }
}

interface Item {
  key: string
  label: StringKey
  content: ReactNode
  /** Toggle buttons report their state with aria-pressed */
  pressed?: boolean
  /** Buttons that open a panel report it with aria-expanded */
  panel?: Panel
  disabled?: boolean
  run?: () => void
  separatorBefore?: boolean
}

function Toolbar({ editor, onPickImage }: { editor: Editor; onPickImage?: () => void }) {
  const state = useEditorState({ editor, selector: ({ editor }) => readState(editor) })
  const [panel, setPanel] = useState<Panel | null>(null)
  const [focusIndex, setFocusIndex] = useState(0)
  const toolbarRef = useRef<HTMLDivElement>(null)
  const panelId = useId()
  const lang = useLang()

  const chain = () => editor.chain().focus()

  const items: Item[] = [
    { key: 'bold', label: 'rt.bold', content: <b aria-hidden="true">B</b>, pressed: state.bold, run: () => chain().toggleBold().run() },
    { key: 'italic', label: 'rt.italic', content: <span aria-hidden="true" className="kd-rt-glyph-i">I</span>, pressed: state.italic, run: () => chain().toggleItalic().run() },
    { key: 'underline', label: 'rt.underline', content: <span aria-hidden="true" className="kd-rt-glyph-u">U</span>, pressed: state.underline, run: () => chain().toggleUnderline().run() },
    { key: 'strike', label: 'rt.strike', content: <span aria-hidden="true" className="kd-rt-glyph-s">S</span>, pressed: state.strike, run: () => chain().toggleStrike().run() },
    { key: 'h2', label: 'rt.heading2', content: <span aria-hidden="true">H2</span>, pressed: state.h2, run: () => chain().toggleHeading({ level: 2 }).run(), separatorBefore: true },
    { key: 'h3', label: 'rt.heading3', content: <span aria-hidden="true">H3</span>, pressed: state.h3, run: () => chain().toggleHeading({ level: 3 }).run() },
    { key: 'bulletList', label: 'rt.bulletList', content: ICONS.bulletList, pressed: state.bulletList, run: () => chain().toggleBulletList().run(), separatorBefore: true },
    { key: 'orderedList', label: 'rt.orderedList', content: ICONS.orderedList, pressed: state.orderedList, run: () => chain().toggleOrderedList().run() },
    { key: 'taskList', label: 'rt.taskList', content: ICONS.taskList, pressed: state.taskList, run: () => chain().toggleTaskList().run() },
    { key: 'blockquote', label: 'rt.blockquote', content: ICONS.blockquote, pressed: state.blockquote, run: () => chain().toggleBlockquote().run() },
    { key: 'horizontalRule', label: 'rt.horizontalRule', content: ICONS.horizontalRule, run: () => chain().setHorizontalRule().run() },
    { key: 'link', label: 'rt.link', content: ICONS.link, panel: 'link', separatorBefore: true },
    { key: 'color', label: 'rt.color', content: ICONS.color, panel: 'color' },
    { key: 'highlight', label: 'rt.highlight', content: ICONS.highlight, panel: 'highlight' },
    { key: 'emoji', label: 'rt.emoji', content: ICONS.emoji, panel: 'emoji' },
    ...(onPickImage ? [{ key: 'image', label: 'photo.insert', content: PICTURE_ICON, run: onPickImage } satisfies Item] : []),
    { key: 'undo', label: 'rt.undo', content: ICONS.undo, disabled: !state.canUndo, run: () => chain().undo().run(), separatorBefore: true },
    { key: 'redo', label: 'rt.redo', content: ICONS.redo, disabled: !state.canRedo, run: () => chain().redo().run() },
  ]

  const buttons = () => Array.from(toolbarRef.current?.querySelectorAll<HTMLButtonElement>(':scope > button') ?? [])

  // One tab stop for the whole toolbar; arrows move inside it (WAI-ARIA toolbar pattern).
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const list = buttons()
    const current = list.indexOf(document.activeElement as HTMLButtonElement)
    if (current < 0) return
    let next = current
    if (event.key === 'ArrowRight') next = (current + 1) % list.length
    else if (event.key === 'ArrowLeft') next = (current - 1 + list.length) % list.length
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = list.length - 1
    else return
    event.preventDefault()
    list[next].focus()
  }

  const closePanel = (returnTo?: Panel) => {
    setPanel(null)
    if (returnTo) toolbarRef.current?.querySelector<HTMLButtonElement>(`[data-key="${returnTo}"]`)?.focus()
    else editor.commands.focus()
  }

  return (
    <div className="kd-rt-dock">
      <div
        ref={toolbarRef}
        className="kd-rt-toolbar"
        role="toolbar"
        aria-label={t('rt.toolbar')}
        onKeyDown={onKeyDown}
      >
        {items.map((item, index) => [
          item.separatorBefore ? <span key={`${item.key}-sep`} className="kd-rt-sep" aria-hidden="true" /> : null,
          <button
            key={item.key}
            type="button"
            data-key={item.key}
            className="kd-rt-btn"
            tabIndex={index === focusIndex ? 0 : -1}
            aria-label={t(item.label)}
            title={t(item.label)}
            aria-pressed={item.pressed === undefined ? undefined : item.pressed}
            aria-expanded={item.panel ? panel === item.panel : undefined}
            aria-controls={item.panel && panel === item.panel ? panelId : undefined}
            aria-disabled={item.disabled ? true : undefined}
            data-active={item.panel === 'link' && state.link ? 'true' : undefined}
            onFocus={() => setFocusIndex(index)}
            // Keep the text selection: the editor must not lose focus on a toolbar tap.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              if (item.disabled) return
              if (item.panel) setPanel(panel === item.panel ? null : item.panel)
              else item.run?.()
            }}
          >
            {item.content}
          </button>,
        ])}
      </div>
      {panel && (
        <div
          id={panelId}
          className="kd-rt-panel"
          role="group"
          aria-label={t(items.find((item) => item.panel === panel)!.label)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault()
              event.stopPropagation()
              closePanel(panel)
            }
          }}
        >
          {panel === 'link' && <LinkPanel editor={editor} href={state.link ? state.href : ''} hasLink={state.link} onDone={() => closePanel()} />}
          {panel === 'color' && (
            <PalettePanel
              keys={TEXT_COLORS}
              current={state.color}
              labelOf={(key) => `rt.color.${key}` as StringKey}
              noneLabel="rt.color.none"
              swatchClass={(key) => `kd-rt-c-${key}`}
              apply={(key) => (key ? chain().setTextColor(key as (typeof TEXT_COLORS)[number]).run() : chain().unsetTextColor().run())}
            />
          )}
          {panel === 'highlight' && (
            <PalettePanel
              keys={HIGHLIGHT_COLORS}
              current={state.highlight}
              labelOf={(key) => `rt.highlight.${key}` as StringKey}
              noneLabel="rt.highlight.none"
              swatchClass={(key) => `kd-rt-h kd-rt-h-${key}`}
              apply={(key) => (key ? chain().setHighlight(key as (typeof HIGHLIGHT_COLORS)[number]).run() : chain().unsetHighlight().run())}
            />
          )}
          {panel === 'emoji' && <EmojiPanel lang={lang} onPick={(emoji) => editor.chain().focus().insertContent(emoji).run()} />}
          <div className="kd-rt-panel-row">
            <button type="button" className="kd-rt-btn kd-rt-text-btn" onClick={() => closePanel(panel)}>
              {t('rt.close')}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

// ----------------------------------------------------------------------------- panels

function LinkPanel({ editor, href, hasLink, onDone }: { editor: Editor; href: string; hasLink: boolean; onDone(): void }) {
  const [text, setText] = useState(href)
  const [invalid, setInvalid] = useState(false)
  const inputId = useId()
  const errorId = useId()
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => inputRef.current?.focus(), [])

  const apply = () => {
    const next = normalizeHref(text)
    if (!next) {
      setInvalid(true)
      return
    }
    const { empty } = editor.state.selection
    if (empty && !editor.isActive('link')) {
      // Nothing selected: the address itself becomes the linked text.
      editor.chain().focus().insertContent({ type: 'text', text: next, marks: [{ type: 'link', attrs: { href: next } }] }).run()
    } else {
      editor.chain().focus().extendMarkRange('link').setLink({ href: next }).run()
    }
    onDone()
  }

  return (
    <form
      className="kd-rt-panel-row"
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        apply()
      }}
    >
      <label className="kd-rt-panel-label" htmlFor={inputId}>
        {t('rt.link.url')}
      </label>
      <input
        ref={inputRef}
        id={inputId}
        className="kd-rt-input"
        type="text"
        inputMode="url"
        autoComplete="off"
        spellCheck={false}
        placeholder="https://"
        value={text}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? errorId : undefined}
        onChange={(event) => {
          setText(event.target.value)
          setInvalid(false)
        }}
      />
      <button type="submit" className="kd-rt-btn kd-rt-text-btn">
        {t('rt.link.apply')}
      </button>
      {hasLink && (
        <button
          type="button"
          className="kd-rt-btn kd-rt-text-btn"
          onClick={() => {
            editor.chain().focus().extendMarkRange('link').unsetLink().run()
            onDone()
          }}
        >
          {t('rt.link.remove')}
        </button>
      )}
      {invalid && (
        <p id={errorId} className="kd-rt-error" role="alert">
          {t('rt.link.invalid')}
        </p>
      )}
    </form>
  )
}

function PalettePanel({
  keys,
  current,
  labelOf,
  noneLabel,
  swatchClass,
  apply,
}: {
  keys: readonly string[]
  current: string | null
  labelOf(key: string): StringKey
  noneLabel: StringKey
  swatchClass(key: string): string
  apply(key: string | null): void
}) {
  return (
    <div className="kd-rt-panel-row">
      {keys.map((key) => (
        <button
          key={key}
          type="button"
          className={`kd-rt-btn kd-rt-swatch ${swatchClass(key)}`}
          aria-label={t(labelOf(key))}
          title={t(labelOf(key))}
          aria-pressed={current === key}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => apply(key)}
        >
          <span aria-hidden="true">A</span>
        </button>
      ))}
      <button
        type="button"
        className="kd-rt-btn kd-rt-text-btn"
        aria-pressed={current === null}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => apply(null)}
      >
        {t(noneLabel)}
      </button>
    </div>
  )
}

function EmojiPanel({ lang, onPick }: { lang: Lang; onPick(emoji: string): void }) {
  const [query, setQuery] = useState('')
  const inputId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const found = useMemo(() => searchEmoji(query), [query])
  const nameIndex = lang === 'uk' ? 1 : 0

  useEffect(() => inputRef.current?.focus(), [])

  const grid = (list: typeof found) => (
    <div className="kd-rt-emoji-grid">
      {list.map((item) => (
        <button
          key={`${item.group}-${item.emoji}`}
          type="button"
          className="kd-rt-btn"
          aria-label={item.name[nameIndex]}
          title={item.name[nameIndex]}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onPick(item.emoji)}
        >
          {item.emoji}
        </button>
      ))}
    </div>
  )

  return (
    <>
      <div className="kd-rt-panel-row">
        <label className="kd-rt-hidden" htmlFor={inputId}>
          {t('rt.emoji.search')}
        </label>
        <input
          ref={inputRef}
          id={inputId}
          className="kd-rt-input"
          type="search"
          autoComplete="off"
          placeholder={t('rt.emoji.search')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      <div className="kd-rt-emoji-scroll">
        {found.length === 0 ? (
          <p role="status">{t('rt.emoji.none')}</p>
        ) : query.trim() ? (
          grid(found)
        ) : (
          EMOJI_GROUPS.map((group) => (
            <section key={group} aria-label={t(`rt.emoji.group.${group}`)}>
              <p className="kd-rt-panel-label kd-rt-emoji-group" aria-hidden="true">
                {t(`rt.emoji.group.${group}`)}
              </p>
              {grid(found.filter((item) => item.group === group))}
            </section>
          ))
        )}
      </div>
    </>
  )
}
