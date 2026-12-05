import { useId, type KeyboardEvent } from 'react'
import { t } from '../i18n'
import type { Category } from '../data/library'

const fold = (name: string) => name.trim().toLocaleLowerCase()

/** The categories of a recipe in the editor: a chip per category to toggle, and a line to add a
    new one. New categories are only names until the recipe is saved (EditorScreen creates them
    once the recipe is stored), so cancelling the editor leaves no empty category behind. A name
    left typed in the line counts as added. */
export function CategoryPicker({
  categories,
  selected,
  onSelectedChange,
  newName,
  onNewNameChange,
  pending,
  onPendingChange,
}: {
  categories: readonly Category[]
  selected: readonly string[]
  onSelectedChange(ids: string[]): void
  newName: string
  onNewNameChange(name: string): void
  /** New categories chosen in this editor, not created yet. */
  pending: readonly string[]
  onPendingChange(names: string[]): void
}) {
  const id = useId()

  const toggle = (categoryId: string) =>
    onSelectedChange(selected.includes(categoryId) ? selected.filter((item) => item !== categoryId) : [...selected, categoryId])

  const add = () => {
    const name = newName.trim().replace(/\s+/g, ' ')
    if (!name) return
    const existing = categories.find((item) => fold(item.name) === fold(name))
    if (existing) {
      if (!selected.includes(existing.id)) onSelectedChange([...selected, existing.id])
    } else if (!pending.some((item) => fold(item) === fold(name))) {
      onPendingChange([...pending, name])
    }
    onNewNameChange('')
  }

  const keyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return
    // Enter adds the category; it does not save the whole recipe.
    event.preventDefault()
    add()
  }

  return (
    <fieldset className="kd-fieldset">
      <legend className="kd-label">{t('editor.categories')}</legend>
      {(categories.length > 0 || pending.length > 0) && (
        <>
          <p className="kd-chips-hint" id={`${id}-hint`}>
            {t('editor.categories.hint')}
          </p>
          <ul className="kd-chips">
            {categories.map((category) => {
              const on = selected.includes(category.id)
              return (
                <li key={category.id}>
                  <button
                    type="button"
                    className="kd-chip"
                    aria-pressed={on}
                    aria-describedby={`${id}-hint`}
                    onClick={() => toggle(category.id)}
                  >
                    <span className="kd-chip-mark" aria-hidden="true">
                      {on ? '✓' : '+'}
                    </span>
                    {category.emoji && <span aria-hidden="true">{category.emoji}</span>}
                    <span>{category.name}</span>
                  </button>
                </li>
              )
            })}
            {pending.map((name) => (
              <li key={`new-${name}`}>
                <button
                  type="button"
                  className="kd-chip"
                  aria-pressed={true}
                  aria-describedby={`${id}-hint`}
                  onClick={() => onPendingChange(pending.filter((item) => item !== name))}
                >
                  <span className="kd-chip-mark" aria-hidden="true">
                    ✓
                  </span>
                  <span>{name}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="kd-inline-add">
        <label className="kd-visually-hidden" htmlFor={`${id}-new`}>
          {t('editor.categories.new')}
        </label>
        <input
          id={`${id}-new`}
          className="kd-input"
          value={newName}
          onChange={(event) => onNewNameChange(event.target.value)}
          onKeyDown={keyDown}
          placeholder={t('editor.categories.new')}
          autoComplete="off"
          maxLength={40}
        />
        <button type="button" className="kd-add" onClick={add} disabled={!newName.trim()}>
          + {t('editor.categories.add')}
        </button>
      </div>
    </fieldset>
  )
}
