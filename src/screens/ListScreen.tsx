import { useEffect, useRef, useState } from 'react'
import { t, useLang } from '../i18n'
import {
  allCategories,
  allRecipes,
  categoryName,
  filterRecipes,
  loc,
  suggestCategories,
} from '../data/library'
import { routeToHash } from '../router/hash'
import { RecipeView, formatTime } from './RecipeView'
import './list.css'

const SEARCH_ICON =
  '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true" focusable="false"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>'

export function ListScreen() {
  const lang = useLang()
  const [query, setQuery] = useState('')
  const [categoryId, setCategoryId] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const boxRef = useRef<HTMLDivElement>(null)

  // The category list closes on Escape and on a click outside the search box.
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    const onDown = (event: MouseEvent) => {
      if (!boxRef.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('mousedown', onDown)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('mousedown', onDown)
    }
  }, [open])

  const library = allRecipes()
  const recipes = filterRecipes(query, categoryId, lang)
  const suggestions = categoryId ? [] : suggestCategories(query, lang)
  const count = (id: string | null) =>
    id ? library.filter((recipe) => recipe.categoryId === id).length : library.length

  const choose = (id: string | null, clearQuery = false) => {
    setCategoryId(id)
    setOpen(false)
    if (clearQuery) setQuery('')
  }

  const options: { id: string | null; label: string }[] = [
    { id: null, label: t('list.category.all') },
    ...allCategories().map((category) => ({ id: category.id as string | null, label: loc(category.name, lang) })),
  ]

  if (library.length === 0) {
    return (
      <section className="kd-empty" aria-label={t('nav.recipes')}>
        <p className="kd-label">{t('list.contents', { n: 0 })}</p>
        <p className="kd-empty-text">{t('screen.list.empty')}</p>
        <a className="kd-empty-action" href={routeToHash({ name: 'new' })}>
          + {t('nav.new')}
        </a>
      </section>
    )
  }

  return (
    <div className="kd-spread">
      <section className="kd-page" aria-label={t('nav.recipes')}>
        <div className="kd-searchbox" ref={boxRef}>
          <div className="kd-search" role="search">
            <span className="kd-search-icon" dangerouslySetInnerHTML={{ __html: SEARCH_ICON }} />
            <input
              className="kd-search-input"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('list.search.placeholder')}
              aria-label={t('list.search.label')}
            />
            <button
              type="button"
              className="kd-cat-button"
              aria-haspopup="listbox"
              aria-expanded={open}
              data-active={categoryId ? 'true' : undefined}
              onClick={() => setOpen(!open)}
            >
              <span className="kd-cat-prefix">{t('list.category')}: </span>
              {categoryId ? categoryName(categoryId, lang) : t('list.category.all')}
              <span aria-hidden="true"> ▾</span>
            </button>
          </div>
          {open && (
            <ul className="kd-cat-list" role="listbox" aria-label={t('list.category.choose')}>
              {options.map((option) => (
                <li key={option.id ?? 'all'} role="presentation">
                  <button
                    type="button"
                    role="option"
                    className="kd-cat-option"
                    aria-selected={option.id === categoryId}
                    onClick={() => choose(option.id)}
                  >
                    <span>{option.label}</span>
                    <span className="kd-cat-count">{count(option.id)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {suggestions.length > 0 && (
          <p className="kd-suggest">
            {suggestions.map((category) => (
              <button
                key={category.id}
                type="button"
                className="kd-suggest-chip"
                onClick={() => choose(category.id, true)}
              >
                {t('list.category')}: {loc(category.name, lang)}
              </button>
            ))}
          </p>
        )}

        <p className="kd-label kd-toc-label">
          {t('list.contents', { n: recipes.length })}
          {categoryId && (
            <button type="button" className="kd-clear" onClick={() => choose(null)}>
              {categoryName(categoryId, lang)} ✕
              <span className="kd-visually-hidden"> {t('list.category.clear')}</span>
            </button>
          )}
        </p>

        {recipes.length > 0 ? (
          <ul className="kd-toc kd-ruled">
            {recipes.map((recipe) => (
              <li key={recipe.id}>
                <a className="kd-toc-row" href={routeToHash({ name: 'recipe', id: recipe.id })}>
                  <span className="kd-toc-name">{loc(recipe.title, lang)}</span>
                  <span className="kd-toc-dots" aria-hidden="true" />
                  <span className="kd-toc-time">{formatTime(recipe.minutes)}</span>
                </a>
              </li>
            ))}
          </ul>
        ) : (
          <p className="kd-none">{t('list.none')}</p>
        )}
      </section>

      {recipes.length > 0 && (
        <section className="kd-page kd-page-preview" aria-label={loc(recipes[0].title, lang)}>
          <RecipeView recipe={recipes[0]} headingLevel={2} />
        </section>
      )}
    </div>
  )
}
