import { useId, useMemo, useState } from 'react'
import { t } from '../../i18n'
import type { Recipe } from '../../data/library'
import type { CustomProduct, Lang } from '../../data/nutrition'
import type { ListState, SortKey } from '../../domain/list-state'
import { allTags } from '../../domain/search'
import { IngredientPicker } from './IngredientPicker'
import './filters.css'

/** Filters behind the disclosure; the category is in the search box and counted there. */
export function activeFilterCount(s: ListState): number {
  return (
    s.tags.length +
    s.has.length +
    s.without.length +
    Number(s.fav) +
    Number(s.photo) +
    Number(s.imported) +
    Number(s.minDifficulty !== null) +
    Number(s.maxDifficulty !== null) +
    Number(s.minTaste !== null)
  )
}

/** Anything that narrows the list besides the search text (the category included). */
export const hasActiveFilters = (s: ListState): boolean => activeFilterCount(s) > 0 || s.category !== null

/** Everything back to "all recipes", keeping only the search text. */
const RESET: Partial<ListState> = {
  category: null,
  tags: [],
  has: [],
  without: [],
  fav: false,
  photo: false,
  imported: false,
  minDifficulty: null,
  maxDifficulty: null,
  minTaste: null,
  sort: 'auto',
}

interface Props {
  state: ListState
  activeCount: number
  onChange(patch: Partial<ListState>): void
  recipes: readonly Recipe[]
  lang: Lang
  extra?: readonly CustomProduct[]
  fridgeHref: string
}

const RATINGS = [1, 2, 3, 4, 5]

export function ListFilters({ state, activeCount, onChange, recipes, lang, extra, fridgeHref }: Props) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const tags = useMemo(() => allTags(recipes, lang), [recipes, lang])
  const chosenTags = new Set(state.tags.map((tag) => tag.toLowerCase()))

  const toggleTag = (tag: string) => {
    const folded = tag.toLowerCase()
    onChange({
      tags: chosenTags.has(folded) ? state.tags.filter((x) => x.toLowerCase() !== folded) : [...state.tags, tag],
    })
  }

  const hasQuery = state.q.trim() !== ''
  const sorts: { key: SortKey; label: string }[] = [
    { key: 'auto', label: hasQuery ? t('search.sort.relevance') : t('search.sort.updated') },
    // "Recently changed" is what `auto` means without a query; it is offered apart only with one.
    ...(hasQuery || state.sort === 'updated' ? [{ key: 'updated' as const, label: t('search.sort.updated') }] : []),
    { key: 'title', label: t('search.sort.title') },
    { key: 'created', label: t('search.sort.created') },
    { key: 'difficulty', label: t('search.sort.difficulty') },
    { key: 'taste', label: t('search.sort.taste') },
  ]

  const rating = (value: number | null, label: string, field: 'minDifficulty' | 'maxDifficulty' | 'minTaste') => (
    <label className="kd-filter-select">
      <span className="kd-label">{label}</span>
      <select
        className="kd-input"
        value={value ?? ''}
        onChange={(event) => onChange({ [field]: event.target.value ? Number(event.target.value) : null })}
      >
        <option value="">{t('search.rating.any')}</option>
        {RATINGS.map((n) => (
          <option key={n} value={n}>
            {t('search.rating.n', { n })}
          </option>
        ))}
      </select>
    </label>
  )

  const check = (checked: boolean, label: string, field: 'fav' | 'photo' | 'imported') => (
    <label className="kd-filter-check">
      <input type="checkbox" checked={checked} onChange={(event) => onChange({ [field]: event.target.checked })} />
      <span>{label}</span>
    </label>
  )

  return (
    <div className="kd-filters">
      <div className="kd-filter-bar">
        <button
          type="button"
          className="kd-filter-toggle"
          aria-expanded={open}
          aria-controls={`${id}-panel`}
          data-active={activeCount > 0 ? 'true' : undefined}
          onClick={() => setOpen(!open)}
        >
          {activeCount > 0 ? `${t('search.filters')} · ${t('search.filters.active', { n: activeCount })}` : t('search.filters')}
          <span aria-hidden="true"> {open ? '▴' : '▾'}</span>
        </button>
        <a className="kd-fridge-link" href={fridgeHref}>
          {t('search.fridge.link')}
        </a>
        {hasActiveFilters(state) && (
          <button type="button" className="kd-reset" onClick={() => onChange(RESET)}>
            {t('search.filters.reset')}
          </button>
        )}
      </div>

      <div className="kd-filter-panel" id={`${id}-panel`} hidden={!open}>
        {tags.length > 0 && (
          <div className="kd-filter-group" role="group" aria-labelledby={`${id}-tags`}>
            <p className="kd-label" id={`${id}-tags`}>
              {t('search.tags')}
            </p>
            <ul className="kd-filter-chips">
              {tags.map(({ tag, count }) => {
                const pressed = chosenTags.has(tag.toLowerCase())
                return (
                  <li key={tag.toLowerCase()}>
                    <button type="button" className="kd-filter-tag" aria-pressed={pressed} onClick={() => toggleTag(tag)}>
                      {pressed && <span aria-hidden="true">✓</span>}
                      <span>{tag}</span>
                      <span className="kd-tag-count">{count}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </div>
        )}

        <div className="kd-filter-pickers">
          <IngredientPicker
            label={t('search.has')}
            placeholder={t('search.has.placeholder')}
            values={state.has}
            onChange={(has) => onChange({ has })}
            recipes={recipes}
            lang={lang}
            extra={extra}
          />
          <IngredientPicker
            label={t('search.without')}
            placeholder={t('search.without.placeholder')}
            values={state.without}
            onChange={(without) => onChange({ without })}
            recipes={recipes}
            lang={lang}
            extra={extra}
          />
        </div>

        <div className="kd-filter-checks">
          {check(state.fav, t('search.fav'), 'fav')}
          {check(state.photo, t('search.photo'), 'photo')}
          {check(state.imported, t('search.imported'), 'imported')}
        </div>

        <div className="kd-filter-selects">
          {rating(state.minDifficulty, t('search.difficulty.min'), 'minDifficulty')}
          {rating(state.maxDifficulty, t('search.difficulty.max'), 'maxDifficulty')}
          {rating(state.minTaste, t('search.taste.min'), 'minTaste')}
          <label className="kd-filter-select">
            <span className="kd-label">{t('search.sort')}</span>
            <select className="kd-input" value={state.sort} onChange={(event) => onChange({ sort: event.target.value as SortKey })}>
              {sorts.map((s) => (
                <option key={s.key} value={s.key}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>
    </div>
  )
}
