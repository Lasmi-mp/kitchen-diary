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
import { EmojiPicker, firstGraphemes } from './EmojiPicker'
import { NO_CATEGORY, emptyListState, encodeListState } from '../domain/list-state'
import './categories.css'

export { firstGraphemes }

/** The address of the list showing one category (or NO_CATEGORY). */
export const categoryHref = (id: string): string => '#/' + encodeListState({ ...emptyListState(), category: id })

const fold = (name: string) => name.trim().toLocaleLowerCase()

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
          <span className="kd-label">{t('categories.emoji')}</span>
          <EmojiPicker value={emoji} onChange={setEmoji} />
        </div>
      </div>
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
        <ul className="kd-cats-list" ref={listRef}>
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
                      <span className="kd-cats-count" aria-hidden="true">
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
        <ul className="kd-cats-list kd-cats-list-none">
          <li className="kd-cat-item">
            <a className="kd-cat-name" href={categoryHref(NO_CATEGORY)} aria-label={t('categories.open', { name: t('categories.none'), n: counts.none })}>
              <span className="kd-cat-text">{t('categories.none')}</span>
              <span className="kd-cats-count" aria-hidden="true">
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

    </div>
  )
}
