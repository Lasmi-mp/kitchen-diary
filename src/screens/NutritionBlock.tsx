import { useMemo, useRef, useState, type ReactNode } from 'react'
import { t, useLang } from '../i18n'
import type { StringKey } from '../i18n/strings'
import type { Recipe } from '../data/library'
import { NEGLIGIBLE_KCAL, isCustomProduct, productById, recipeNutrition, type Nutrients, type NutritionItem } from '../data/nutrition'
import { useCustomProducts } from './custom-products'
import { CustomProductForm } from './CustomProductForm'
import './nutrition.css'

/** Whether an uncounted ingredient is worth naming (the same rule calc.ts uses for "partial"). */
function worthNaming(item: NutritionItem, extra: Parameters<typeof productById>[1]): boolean {
  if (item.reason === 'unknown-product') return true
  const product = item.productId ? productById(item.productId, extra) : null
  if (!product) return true
  const seasoning = !isCustomProduct(product) && product.seasoning === true
  if (item.reason === 'no-amount') return product.kcal >= NEGLIGIBLE_KCAL && !seasoning
  return !seasoning
}

/**
 * Calories of the dish and of one serving (architecture §17.1), under the ingredients. Follows the
 * recalculation of IngredientList: `factor` scales the whole dish; one serving stays one serving.
 * Nothing is shown when nothing could be counted.
 */
export function NutritionBlock({
  recipe,
  factor,
  heading,
}: {
  recipe: Recipe
  factor: number
  heading: (label: string) => ReactNode
}) {
  const lang = useLang()
  const locale = lang === 'uk' ? 'uk-UA' : 'en-GB'
  const custom = useCustomProducts()
  // The ingredient (by its place in the list) whose "add my product" form is open.
  const [adding, setAdding] = useState<number | null>(null)
  const head = useRef<HTMLDivElement>(null)
  const result = useMemo(() => recipeNutrition(recipe.ingredients, recipe.servings, custom), [recipe.ingredients, recipe.servings, custom])
  const uncounted = result.items.filter((item) => item.reason && worthNaming(item, custom))

  // Nothing counted and nothing worth naming (no ingredients, or only salt to taste): no block.
  if (result.counted === 0 && uncounted.length === 0) return null

  const closeForm = () => {
    setAdding(null)
    head.current?.focus()
  }

  const whole = (value: number) => new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(Math.round(value))
  const grams = (value: number) =>
    new Intl.NumberFormat(locale, { maximumFractionDigits: value < 10 ? 1 : 0 }).format(value)
  const scale = (n: Nutrients, by: number): Nutrients => ({
    kcal: n.kcal * by,
    protein: n.protein * by,
    fat: n.fat * by,
    carbs: n.carbs * by,
  })
  const line = (label: string, n: Nutrients) => (
    <div className="kd-nutrition-line">
      <dt className="kd-nutrition-what">{label}</dt>
      <dd className="kd-nutrition-value">
        <span className="kd-nutrition-kcal">{t('nutrition.kcal', { n: whole(n.kcal) })}</span>
        <span className="kd-nutrition-macros">
          {t('nutrition.macros', { p: grams(n.protein), f: grams(n.fat), c: grams(n.carbs) })}
        </span>
      </dd>
    </div>
  )

  const reason = (item: NutritionItem) => {
    const ingredient = recipe.ingredients[item.index]
    return t(`nutrition.reason.${item.reason}` as StringKey, { unit: t(`unit.${ingredient.unit}` as StringKey) })
  }

  return (
    <section className="kd-nutrition" aria-label={t('nutrition.title')}>
      <div ref={head} className="kd-nutrition-head" tabIndex={-1}>
        {heading(t('nutrition.title'))}
      </div>
      {result.counted > 0 && (
        <dl className="kd-nutrition-list">
          {line(t('nutrition.total'), scale(result.total, factor))}
          {result.perServing && line(t('nutrition.perServing'), result.perServing)}
        </dl>
      )}
      {uncounted.length > 0 && (
        <div className="kd-nutrition-partial">
          {result.counted > 0 && <p className="kd-nutrition-mark">{t('nutrition.partial')}</p>}
          {uncounted.length > 0 && (
            <>
              <p className="kd-nutrition-small">{t('nutrition.notCounted')}</p>
              <ul className="kd-nutrition-missing">
                {uncounted.map((item) => {
                  const name = recipe.ingredients[item.index].name
                  return (
                    <li key={item.index}>
                      <span>
                        {name} — {reason(item)}
                      </span>
                      {item.reason === 'unknown-product' && adding !== item.index && (
                        <button
                          type="button"
                          className="kd-nutrition-add"
                          aria-label={t('nutrition.addProductFor', { name })}
                          onClick={() => setAdding(item.index)}
                        >
                          {t('nutrition.addProduct')}
                        </button>
                      )}
                      {adding === item.index && <CustomProductForm name={name} onDone={closeForm} onCancel={closeForm} />}
                    </li>
                  )
                })}
              </ul>
            </>
          )}
        </div>
      )}
      <p className="kd-nutrition-small">{t('nutrition.note')}</p>
    </section>
  )
}
