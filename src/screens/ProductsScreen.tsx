import { useId, useState, type KeyboardEvent } from 'react'
import { t } from '../i18n'
import type { StringKey } from '../i18n/strings'
import { CalorieCalc } from './CalorieCalc'
import { MyProducts } from './MyProducts'
import { ProductTable } from './ProductTable'
import './categories.css'
import './product-table.css'

const PAGES = ['table', 'calc', 'mine'] as const
type Page = (typeof PAGES)[number]
const STORE = 'kd.productsPage'

function startPage(): Page {
  try {
    const saved = sessionStorage.getItem(STORE)
    return PAGES.includes(saved as Page) ? (saved as Page) : 'table'
  } catch {
    return 'table'
  }
}

/**
 * Everything about products in one place, apart from recipes (architecture §17.1): the whole table
 * with calories, a calculator for a set of products, and the user's own products.
 */
export function ProductsScreen() {
  const id = useId()
  const [page, setPage] = useState<Page>(startPage)

  const open = (next: Page) => {
    setPage(next)
    try {
      sessionStorage.setItem(STORE, next)
    } catch {
      // Not remembered: the table opens next time.
    }
  }

  const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
    event.preventDefault()
    const step = event.key === 'ArrowRight' ? 1 : PAGES.length - 1
    const next = PAGES[(PAGES.indexOf(page) + step) % PAGES.length]
    open(next)
    document.getElementById(`${id}-tab-${next}`)?.focus()
  }

  return (
    <div className="kd-products">
      <h1>{t('screen.products.title')}</h1>
      <div className="kd-products-tabs" role="tablist" aria-label={t('screen.products.title')} onKeyDown={keyDown}>
        {PAGES.map((name) => (
          <button
            key={name}
            id={`${id}-tab-${name}`}
            type="button"
            role="tab"
            className="kd-products-tab"
            aria-selected={page === name}
            aria-controls={`${id}-panel`}
            tabIndex={page === name ? 0 : -1}
            onClick={() => open(name)}
          >
            {t(`products.page.${name}` as StringKey)}
          </button>
        ))}
      </div>
      <div id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-tab-${page}`}>
        {page === 'table' && (
          <section className="kd-cat-products" aria-labelledby={`${id}-table`}>
            <h2 className="kd-cat-subtitle" id={`${id}-table`}>
              {t('products.table.title')}
            </h2>
            <p className="kd-products-hint">{t('products.table.intro')}</p>
            <ProductTable />
          </section>
        )}
        {page === 'calc' && <CalorieCalc />}
        {page === 'mine' && <MyProducts />}
      </div>
    </div>
  )
}
