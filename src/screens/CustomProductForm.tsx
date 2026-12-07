import { useId, useRef, useState, type SyntheticEvent } from 'react'
import { t, useLang } from '../i18n'
import { newId } from '../data/library'
import { PRODUCTS, capitalize, displayName, namesOf, normalizeName, type AnyProduct, type CustomProduct } from '../data/nutrition'
import { saveCustomProduct, useCustomProducts } from './custom-products'

/** The product that already goes by exactly this name (or one of its other names), if any. */
export function sameNameProduct(name: string, own: readonly CustomProduct[], exceptId?: string): AnyProduct | null {
  const wanted = normalizeName(name)
  if (!wanted) return null
  for (const product of own) {
    if (product.id !== exceptId && normalizeName(product.name) === wanted) return product
  }
  for (const product of PRODUCTS) {
    if (namesOf(product).some((other) => normalizeName(other) === wanted)) return product
  }
  return null
}
import './products.css'

type Field = 'name' | 'kcal' | 'protein' | 'fat' | 'carbs' | 'piece'

const text = (value: number | undefined) => (value === undefined ? '' : String(value))

/** "" → undefined, "1,5" → 1.5, anything else that is not a number ≥ 0 → NaN. */
function optional(value: string): number | undefined {
  const trimmed = value.trim()
  if (!trimmed) return undefined
  const number = Number(trimmed.replace(',', '.'))
  return Number.isFinite(number) && number >= 0 ? number : Number.NaN
}

/** Adds or edits one of the user's own products (architecture §17.1). Nutrition per 100 g. */
export function CustomProductForm({
  product,
  name: startName = '',
  onDone,
  onCancel,
}: {
  /** The product to edit; without it a new one is added. */
  product?: CustomProduct
  /** The name a new product starts with (the ingredient that was not counted). */
  name?: string
  onDone(product: CustomProduct): void
  onCancel(): void
}) {
  const id = useId()
  const lang = useLang()
  const own = useCustomProducts()
  const [values, setValues] = useState<Record<Field, string>>({
    name: product?.name ?? capitalize(startName),
    kcal: text(product?.kcal),
    protein: text(product?.protein),
    fat: text(product?.fat),
    carbs: text(product?.carbs),
    piece: text(product?.gPerPiece),
  })
  const [errors, setErrors] = useState<Partial<Record<Field | 'save', string>>>({})
  const [saving, setSaving] = useState(false)
  // One id per form: saving twice (a double Enter) writes the same product, never two.
  const [productId] = useState(() => product?.id ?? `custom-${newId()}`)
  const busy = useRef(false)
  const refs = useRef<Partial<Record<Field, HTMLInputElement | null>>>({})

  const submit = (event: SyntheticEvent) => {
    event.preventDefault()
    event.stopPropagation()
    if (busy.current) return
    const found: Partial<Record<Field, string>> = {}
    // «гречка» is saved as «Гречка»: every product starts with a capital letter.
    const name = capitalize(values.name.trim())
    if (!name) found.name = t('products.error.name')
    // One product, one name: «картопля» must not get a twin «картошка» by accident.
    const twin = name ? sameNameProduct(name, own, productId) : null
    if (twin) found.name = t('products.error.exists', { name: displayName(twin, lang) })
    const kcal = optional(values.kcal)
    if (kcal === undefined || Number.isNaN(kcal) || kcal > 900) found.kcal = t('products.error.kcal')
    const extra: Partial<Record<'protein' | 'fat' | 'carbs' | 'piece', number>> = {}
    for (const key of ['protein', 'fat', 'carbs', 'piece'] as const) {
      const value = optional(values[key])
      if (value === undefined) continue
      if (Number.isNaN(value) || (key !== 'piece' && value > 100) || (key === 'piece' && value === 0)) found[key] = t('products.error.number')
      else extra[key] = value
    }
    setErrors(found)
    const first = (Object.keys(found) as Field[])[0]
    if (first) {
      refs.current[first]?.focus()
      return
    }
    const next: CustomProduct = { id: productId, name, kcal: kcal as number }
    if (extra.protein !== undefined) next.protein = extra.protein
    if (extra.fat !== undefined) next.fat = extra.fat
    if (extra.carbs !== undefined) next.carbs = extra.carbs
    if (product?.gPerMl !== undefined) next.gPerMl = product.gPerMl
    if (extra.piece !== undefined) next.gPerPiece = extra.piece
    busy.current = true
    setSaving(true)
    void saveCustomProduct(next).then((ok) => {
      busy.current = false
      setSaving(false)
      if (ok) onDone(next)
      else setErrors({ save: t('products.error.save') })
    })
  }

  const field = (key: Field, label: string, numeric: boolean) => (
    <div className="kd-product-field" key={key}>
      <label className="kd-product-label" htmlFor={`${id}-${key}`}>
        {label}
      </label>
      <input
        ref={(element) => {
          refs.current[key] = element
        }}
        id={`${id}-${key}`}
        className="kd-input"
        value={values[key]}
        inputMode={numeric ? 'decimal' : undefined}
        autoComplete="off"
        maxLength={numeric ? 7 : 60}
        aria-invalid={errors[key] ? true : undefined}
        aria-describedby={errors[key] ? `${id}-${key}-error` : undefined}
        onChange={(event) => setValues((current) => ({ ...current, [key]: event.target.value }))}
      />
      {errors[key] && (
        <p className="kd-error" id={`${id}-${key}-error`}>
          {errors[key]}
        </p>
      )}
    </div>
  )

  // Not a <form>: it may sit inside the recipe editor's form, and forms cannot nest.
  return (
    <div
      className="kd-product-form"
      role="group"
      aria-label={product ? t('products.editOf', { name: product.name }) : t('products.add')}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && event.target instanceof HTMLInputElement) submit(event)
        if (event.key === 'Escape') {
          event.stopPropagation()
          onCancel()
        }
      }}
    >
      {field('name', t('products.name'), false)}
      {field('kcal', t('products.kcal'), true)}
      <div className="kd-product-macros">
        {field('protein', t('products.protein'), true)}
        {field('fat', t('products.fat'), true)}
        {field('carbs', t('products.carbs'), true)}
      </div>
      {field('piece', t('products.piece'), true)}
      {errors.save && (
        <p className="kd-error" role="alert">
          {errors.save}
        </p>
      )}
      <div className="kd-product-actions">
        <button type="button" className="kd-product-save" onClick={submit} disabled={saving} aria-busy={saving || undefined}>
          {t('products.save')}
        </button>
        <button type="button" className="kd-product-cancel" onClick={onCancel}>
          {t('products.cancel')}
        </button>
      </div>
    </div>
  )
}
