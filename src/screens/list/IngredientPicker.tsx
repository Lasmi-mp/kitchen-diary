import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { t } from '../../i18n'
import type { Recipe } from '../../data/library'
import { normalizeName, productKey, type CustomProduct, type Lang } from '../../data/nutrition'
import { suggestIngredients, type IngredientSuggestion } from '../../domain/search'
import { ingredientLabel } from './search-context'
import './picker.css'

interface Props {
  label: string
  placeholder: string
  /** chosen product keys (or names for products the dictionary does not know) */
  values: readonly string[]
  onChange(next: string[]): void
  recipes: readonly Recipe[]
  lang: Lang
  extra?: readonly CustomProduct[]
  /** Offer the most used ingredients before anything is typed (the fridge). */
  suggestOnEmpty?: boolean
  /** Extra content under the label: a hint. */
  hint?: string
}

const LIMIT = 8

/**
 * A field to pick ingredients: chosen ones are removable chips, the text field suggests products
 * from the user's own recipes first, then from the dictionary (a combobox: arrows, Enter, Escape).
 * Values are product keys, so the chips follow the interface language.
 */
export function IngredientPicker({ label, placeholder, values, onChange, recipes, lang, extra, suggestOnEmpty, hint }: Props) {
  const id = useId()
  const [text, setText] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)

  const inputRef = useRef<HTMLInputElement>(null)
  const chipRefs = useRef<(HTMLButtonElement | null)[]>([])
  /** After a chip is removed: the index of the chip to focus, or -1 for the text field. */
  const focusAfterRemove = useRef<number | null>(null)

  const chosen = useMemo(() => new Set(values), [values])
  const wanted = open && (text.trim() !== '' || suggestOnEmpty === true)
  const suggestions: IngredientSuggestion[] = useMemo(
    () =>
      wanted
        ? suggestIngredients(text, recipes, lang, LIMIT + values.length, extra).filter((s) => !chosen.has(s.key)).slice(0, LIMIT)
        : [],
    [wanted, text, recipes, lang, extra, values.length, chosen],
  )

  // The removed chip had the focus; it goes to the chip that took its place, the one before it,
  // or the text field when none are left, so keyboard users do not fall back to the page start.
  useEffect(() => {
    const target = focusAfterRemove.current
    if (target === null) return
    focusAfterRemove.current = null
    const chip = target >= 0 ? chipRefs.current[target] : null
    if (chip) chip.focus()
    else inputRef.current?.focus()
  }, [values])

  const remove = (index: number) => {
    const next = values.filter((_, i) => i !== index)
    focusAfterRemove.current = next.length === 0 ? -1 : Math.min(index, next.length - 1)
    onChange(next)
  }
  const listId = `${id}-list`
  const optionId = (i: number) => `${id}-opt-${i}`

  const add = (key: string) => {
    if (key && !chosen.has(key)) onChange([...values, key])
    setText('')
    setActive(-1)
  }

  // Typed text without a chosen suggestion: the suggestion with the same name, else the
  // dictionary's key for it (a product id, or the normalised name of an unknown product).
  const addTyped = () => {
    const name = normalizeName(text)
    if (!name) return
    const same = suggestions.find((s) => normalizeName(s.label) === name)
    add(same ? same.key : productKey(text, extra))
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' && suggestions.length) {
      event.preventDefault()
      setOpen(true)
      setActive((active + 1) % suggestions.length)
    } else if (event.key === 'ArrowUp' && suggestions.length) {
      event.preventDefault()
      setActive(active <= 0 ? suggestions.length - 1 : active - 1)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      if (active >= 0 && suggestions[active]) add(suggestions[active].key)
      else addTyped()
    } else if (event.key === 'Escape' && open) {
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
      setActive(-1)
    }
  }

  const expanded = suggestions.length > 0

  return (
    <div className="kd-picker" role="group" aria-labelledby={`${id}-label`}>
      <p className="kd-label" id={`${id}-label`}>
        {label}
      </p>
      {hint && <p className="kd-picker-hint">{hint}</p>}
      {values.length > 0 && (
        <ul className="kd-filter-chips">
          {values.map((key, index) => {
            const name = ingredientLabel(key, lang, extra)
            return (
              <li key={key}>
                <button
                  type="button"
                  className="kd-filter-chip"
                  aria-label={t('search.chip.remove', { name })}
                  ref={(el) => {
                    chipRefs.current[index] = el
                  }}
                  onClick={() => remove(index)}
                >
                  <span>{name}</span>
                  <span className="kd-filter-chip-x" aria-hidden="true">
                    ✕
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
      <div className="kd-picker-field">
        <input
          ref={inputRef}
          className="kd-input"
          type="text"
          role="combobox"
          autoComplete="off"
          maxLength={100}
          value={text}
          placeholder={placeholder}
          aria-labelledby={`${id}-label`}
          aria-autocomplete="list"
          aria-expanded={expanded}
          aria-controls={listId}
          aria-activedescendant={expanded && active >= 0 ? optionId(active) : undefined}
          onChange={(event) => {
            setText(event.target.value)
            setOpen(true)
            setActive(-1)
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => {
            setOpen(false)
            setActive(-1)
          }}
          onKeyDown={onKeyDown}
        />
        <button
          type="button"
          className="kd-picker-add"
          aria-label={t('search.add.named', { label })}
          disabled={!text.trim()}
          onClick={addTyped}
        >
          +
        </button>
        <ul className="kd-picker-list" id={listId} role="listbox" aria-label={t('search.suggestions')} hidden={!expanded}>
          {suggestions.map((s, i) => (
            <li
              key={s.key}
              id={optionId(i)}
              role="option"
              aria-selected={i === active}
              className="kd-picker-option"
              // Keep the focus in the field, so the list does not close before the click lands.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => add(s.key)}
            >
              {s.label}
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
