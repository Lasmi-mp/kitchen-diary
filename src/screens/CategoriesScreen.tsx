import { useEffect, useId, useMemo, useRef, useState, type SyntheticEvent } from 'react'
import { t, useLang } from '../i18n'
import {
  addCategory,
  deleteCategory,
  moveCategory,
  updateCategory,
  useLibrary,
  type Category,
} from '../data/library'
import { EMOJI } from '../editor/emoji'
import { NO_CATEGORY, emptyListState, encodeListState } from '../domain/list-state'
import { useCustomProducts, removeCustomProduct } from './custom-products'
import { CustomProductForm } from './CustomProductForm'
import { ProductTable } from './ProductTable'
import './categories.css'

/** The address of the list showing one category (or NO_CATEGORY). */
export const categoryHref = (id: string): string => '#/' + encodeListState({ ...emptyListState(), category: id })

/** A few food emoji to pick from with one tap; any other can be typed into the field. */
const QUICK_EMOJI = [...new Set(EMOJI.filter((item) => item.group === 'food' || item.group === 'dishes' || item.group === 'sweets' || item.group === 'drinks').map((item) => item.emoji))].slice(0, 24)

const fold = (name: string) => name.trim().toLocaleLowerCase()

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

/** Where the focus goes after the list changed under it. */
type FocusTarget = { id: string; control: 'up' | 'down' | 'edit' }

