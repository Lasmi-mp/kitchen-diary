import { useId, useState, type InputHTMLAttributes, type KeyboardEvent } from 'react'
import './suggest-input.css'

type InputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'role' | 'list'>

export interface SuggestInputProps extends InputProps {
  value: string
  onValueChange(value: string): void
  /** Called only while the list is open, so a costly lookup runs only for the field in use. */
  getSuggestions(value: string): readonly string[]
  /** A suggestion was chosen (tap, or Enter on the highlighted one). */
  onPick(value: string): void
  /** The accessible name of the list of suggestions. */
  listLabel: string
}

/**
 * A text field with suggestions under it: the WAI-ARIA combobox pattern with a listbox. Arrow keys
 * move through the suggestions, Enter takes the highlighted one, Escape closes the list; a tap
 * takes one too. Free text is always allowed: nothing is chosen unless asked for.
 */
export function SuggestInput({ value, onValueChange, getSuggestions, onPick, listLabel, onKeyDown, onBlur, className, ...rest }: SuggestInputProps) {
  const listId = useId()
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const suggestions = open ? getSuggestions(value) : []
  const expanded = suggestions.length > 0
  const current = active < suggestions.length ? active : -1

  const close = () => {
    setOpen(false)
    setActive(-1)
  }

  const pick = (text: string) => {
    close()
    onPick(text)
  }

  const keyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!open) {
        setOpen(true)
        setActive(event.key === 'ArrowDown' ? 0 : -1)
        return
      }
      const last = suggestions.length - 1
      if (last < 0) return
      if (event.key === 'ArrowDown') setActive(current >= last ? 0 : current + 1)
      else setActive(current <= 0 ? last : current - 1)
      return
    }
    if (event.key === 'Enter' && expanded && current >= 0) {
      event.preventDefault()
      pick(suggestions[current])
      return
    }
    if (event.key === 'Escape' && expanded) {
      event.preventDefault()
      event.stopPropagation()
      close()
      return
    }
    onKeyDown?.(event)
  }

  return (
    <div className="kd-suggest-field">
      <input
        {...rest}
        className={className}
        value={value}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={listId}
        aria-activedescendant={expanded && current >= 0 ? `${listId}-${current}` : undefined}
        autoComplete="off"
        onChange={(event) => {
          onValueChange(event.target.value)
          setOpen(true)
          setActive(-1)
        }}
        onKeyDown={keyDown}
        onBlur={(event) => {
          close()
          onBlur?.(event)
        }}
      />
      <ul className="kd-suggest-list" id={listId} role="listbox" aria-label={listLabel} hidden={!expanded}>
        {suggestions.map((text, index) => (
          <li
            key={`${index}-${text}`}
            id={`${listId}-${index}`}
            role="option"
            aria-selected={index === current}
            className="kd-suggest-option"
            // Keeps the focus in the field, so the tap is not lost to its blur.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => pick(text)}
          >
            {text}
          </li>
        ))}
      </ul>
    </div>
  )
}
