import { useId, useMemo, useState } from 'react'
import { CustomProductForm } from './CustomProductForm'
import { t, useLang } from '../i18n'
import type { StringKey } from '../i18n/strings'
import {
  PRODUCTS, PRODUCT_GROUPS, displayName, groupOf, isCustomProduct, suggestProducts,
  type AnyProduct, type ProductGroup,
} from '../data/nutrition'
import { removeCustomProduct, useCustomProducts } from './custom-products'
import './product-table.css'

const ALL = 'all'
const MINE = 'mine'
type Shelf = ProductGroup | typeof ALL | typeof MINE

/** How many products a search shows: more than fits a screen means "type one more letter". */
const SEARCH_LIMIT = 60

/**
 * The whole product table (architecture §17.1, §17.6): shelves, a search and, for every product,
 * calories with protein, fat and carbs per 100 g. With `onPick` the rows are buttons — this is how
 * an ingredient is chosen from the list in the editor; without it the table is only for reading.
 */
export function ProductTable({
  onPick,
  onCreate,
  manage = false,
  autoFocus = false,
  initialQuery = '',
}: {
  onPick?: (name: string) => void
  /** "There is no such product, let me add my own": gets what was typed in the search. */
  onCreate?: (typed: string) => void
  /** The table looks after the user's own products itself: add next to the search, change and remove in the row. */
  manage?: boolean
  autoFocus?: boolean
  initialQuery?: string
}) {
  const lang = useLang()
  const locale = lang === 'uk' ? 'uk-UA' : 'en-GB'
  const custom = useCustomProducts()
  const searchId = useId()
  const [query, setQuery] = useState(initialQuery)
  const [shelf, setShelf] = useState<Shelf>(ALL)
  const shelfId = useId()
  /** null: no form; '' and longer: a new product with this name; an id: that product is being changed. */
  const [creating, setCreating] = useState<string | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const canCreate = manage || Boolean(onCreate)
  const create = () => {
    if (onCreate) onCreate(query.trim())
    else setCreating(query.trim())
  }
  const remove = (product: AnyProduct) => {
    const name = displayName(product, lang)
    if (window.confirm(t('products.remove.confirm', { name }))) void removeCustomProduct(product.id)
  }

  // «Усі» comes first and is open at the start: the whole table, not one shelf of it.
  const shelves: Shelf[] = custom.length > 0 ? [ALL, MINE, ...PRODUCT_GROUPS] : [ALL, ...PRODUCT_GROUPS]
  // The user's last own product was removed while its shelf was open: fall back to the whole table.
  const current = shelves.includes(shelf) ? shelf : ALL
  const searching = query.trim() !== ''
  const shown: AnyProduct[] = useMemo(() => {
    if (searching) return suggestProducts(query, lang, SEARCH_LIMIT, custom)
    const collator = new Intl.Collator(locale)
    const byName = (a: AnyProduct, b: AnyProduct) => collator.compare(displayName(a, lang), displayName(b, lang))
    if (current === ALL) return [...custom, ...PRODUCTS].sort(byName)
    if (current === MINE) return [...custom].sort(byName)
    return PRODUCTS.filter((product) => groupOf(product.id) === current).sort(byName)
  }, [searching, query, lang, locale, custom, current])

  const number = (value: number, digits: number) =>
    new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(value)
  const macros = (product: AnyProduct) =>
    isCustomProduct(product) && product.protein === undefined && product.fat === undefined && product.carbs === undefined
      ? null
      : t('products.macros', {
          p: number(product.protein ?? 0, 1),
          f: number(product.fat ?? 0, 1),
          c: number(product.carbs ?? 0, 1),
        })

  const row = (product: AnyProduct) => {
    const name = displayName(product, lang)
    const body = (
      <>
        <span className="kd-ptable-name">{name}</span>
        <span className="kd-ptable-numbers">
          <span className="kd-ptable-kcal">{t('nutrition.kcal', { n: number(Math.round(product.kcal), 0) })}</span>
          {macros(product) && <span className="kd-ptable-macros">{macros(product)}</span>}
        </span>
      </>
    )
    const own = manage && isCustomProduct(product)
    if (own && editing === product.id) {
      return (
        <li key={product.id} className="kd-ptable-item kd-ptable-editing">
          <CustomProductForm product={product} onDone={() => setEditing(null)} onCancel={() => setEditing(null)} />
        </li>
      )
    }
    return (
      <li key={product.id} className={own ? 'kd-ptable-item kd-ptable-own' : 'kd-ptable-item'}>
        {onPick ? (
          <button type="button" className="kd-ptable-row kd-ptable-pick" onClick={() => onPick(name)}>
            {body}
          </button>
        ) : (
          <div className="kd-ptable-row">{body}</div>
        )}
        {own && (
          <div className="kd-ptable-own-actions">
            <span className="kd-ptable-badge">{t('products.mine')}</span>
            <button type="button" className="kd-ptable-own-button" aria-label={t('products.editOf', { name })} onClick={() => setEditing(product.id)}>
              {t('products.edit')}
            </button>
            <button type="button" className="kd-ptable-own-button kd-ptable-own-danger" aria-label={t('products.removeOf', { name })} onClick={() => remove(product)}>
              {t('products.remove')}
            </button>
          </div>
        )}
      </li>
    )
  }

  return (
    <div className="kd-ptable">
      <div className="kd-ptable-tools">
        <div className="kd-ptable-tool kd-ptable-tool-search">
          <label className="kd-ptable-label" htmlFor={searchId}>
            {t('products.search')}
          </label>
          <input
            id={searchId}
            className="kd-ptable-search"
            type="search"
            autoComplete="off"
            autoFocus={autoFocus}
            maxLength={80}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        <div className="kd-ptable-tool">
          <label className="kd-ptable-label" htmlFor={shelfId}>
            {t('products.shelves')}
          </label>
          <select
            id={shelfId}
            className="kd-ptable-search kd-ptable-select"
            value={current}
            // A search looks through everything: the kind of product narrows only the plain table.
            disabled={searching}
            onChange={(event) => setShelf(event.target.value as Shelf)}
          >
            {shelves.map((id) => (
              <option key={id} value={id}>
                {t(`products.group.${id}` as StringKey)}
              </option>
            ))}
          </select>
        </div>
        {canCreate && creating === null && (
          <button type="button" className="kd-ptable-create-button" onClick={create}>
            + {t('products.create')}
          </button>
        )}
      </div>
      {creating !== null && (
        <CustomProductForm name={creating} onDone={() => setCreating(null)} onCancel={() => setCreating(null)} />
      )}
      <p className="kd-ptable-note" aria-live="polite">
        {shown.length === 0
          ? t(canCreate ? 'products.none.pick' : 'products.none')
          : t('products.per100', { n: shown.length })}
      </p>
      {shown.length > 0 && <ul className="kd-ptable-list">{shown.map(row)}</ul>}
    </div>
  )
}