/** Name and emoji of a category: used to add one and to change one. */
function CategoryFields({
  initial,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial: { name: string; emoji: string }
  submitLabel: string
  /** Returns an error text, or null when done. */
  onSubmit(name: string, emoji: string): string | null
  onCancel?: () => void
}) {
  const id = useId()
  const lang = useLang()
  const [name, setName] = useState(initial.name)
  const [emoji, setEmoji] = useState(initial.emoji)
  const [error, setError] = useState<string | null>(null)
  const nameRef = useRef<HTMLInputElement>(null)

  const submit = (event: SyntheticEvent) => {
    event.preventDefault()
    const problem = onSubmit(name, emoji)
    setError(problem)
    if (problem) {
      nameRef.current?.focus()
      return
    }
    if (!onCancel) {
      setName('')
      setEmoji('')
    }
  }

  return (
    <form className="kd-cat-form" onSubmit={submit} noValidate>
      <div className="kd-cat-form-fields">
        <div className="kd-field">
          <label className="kd-label" htmlFor={`${id}-name`}>
            {t('categories.name')}
          </label>
          <input
            ref={nameRef}
            id={`${id}-name`}
            className="kd-input"
            value={name}
            onChange={(event) => {
              setName(event.target.value)
              setError(null)
            }}
            autoComplete="off"
            maxLength={40}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-error` : undefined}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && onCancel) onCancel()
            }}
          />
        </div>
        <div className="kd-field kd-cat-emoji-field">
          <label className="kd-label" htmlFor={`${id}-emoji`}>
            {t('categories.emoji')}
          </label>
          <input
            id={`${id}-emoji`}
            className="kd-input kd-cat-emoji-input"
            value={emoji}
            // One emoji, however many code points it is made of.
            onChange={(event) => setEmoji(firstGraphemes(event.target.value.trim()))}
            autoComplete="off"
          />
        </div>
      </div>
      <fieldset className="kd-cat-emoji-pick">
        <legend className="kd-cat-hint">{t('categories.emoji.pick')}</legend>
        <button type="button" className="kd-cat-emoji" aria-pressed={emoji === ''} onClick={() => setEmoji('')}>
          <span aria-hidden="true">∅</span>
          <span className="kd-visually-hidden">{t('categories.emoji.none')}</span>
        </button>
        {QUICK_EMOJI.map((item) => {
          const label = EMOJI.find((entry) => entry.emoji === item)?.name[lang === 'uk' ? 1 : 0] ?? item
          return (
            <button key={item} type="button" className="kd-cat-emoji" aria-pressed={emoji === item} aria-label={label} onClick={() => setEmoji(item)}>
              {item}
            </button>
          )
        })}
      </fieldset>
      {error && (
        <p className="kd-error" id={`${id}-error`} role="alert">
          {error}
        </p>
      )}
      <div className="kd-cat-form-actions">
        <button type="submit" className="kd-cat-submit">
          {submitLabel}
        </button>
        {onCancel && (
          <button type="button" className="kd-cat-cancel" onClick={onCancel}>
            {t('categories.cancel')}
          </button>
        )}
      </div>
    </form>
  )
}

/** The user's own products (architecture §17.1): see, change, remove, add. */
function ProductsSection() {
  const products = useCustomProducts()
  const [editing, setEditing] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const remove = (id: string, name: string) => {
    if (window.confirm(t('products.remove.confirm', { name }))) void removeCustomProduct(id)
  }
  return (
    <section className="kd-cat-products" aria-labelledby="kd-products-title">
      <h2 className="kd-cat-subtitle" id="kd-products-title">
        {t('products.title')}
      </h2>
      <p className="kd-cat-hint">{t('products.intro')}</p>
      {products.length === 0 ? (
        <p className="kd-cat-hint">{t('products.empty')}</p>
      ) : (
        <ul className="kd-cat-list">
          {products.map((product) => (
            <li key={product.id} className="kd-cat-item">
              {editing === product.id ? (
                <CustomProductForm product={product} onDone={() => setEditing(null)} onCancel={() => setEditing(null)} />
              ) : (
                <>
                  <p className="kd-cat-name kd-cat-static">
                    <span>{product.name}</span>
                    <span className="kd-cat-count">{t('products.line', { n: Math.round(product.kcal) })}</span>
                  </p>
                  <div className="kd-cat-actions">
                    <button
                      type="button"
                      className="kd-cat-action"
                      aria-label={t('products.editOf', { name: product.name })}
                      onClick={() => setEditing(product.id)}
                    >
                      {t('products.edit')}
                    </button>
                    <button
                      type="button"
                      className="kd-cat-action kd-cat-danger"
                      aria-label={t('products.removeOf', { name: product.name })}
                      onClick={() => remove(product.id, product.name)}
                    >
                      {t('products.remove')}
                    </button>
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {adding ? (
        <CustomProductForm onDone={() => setAdding(false)} onCancel={() => setAdding(false)} />
      ) : (
        <button type="button" className="kd-cat-submit" onClick={() => setAdding(true)}>
          + {t('products.add')}
        </button>
      )}
    </section>
  )
}

/** Categories: the chapters of the diary (architecture §4.3). */
export function CategoriesScreen() {
  useLang()
  const { recipes, categories } = useLibrary()
  const [editing, setEditing] = useState<string | null>(null)
  const [announce, setAnnounce] = useState('')
  const [focusTarget, setFocusTarget] = useState<FocusTarget | null>(null)
  const listRef = useRef<HTMLUListElement>(null)

  // After a move (the button may now be disabled) or a closed edit form, the focus stays on the
  // row instead of falling to the page.
  useEffect(() => {
    if (!focusTarget) return
    setFocusTarget(null)
    const find = (control: FocusTarget['control']) =>
      [...(listRef.current?.querySelectorAll<HTMLButtonElement>(`[data-control="${control}"]`) ?? [])].find(
        (button) => button.dataset.category === focusTarget.id,
      )
    const wanted = find(focusTarget.control)
    const other = focusTarget.control === 'up' ? find('down') : focusTarget.control === 'down' ? find('up') : null
    const target = wanted && !wanted.disabled ? wanted : other && !other.disabled ? other : wanted
    target?.focus()
  }, [focusTarget])

  const move = (id: string, toIndex: number, control: 'up' | 'down') => {
    moveCategory(id, toIndex)
    setFocusTarget({ id, control })
  }

  const closeEdit = (id: string) => {
    setEditing(null)
    setFocusTarget({ id, control: 'edit' })
  }

  const counts = useMemo(() => {
    const out = new Map<string, number>()
    let none = 0
    const known = new Set(categories.map((item) => item.id))
    for (const recipe of recipes) {
      const ids = recipe.categoryIds.filter((id) => known.has(id))
      if (ids.length === 0) none++
      for (const id of new Set(ids)) out.set(id, (out.get(id) ?? 0) + 1)
    }
    return { of: (id: string) => out.get(id) ?? 0, none }
  }, [recipes, categories])

  const taken = (name: string, except?: string) => categories.some((item) => item.id !== except && fold(item.name) === fold(name))

  const add = (name: string, emoji: string): string | null => {
    if (!name.trim()) return t('categories.error.empty')
    if (taken(name)) return t('categories.error.taken')
    const category = addCategory({ name, emoji })
    setAnnounce(t('categories.added', { name: category.name }))
    return null
  }

  const save = (category: Category) => (name: string, emoji: string): string | null => {
    if (!name.trim()) return t('categories.error.empty')
    if (taken(name, category.id)) return t('categories.error.taken')
    if (!updateCategory(category.id, { name, emoji })) return t('categories.error.taken')
    closeEdit(category.id)
    return null
  }

  const remove = (category: Category) => {
    if (window.confirm(t('categories.delete.confirm', { name: category.name, n: counts.of(category.id) }))) deleteCategory(category.id)
  }

  return (
    <div className="kd-categories">
      <h1>{t('screen.categories.title')}</h1>
      <p className="kd-cat-hint">{t('categories.intro')}</p>

      {categories.length === 0 ? (
        <p className="kd-cat-empty">{t('categories.empty')}</p>
      ) : (
        <ul className="kd-cat-list" ref={listRef}>
          {categories.map((category, index) => {
            const n = counts.of(category.id)
            return (
              <li key={category.id} className="kd-cat-item">
                {editing === category.id ? (
                  <CategoryFields
                    initial={{ name: category.name, emoji: category.emoji }}
                    submitLabel={t('categories.save')}
                    onSubmit={save(category)}
                    onCancel={() => closeEdit(category.id)}
                  />
                ) : (
                  <>
                    <a className="kd-cat-name" href={categoryHref(category.id)} aria-label={t('categories.open', { name: category.name, n })}>
                      {category.emoji && <span aria-hidden="true">{category.emoji}</span>}
                      <span className="kd-cat-text">{category.name}</span>
                      <span className="kd-cat-count" aria-hidden="true">
                        {n}
                      </span>
                    </a>
                    <div className="kd-cat-actions">
                      <button
                        type="button"
                        className="kd-cat-move"
                        aria-label={t('categories.up', { name: category.name })}
                        data-category={category.id}
                        data-control="up"
                        disabled={index === 0}
                        onClick={() => move(category.id, index - 1, 'up')}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        className="kd-cat-move"
                        aria-label={t('categories.down', { name: category.name })}
                        data-category={category.id}
                        data-control="down"
                        disabled={index === categories.length - 1}
                        onClick={() => move(category.id, index + 1, 'down')}
                      >
                        ↓
                      </button>
                      <button
                        type="button"
                        className="kd-cat-action"
                        aria-label={t('categories.editOf', { name: category.name })}
                        data-category={category.id}
                        data-control="edit"
                        onClick={() => setEditing(category.id)}
                      >
                        {t('categories.edit')}
                      </button>
                      <button
                        type="button"
                        className="kd-cat-action kd-cat-danger"
                        aria-label={t('categories.deleteOf', { name: category.name })}
                        onClick={() => remove(category)}
                      >
                        {t('categories.delete')}
                      </button>
                    </div>
                  </>
                )}
              </li>
            )
          })}
        </ul>
      )}

      {counts.none > 0 && (
        <ul className="kd-cat-list kd-cat-list-none">
          <li className="kd-cat-item">
            <a className="kd-cat-name" href={categoryHref(NO_CATEGORY)} aria-label={t('categories.open', { name: t('categories.none'), n: counts.none })}>
              <span className="kd-cat-text">{t('categories.none')}</span>
              <span className="kd-cat-count" aria-hidden="true">
                {counts.none}
              </span>
            </a>
          </li>
        </ul>
      )}

      <section className="kd-cat-new" aria-labelledby="kd-cat-new-title">
        <h2 className="kd-cat-subtitle" id="kd-cat-new-title">
          {t('categories.add.title')}
        </h2>
        <CategoryFields initial={{ name: '', emoji: '' }} submitLabel={t('categories.add')} onSubmit={add} />
        <p className="kd-visually-hidden" role="status">
          {announce}
        </p>
      </section>

      <ProductsSection />
      <section className="kd-cat-products" aria-labelledby="kd-ptable-title">
        <h2 className="kd-cat-subtitle" id="kd-ptable-title">
          {t('products.table.title')}
        </h2>
        <p className="kd-cat-hint">{t('products.table.intro')}</p>
        <ProductTable />
      </section>
    </div>
  )
}
