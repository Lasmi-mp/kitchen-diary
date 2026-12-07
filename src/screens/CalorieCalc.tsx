import { useEffect, useMemo, useRef, useState } from 'react'
import { t, useLang } from '../i18n'
import type { StringKey } from '../i18n/strings'
import { AMOUNTLESS_UNITS, UNITS, type Ingredient, type Unit } from '../data/model'
import { recipeNutrition, type Nutrients } from '../data/nutrition'
import { useCustomProducts } from './custom-products'
import { CustomProductForm } from './CustomProductForm'
import { parseAmount } from './IngredientList'
import { ProductPicker } from './ProductPicker'

const STORE = 'kd.calc'
const MAX_ROWS = 60
/** Units a calculator row can have: "to taste" weighs nothing, so it is of no use here. */
const CALC_UNITS = UNITS.filter((unit) => !AMOUNTLESS_UNITS.includes(unit))

interface Row {
  key: number
  name: string
  amount: string
  unit: Unit
}

interface Saved {
  rows: Row[]
  weight: string
  servings: string
}

const EMPTY: Saved = { rows: [], weight: '', servings: '' }

/** What was left in the calculator last time; anything unreadable is simply an empty calculator. */
export function readCalc(storage: Pick<Storage, 'getItem'> = localStorage): Saved {
  try {
    const raw: unknown = JSON.parse(storage.getItem(STORE) ?? 'null')
    if (typeof raw !== 'object' || raw === null) return EMPTY
    const data = raw as Record<string, unknown>
    const rows: Row[] = []
    for (const item of Array.isArray(data.rows) ? data.rows.slice(0, MAX_ROWS) : []) {
      if (typeof item !== 'object' || item === null) continue
      const row = item as Record<string, unknown>
      if (typeof row.name !== 'string' || !row.name.trim()) continue
      rows.push({
        key: rows.length + 1,
        name: row.name.slice(0, 80),
        amount: typeof row.amount === 'string' ? row.amount.slice(0, 7) : '',
        unit: CALC_UNITS.includes(row.unit as Unit) ? (row.unit as Unit) : 'g',
      })
    }
    return {
      rows,
      weight: typeof data.weight === 'string' ? data.weight.slice(0, 7) : '',
      servings: typeof data.servings === 'string' ? data.servings.slice(0, 3) : '',
    }
  } catch {
    return EMPTY
  }
}

/**
 * "How many calories are in this?" without a recipe: products from the list with their amounts,
 * the total, and — when the weight of the finished dish or the number of servings is known —
 * calories per 100 g and per serving. The list stays on this device until it is cleared.
 */
