import { WhatsNew } from './WhatsNew'
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { t, useLang } from '../i18n'
import { categoryName, suggestCategories, useLibrary, type Recipe } from '../data/library'
import { navigate, replaceRoute, routeToHash } from '../router/hash'
import { decodeListState, emptyListState, encodeListState, NO_CATEGORY, type ListState } from '../domain/list-state'
import { applyFilters } from '../domain/search'
import { FavoriteButton } from '../ui/FavoriteButton'
import { RatingBadge } from '../ui/Rating'
import { RecipeView } from './RecipeView'
import { ListFilters, activeFilterCount, hasActiveFilters } from './list/ListFilters'
import { keyCache, searchRecipes, useCustomProducts } from './list/search-context'
import { rememberListHref } from './list/last-list'
import './list.css'

const SEARCH_ICON =
  '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true" focusable="false"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>'

/**
 * The contents of the diary (architecture §9): search, the category in the search box, filters,
 * sorting. The whole state lives in the address (`#/?q=…`), so "back" returns to the same list;
 * typing replaces the current history entry, a filter change adds one.
 */
export function ListScreen({ query = '' }: { query?: string }) {
  const lang = useLang()
  const { recipes: library, categories } = useLibrary()
  const extra = useCustomProducts()
  const state = useMemo(() => decodeListState(query), [query])
  const [open, setOpen] = useState(false)
  const boxRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([])
  const listId = useId()
  const categoryListId = `${listId}-categories`

  // "Back" from a recipe or the fridge returns to this very list, search and filters included.
  useEffect(() => {
    rememberListHref(routeToHash({ name: 'list', query }))
  }, [query])

  const closeCategories = (refocus: boolean) => {
    setOpen(false)
    if (refocus) buttonRef.current?.focus()
  }

  // The category list closes on Escape (the focus goes back to its button) and on a click
  // outside the search box.
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeCategories(boxRef.current?.contains(document.activeElement) ?? false)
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

  const matches = useMemo(() => searchRecipes(library, state.q), [library, state.q])
  const recipes = useMemo(
    () => applyFilters(library, state, { matches, locale: lang, categories, extra, keys: keyCache }),
    [library, state, matches, lang, categories, extra],
  )

  /** A new state in the address: pushed (a history entry) or, while typing, replaced. */
  const update = (patch: Partial<ListState>, push = true) => {
    const route = { name: 'list' as const, query: encodeListState({ ...state, ...patch }) }
    if (push) navigate(route)
    else replaceRoute(route)
  }

  const category = state.category
  const suggestions = category ? [] : suggestCategories(state.q)
  // Recipes per category, counted in one pass; "none" counts recipes with no existing category.
  const counts = useMemo(() => {
    const known = new Set(categories.map((item) => item.id))
    const byId = new Map<string, number>()
    let none = 0
    for (const recipe of library) {
      let any = false
      for (const id of new Set(recipe.categoryIds)) {
        if (!known.has(id)) continue
        any = true
        byId.set(id, (byId.get(id) ?? 0) + 1)
      }
      if (!any) none += 1
    }
    return { all: library.length, none, byId }
  }, [library, categories])
  const count = (id: string | null) =>
    id === null ? counts.all : id === NO_CATEGORY ? counts.none : (counts.byId.get(id) ?? 0)

  const choose = (id: string | null, clearQuery = false) => {
    closeCategories(!clearQuery)
    update(clearQuery ? { category: id, q: '' } : { category: id })
  }

  const categoryLabel = (id: string | null) =>
    id === null ? t('list.category.all') : id === NO_CATEGORY ? t('search.category.none') : categoryName(id) || id

  const options: { id: string | null; label: string }[] = [
    { id: null, label: t('list.category.all') },
    ...categories.map((item) => ({ id: item.id as string | null, label: item.name })),
    { id: NO_CATEGORY, label: t('search.category.none') },
  ]

  // On open the focus goes to the chosen option (a listbox is entered at its selection).
  const selectedIndex = Math.max(0, options.findIndex((option) => option.id === category))
  useEffect(() => {
    if (open) optionRefs.current[selectedIndex]?.focus()
    // Only when the list opens, not on every change of the selection.
  }, [open])

  const onListKey = (event: ReactKeyboardEvent<HTMLUListElement>) => {
    const items = optionRefs.current.slice(0, options.length)
    const at = items.findIndex((item) => item === document.activeElement)
    let next = -1
    if (event.key === 'ArrowDown') next = at < 0 ? 0 : Math.min(at + 1, items.length - 1)
    else if (event.key === 'ArrowUp') next = at < 0 ? items.length - 1 : Math.max(at - 1, 0)
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = items.length - 1
    else return
    event.preventDefault()
    items[next]?.focus()
  }

  if (library.length === 0) {
    return (
      <section className="kd-empty" aria-label={t('nav.recipes')}>
        <h1 className="kd-visually-hidden">{t('nav.recipes')}</h1>
        <p className="kd-label">{t('list.contents', { n: 0 })}</p>
        <p className="kd-empty-text">{t('screen.list.empty')}</p>
        <a className="kd-empty-action" href={routeToHash({ name: 'new' })}>
          + {t('nav.new')}
        </a>
        <a className="kd-empty-import" href={routeToHash({ name: 'import' })}>
          {t('import.entry')}
        </a>
        <WhatsNew open />
      </section>
    )
  }

  const filtered = hasActiveFilters(state)
  const narrowed = filtered || state.q.trim() !== ''

  return (
    <div className="kd-spread">
      <section className="kd-page" aria-label={t('nav.recipes')}>
        <h1 className="kd-visually-hidden">{t('nav.recipes')}</h1>
        <WhatsNew />
        <div className="kd-searchbox" ref={boxRef}>
          <div className="kd-search" role="search">
            <span className="kd-search-icon" dangerouslySetInnerHTML={{ __html: SEARCH_ICON }} />
            <input
              className="kd-search-input"
              type="search"
              maxLength={100}
              value={state.q}
              onChange={(event) => update({ q: event.target.value }, false)}
              placeholder={t('list.search.placeholder')}
              aria-label={t('list.search.label')}
            />
            <button
              ref={buttonRef}
              type="button"
              className="kd-cat-button"
              aria-haspopup="listbox"
              aria-expanded={open}
              aria-controls={categoryListId}
              data-active={category ? 'true' : undefined}
              onClick={() => setOpen(!open)}
            >
              <span className="kd-cat-prefix">{t('list.category')}: </span>
              {categoryLabel(category)}
              <span aria-hidden="true"> ▾</span>
            </button>
          </div>
          {open && (
            <ul
              className="kd-cat-list"
              id={categoryListId}
              role="listbox"
              aria-label={t('list.category.choose')}
              onKeyDown={onListKey}
            >
              {options.map((option, index) => (
                <li key={option.id ?? 'all'} role="presentation">
                  <button
                    type="button"
                    role="option"
                    className="kd-cat-option"
                    ref={(el) => {
                      optionRefs.current[index] = el
                    }}
                    // One tab stop: arrows move inside the list.
                    tabIndex={index === selectedIndex ? 0 : -1}
                    aria-selected={option.id === category}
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
            {suggestions.map((item) => (
              <button key={item.id} type="button" className="kd-suggest-chip" onClick={() => choose(item.id, true)}>
                {t('list.category')}: {item.name}
              </button>
            ))}
          </p>
        )}

        <ListFilters
          state={state}
          activeCount={activeFilterCount(state)}
          onChange={(patch) => update(patch)}
          recipes={library}
          lang={lang}
          extra={extra}
          fridgeHref={routeToHash({ name: 'fridge' })}
        />

        <p className="kd-label kd-toc-label" aria-live="polite">
          {t('list.contents', { n: recipes.length })}
          {category && (
            <button type="button" className="kd-clear" onClick={() => choose(null)}>
              {categoryLabel(category)} ✕<span className="kd-visually-hidden"> {t('list.category.clear')}</span>
            </button>
          )}
        </p>

        {recipes.length > 0 ? (
          <ul className="kd-toc kd-ruled">
            {recipes.map((recipe) => (
              <TocRow key={recipe.id} recipe={recipe} nameId={`${listId}-${recipe.id}`} />
            ))}
          </ul>
        ) : (
          <div className="kd-none">
            <p>{t('list.none')}</p>
            {narrowed && (
              <button type="button" className="kd-reset" onClick={() => navigate({ name: 'list', query: encodeListState(emptyListState()) })}>
                {t('search.showAll')}
              </button>
            )}
          </div>
        )}
      </section>

      {recipes.length > 0 && (
        <section className="kd-page kd-page-preview" aria-label={recipes[0].title}>
          <RecipeView recipe={recipes[0]} headingLevel={2} />
        </section>
      )}
    </div>
  )
}

function TocRow({ recipe, nameId }: { recipe: Recipe; nameId: string }) {
  return (
    <li className="kd-toc-item">
      {/* A button may not sit inside the link, so the heart is its neighbour */}
      <FavoriteButton id={recipe.id} favorite={recipe.favorite} size={22} className="kd-toc-heart" describedBy={nameId} />
      <a className="kd-toc-row" href={routeToHash({ name: 'recipe', id: recipe.id })}>
        {recipe.coverThumb && (
          // The title is right next to it, so the picture is decoration for assistive technology.
          <img className="kd-toc-thumb" src={recipe.coverThumb} alt="" width={36} height={36} loading="lazy" decoding="async" />
        )}
        <span className="kd-toc-name" id={nameId}>
          {recipe.title}
        </span>
        <span className="kd-toc-dots" aria-hidden="true" />
        {/* No cooking time here: the contents show what the cook thought of the dish */}
        {(recipe.difficulty !== null || recipe.taste !== null) && (
          <span className="kd-toc-ratings">
            <RatingBadge kind="difficulty" value={recipe.difficulty} />
            <RatingBadge kind="taste" value={recipe.taste} />
          </span>
        )}
      </a>
    </li>
  )
}
