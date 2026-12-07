import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { t, useLang } from '../i18n'
import { EMOJI, searchEmoji, type EmojiGroup, type EmojiItem } from '../editor/emoji'
import './product-table.css'
import './emoji-picker.css'

/** Dishes come first: these emoji mark chapters of a recipe diary, not shelves of a shop. */
const GROUP_ORDER: readonly EmojiGroup[] = ['dishes', 'sweets', 'drinks', 'kitchen', 'food']

/** The first `max` user-perceived characters: a flag, a skin tone or a family emoji counts as one. */
export function firstGraphemes(text: string, max = 1): string {
  const Segmenter = (Intl as { Segmenter?: typeof Intl.Segmenter }).Segmenter
  if (Segmenter) {
    const parts = [...new Segmenter(undefined, { granularity: 'grapheme' }).segment(text)].map((part) => part.segment)
    return parts.slice(0, max).join('')
  }
  // Without Intl.Segmenter: code points, keeping joiners, variation selectors and skin tones with
  // the character before them, and regional-indicator pairs (flags) together.
  const out: string[] = []
  for (const char of Array.from(text)) {
    const code = char.codePointAt(0) ?? 0
    const joins = code === 0x200d || (code >= 0xfe00 && code <= 0xfe0f) || (code >= 0x1f3fb && code <= 0x1f3ff) || (code >= 0xe0020 && code <= 0xe007f)
    const last = out[out.length - 1]
    const afterJoiner = last !== undefined && last.endsWith('‍')
    const flagPair = last !== undefined && code >= 0x1f1e6 && code <= 0x1f1ff && Array.from(last).length === 1 && (last.codePointAt(0) ?? 0) >= 0x1f1e6 && (last.codePointAt(0) ?? 0) <= 0x1f1ff
    if (last !== undefined && (joins || afterJoiner || flagPair)) out[out.length - 1] = last + char
    else out.push(char)
  }
  return out.slice(0, max).join('')
}

function unique(items: readonly EmojiItem[]): EmojiItem[] {
  const seen = new Set<string>()
  return items.filter((item) => (seen.has(item.emoji) ? false : (seen.add(item.emoji), true)))
}

/**
 * One emoji for a category: a button that opens a small window with a search, a compact grid of
 * dish emoji, and a field for any other emoji pasted or typed from the keyboard.
 */
export function EmojiPicker({ value, onChange }: { value: string; onChange(emoji: string): void }) {
  const id = useId()
  const lang = useLang()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const before = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = before
    }
  }, [open])

  const close = () => {
    setOpen(false)
    setQuery('')
    trigger.current?.focus()
  }

  const choose = (emoji: string) => {
    onChange(emoji)
    close()
  }

  const sections = useMemo(() => {
    if (query.trim() !== '') return [{ group: null, items: searchEmoji(query).filter((item) => item.group !== 'smileys') }]
    const taken = new Set<string>()
    return GROUP_ORDER.map((group) => {
      const items = unique(EMOJI.filter((item) => item.group === group)).filter((item) => !taken.has(item.emoji))
      for (const item of items) taken.add(item.emoji)
      return { group, items }
    })
  }, [query])
  const found = sections.some((section) => section.items.length > 0)

  const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      close()
      return
    }
    if (event.key !== 'Tab' || !panel.current) return
    const stops = panel.current.querySelectorAll<HTMLElement>('button, input')
    const first = stops[0]
    const last = stops[stops.length - 1]
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="kd-emoji-trigger"
        aria-haspopup="dialog"
        aria-label={value ? t('categories.emoji.change', { emoji: value }) : t('categories.emoji.pick')}
        onClick={() => setOpen(true)}
      >
        <span className="kd-emoji-current" aria-hidden="true">
          {value || '＋'}
        </span>
        <span aria-hidden="true">{value ? t('categories.emoji.changeShort') : t('categories.emoji.pick')}</span>
      </button>
      {open && (
        <div className="kd-ppick-veil" onMouseDown={(event) => event.target === event.currentTarget && close()}>
          <div ref={panel} className="kd-ppick kd-emoji-panel" role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} onKeyDown={keyDown}>
            <div className="kd-ppick-head">
              <h2 id={`${id}-title`} className="kd-ppick-title">
                {t('categories.emoji.pick')}
              </h2>
              <button type="button" className="kd-ppick-close" aria-label={t('categories.emoji.close')} onClick={close}>
                <span aria-hidden="true">×</span>
              </button>
            </div>
            <div className="kd-emoji-tools">
              <label className="kd-emoji-field">
                <span className="kd-ptable-label">{t('rt.emoji.search')}</span>
                <input
                  className="kd-ptable-search"
                  type="search"
                  autoComplete="off"
                  autoFocus
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={(event) => {
                    // Enter must not send the form the window was opened from.
                    if (event.key === 'Enter') event.preventDefault()
                  }}
                />
              </label>
              <label className="kd-emoji-field kd-emoji-own">
                <span className="kd-ptable-label">{t('categories.emoji.own')}</span>
                <input
                  className="kd-ptable-search kd-emoji-own-input"
                  autoComplete="off"
                  value={value}
                  // One emoji, however many code points it is made of.
                  onChange={(event) => onChange(firstGraphemes(event.target.value.trim()))}
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter') return
                    event.preventDefault()
                    close()
                  }}
                />
              </label>
            </div>
            <div className="kd-emoji-scroll">
              <button type="button" className="kd-emoji-none" aria-pressed={value === ''} onClick={() => choose('')}>
                {t('categories.emoji.none')}
              </button>
              {!found && <p className="kd-ptable-note" role="status">{t('rt.emoji.none')}</p>}
              {sections.map(
                (section) =>
                  section.items.length > 0 && (
                    <div
                      key={section.group ?? 'found'}
                      className="kd-emoji-grid"
                      role="group"
                      aria-label={section.group ? t(`rt.emoji.group.${section.group}`) : t('rt.emoji.search')}
                    >
                      {section.items.map((item) => (
                        <button
                          key={item.emoji}
                          type="button"
                          className="kd-emoji-cell"
                          aria-pressed={value === item.emoji}
                          aria-label={item.name[lang === 'uk' ? 1 : 0]}
                          title={item.name[lang === 'uk' ? 1 : 0]}
                          onClick={() => choose(item.emoji)}
                        >
                          {item.emoji}
                        </button>
                      ))}
                    </div>
                  ),
              )}
            </div>
          </div>
        </div>
      )}
    </>
  )
}