export function CalorieCalc() {
  const lang = useLang()
  const locale = lang === 'uk' ? 'uk-UA' : 'en-GB'
  const custom = useCustomProducts()
  const [start] = useState(readCalc)
  const [rows, setRows] = useState<Row[]>(start.rows)
  const [weight, setWeight] = useState(start.weight)
  const [servings, setServings] = useState(start.servings)
  const [picking, setPicking] = useState(false)
  const [creating, setCreating] = useState<string | null>(null)
  const nextKey = useRef(start.rows.length + 1)
  const addButton = useRef<HTMLButtonElement>(null)
  const amounts = useRef(new Map<number, HTMLInputElement>())
  const focusKey = useRef<number | null>(null)

  useEffect(() => {
    try {
      localStorage.setItem(STORE, JSON.stringify({ rows, weight, servings }))
    } catch {
      // A full or closed storage only means the list is not remembered.
    }
  }, [rows, weight, servings])

  // A product was just added: the next thing to type is its amount.
  useEffect(() => {
    if (focusKey.current === null) return
    amounts.current.get(focusKey.current)?.focus()
    focusKey.current = null
  })

  const ingredients: Ingredient[] = useMemo(
    () => rows.map((row) => ({ name: row.name, amount: parseAmount(row.amount), unit: row.unit })),
    [rows],
  )
  const result = useMemo(() => recipeNutrition(ingredients, null, custom), [ingredients, custom])
  const totalGrams = result.items.reduce((sum, item) => sum + (item.grams ?? 0), 0)

  const add = (name: string) => {
    const key = nextKey.current++
    focusKey.current = key
    setRows((list) => (list.length >= MAX_ROWS ? list : [...list, { key, name, amount: '', unit: 'g' }]))
    setPicking(false)
    setCreating(null)
  }
  const patch = (key: number, change: Partial<Row>) =>
    setRows((list) => list.map((row) => (row.key === key ? { ...row, ...change } : row)))
  const closePicker = () => {
    setPicking(false)
    addButton.current?.focus()
  }
  const clear = () => {
    setRows([])
    setWeight('')
    setServings('')
    addButton.current?.focus()
  }

  const whole = (value: number) => new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(Math.round(value))
  const one = (value: number) => new Intl.NumberFormat(locale, { maximumFractionDigits: value < 10 ? 1 : 0 }).format(value)
  const scaled = (by: number): Nutrients => ({
    kcal: result.total.kcal * by,
    protein: result.total.protein * by,
    fat: result.total.fat * by,
    carbs: result.total.carbs * by,
  })
  const line = (label: string, n: Nutrients) => (
    <div className="kd-calc-line">
      <dt>{label}</dt>
      <dd>
        <span className="kd-calc-total">{t('nutrition.kcal', { n: whole(n.kcal) })}</span>
        <span className="kd-calc-macros">
          {t('nutrition.macros', { p: one(n.protein), f: one(n.fat), c: one(n.carbs) })}
        </span>
      </dd>
    </div>
  )
  const finished = parseAmount(weight)
  const portions = parseAmount(servings)

  return (
    <section className="kd-calc" aria-labelledby="kd-calc-title">
      <h2 className="kd-cat-subtitle" id="kd-calc-title">
        {t('calc.title')}
      </h2>
      <p className="kd-products-hint">{t('calc.intro')}</p>

      {rows.length > 0 && (
        <ul className="kd-calc-rows">
          {rows.map((row, index) => {
            const item = result.items.find((found) => found.index === index)
            return (
              <li key={row.key} className="kd-calc-row">
                <span className="kd-calc-name">
                  <span>{row.name}</span>
                  {item?.kcal != null ? (
                    <span className="kd-calc-kcal">
                      {item.approx ? '≈ ' : ''}
                      {t('nutrition.kcal', { n: whole(item.kcal) })}
                    </span>
                  ) : (
                    <span className="kd-calc-why">
                      {item?.reason === 'no-amount' || !item
                        ? t('calc.needAmount')
                        : t(`nutrition.reason.${item.reason}` as StringKey, { unit: t(`unit.${row.unit}` as StringKey) })}
                    </span>
                  )}
                </span>
                <input
                  ref={(node) => {
                    if (node) amounts.current.set(row.key, node)
                    else amounts.current.delete(row.key)
                  }}
                  className="kd-calc-input"
                  inputMode="decimal"
                  autoComplete="off"
                  maxLength={7}
                  placeholder={t('editor.ingredient.amount')}
                  aria-label={t('calc.amountOf', { name: row.name })}
                  value={row.amount}
                  onChange={(event) => patch(row.key, { amount: event.target.value })}
                />
                <select
                  className="kd-calc-input"
                  aria-label={t('calc.unitOf', { name: row.name })}
                  value={row.unit}
                  onChange={(event) => patch(row.key, { unit: event.target.value as Unit })}
                >
                  {CALC_UNITS.map((unit) => (
                    <option key={unit} value={unit}>
                      {t(`unit.${unit}` as StringKey)}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="kd-calc-remove"
                  aria-label={t('calc.removeOf', { name: row.name })}
                  onClick={() => {
                    setRows((list) => list.filter((other) => other.key !== row.key))
                    addButton.current?.focus()
                  }}
                >
                  ✕
                </button>
              </li>
            )
          })}
        </ul>
      )}

      {creating !== null ? (
        <CustomProductForm name={creating} onDone={(product) => add(product.name)} onCancel={() => setCreating(null)} />
      ) : (
        <div className="kd-calc-actions">
          <button
            ref={addButton}
            type="button"
            className="kd-calc-button kd-calc-button-primary"
            aria-haspopup="dialog"
            onClick={() => setPicking(true)}
          >
            + {t('calc.add')}
          </button>
          {rows.length > 0 && (
            <button type="button" className="kd-calc-button" onClick={clear}>
              {t('calc.clear')}
            </button>
          )}
        </div>
      )}

      {rows.length > 0 && (
        <>
          <div className="kd-calc-extra">
            <label className="kd-calc-field">
              <span className="kd-calc-label">{t('calc.weight')}</span>
              <input
                className="kd-calc-input"
                inputMode="decimal"
                autoComplete="off"
                maxLength={7}
                value={weight}
                onChange={(event) => setWeight(event.target.value)}
              />
            </label>
            <label className="kd-calc-field">
              <span className="kd-calc-label">{t('calc.servings')}</span>
              <input
                className="kd-calc-input"
                inputMode="decimal"
                autoComplete="off"
                maxLength={3}
                value={servings}
                onChange={(event) => setServings(event.target.value)}
              />
            </label>
          </div>
          <dl className="kd-calc-result" aria-live="polite">
            {line(t('calc.total'), result.total)}
            <div className="kd-calc-line">
              <dt>{t('calc.products')}</dt>
              <dd>{t('calc.grams', { n: whole(totalGrams) })}</dd>
            </div>
            {result.counted > 0 && finished !== null && line(t('calc.per100'), scaled(100 / finished))}
            {result.counted > 0 && finished === null && totalGrams > 0 && line(t('calc.per100raw'), scaled(100 / totalGrams))}
            {result.counted > 0 && portions !== null && line(t('calc.perServing'), scaled(1 / portions))}
          </dl>
          {result.counted < rows.length && <p className="kd-products-hint">{t('calc.partial')}</p>}
        </>
      )}

      {picking && (
        <ProductPicker
          onPick={add}
          onCreate={(typed) => {
            setPicking(false)
            setCreating(typed)
          }}
          onClose={closePicker}
        />
      )}
    </section>
  )
}
