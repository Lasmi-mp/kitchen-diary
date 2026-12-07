import { useState } from 'react'
import { t } from '../i18n'
import { useCustomProducts, removeCustomProduct } from './custom-products'
import { CustomProductForm } from './CustomProductForm'
import './categories.css'

/** The user's own products (architecture §17.1): see, change, remove, add. */
export function MyProducts() {
  const products = useCustomProducts()
  const [editing, setEditing] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const remove = (id: string, name: string) => {
    if (window.confirm(t('products.remove.confirm', { name }))) void removeCustomProduct(id)
  }
  return (
    <section className="kd-cat-products" aria-labelledby="kd-products-title">
      <h2 className="kd-cat-subtitle" id="kd-products-title">
        {t('products.title')}
      </h2>
      <p className="kd-cat-hint">{t('products.intro')}</p>
      {products.length === 0 ? (
        <p className="kd-cat-hint">{t('products.empty')}</p>
      ) : (
        <ul className="kd-cat-list">
          {products.map((product) => (
            <li key={product.id} className="kd-cat-item">
              {editing === product.id ? (
                <CustomProductForm product={product} onDone={() => setEditing(null)} onCancel={() => setEditing(null)} />
              ) : (
                <>
                  <p className="kd-cat-name kd-cat-static">
                    <span>{product.name}</span>
                    <span className="kd-cat-count">{t('products.line', { n: Math.round(product.kcal) })}</span>
                  </p>
                  <div className="kd-cat-actions">
                    <button
                      type="button"
                      className="kd-cat-action"
                      aria-label={t('products.editOf', { name: product.name })}
                      onClick={() => setEditing(product.id)}
                    >
                      {t('products.edit')}
                    </button>
                    <button
                      type="button"
                      className="kd-cat-action kd-cat-danger"
                      aria-label={t('products.removeOf', { name: product.name })}
                      onClick={() => remove(product.id, product.name)}
                    >
                      {t('products.remove')}
                    </button>
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {adding ? (
        <CustomProductForm onDone={() => setAdding(false)} onCancel={() => setAdding(false)} />
      ) : (
        <button type="button" className="kd-cat-submit" onClick={() => setAdding(true)}>
          + {t('products.add')}
        </button>
      )}
    </section>
  )
}
