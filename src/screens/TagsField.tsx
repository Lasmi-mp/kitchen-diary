import { useId, useMemo, useState } from 'react'
import { t, useLang } from '../i18n'
import { MAX_TAGS, MAX_TAG_LENGTH, normalizeTags, useLibrary } from '../data/library'
import { allTags } from '../domain/search'
import { SuggestInput } from '../ui/SuggestInput'

/** Tags of a recipe in the editor: type a tag, Enter or a comma makes it a chip, × takes it off.
    Text left in the line is added when the recipe is saved (see EditorScreen). */
export function TagsField({
  tags,
  text,
  onChange,
}: {
  tags: readonly string[]
  text: string
  onChange(next: { tags: string[]; text: string }): void
}) {
  const id = useId()
  const lang = useLang()
  const { recipes } = useLibrary()
  const known = useMemo(() => allTags(recipes, lang).map((item) => item.tag), [recipes, lang])
  const full = tags.length >= MAX_TAGS
  // A tag was refused because the recipe has MAX_TAGS already: said aloud, the text stays.
  const [refused, setRefused] = useState(false)

  /** Adds the tags; when some do not fit, nothing is lost: `typed` stays in the line. */
  const add = (more: readonly string[], rest: string, typed: string) => {
    const next = normalizeTags([...tags, ...more])
    const wanted = normalizeTags(more).filter(
      (tag) => !tags.some((item) => item.toLocaleLowerCase() === tag.toLocaleLowerCase()),
    )
    if (next.length - tags.length < wanted.length) {
      setRefused(true)
      onChange({ tags: next, text: typed })
      return
    }
    setRefused(false)
    onChange({ tags: next, text: rest })
  }

  const type = (value: string) => {
    if (!value.includes(',')) {
      onChange({ tags: [...tags], text: value })
      return
    }
    // A comma (typed or pasted) closes every tag before it.
    const parts = value.split(',')
    add(parts.slice(0, -1), parts[parts.length - 1], value.replace(/,+\s*$/, ''))
  }

  const suggestions = (value: string) => {
    const wanted = value.trim().toLocaleLowerCase()
    if (!wanted) return []
    const taken = new Set(tags.map((tag) => tag.toLocaleLowerCase()))
    return known
      .filter((tag) => {
        const lower = tag.toLocaleLowerCase()
        return lower.startsWith(wanted) && lower !== wanted && !taken.has(lower)
      })
      .slice(0, 8)
  }

  return (
    <div className="kd-field">
      <label className="kd-label" htmlFor={`${id}-input`}>
        {t('tags.label')}
      </label>
      {tags.length > 0 && (
        <ul className="kd-chips">
          {tags.map((tag) => (
            <li key={tag} className="kd-tag-chip">
              <span>{tag}</span>
              <button
                type="button"
                className="kd-tag-remove"
                aria-label={t('tags.remove', { tag })}
                onClick={() => {
                  setRefused(false)
                  onChange({ tags: tags.filter((item) => item !== tag), text })
                }}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <SuggestInput
        id={`${id}-input`}
        className="kd-input"
        value={text}
        onValueChange={type}
        getSuggestions={suggestions}
        onPick={(tag) => add([tag], '', text)}
        listLabel={t('tags.suggestions')}
        placeholder={t('tags.placeholder')}
        maxLength={MAX_TAG_LENGTH + 1}
        aria-describedby={full ? `${id}-limit` : undefined}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            if (text.trim()) add([text], '', text)
          } else if (event.key === 'Backspace' && text === '' && tags.length > 0) {
            setRefused(false)
            onChange({ tags: tags.slice(0, -1), text: '' })
          }
        }}
      />
      {full &&
        (refused ? (
          <p className="kd-error" id={`${id}-limit`} role="alert">
            {t('tags.limit', { n: MAX_TAGS })}
          </p>
        ) : (
          <p className="kd-chips-hint" id={`${id}-limit`}>
            {t('tags.limit', { n: MAX_TAGS })}
          </p>
        ))}
    </div>
  )
}
