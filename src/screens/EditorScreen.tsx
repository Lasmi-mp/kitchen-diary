import { useId, useRef, useState, type SyntheticEvent } from 'react'
import { t, useLang } from '../i18n'
import type { StringKey } from '../i18n/strings'
import {
  UNITS,
  categoryName,
  deleteRecipe,
  findRecipe,
  newId,
  saveRecipe,
  useLibrary,
  type Ingredient,
  type Unit,
} from '../data/library'
import { navigate, routeToHash } from '../router/hash'
import { RatingInput } from '../ui/Rating'
import './editor.css'

interface Row {
  key: number
  name: string
  amount: string
  unit: Unit
}

/** "1,5" and "1.5" are both fine; anything else means "no amount". */
function parseNumber(text: string): number | null {
  const value = Number(text.trim().replace(',', '.'))
  return text.trim() !== '' && Number.isFinite(value) && value > 0 ? value : null
}

export function EditorScreen({ id }: { id?: string }) {
  useLang()
  const { categories } = useLibrary()
  const original = id ? findRecipe(id) : undefined
  const formId = useId()
  const nextKey = useRef(original ? original.ingredients.length + 1 : 2)
  const titleRef = useRef<HTMLInputElement>(null)

  const [title, setTitle] = useState(original?.title ?? '')
  const [category, setCategory] = useState(original ? categoryName(original.categoryId) : '')
  const [minutes, setMinutes] = useState(original?.minutes ? String(original.minutes) : '')
  const [servings, setServings] = useState(original?.servings ? String(original.servings) : '')
  const [method, setMethod] = useState(original?.method ?? '')
  const [difficulty, setDifficulty] = useState<number | null>(original?.difficulty ?? null)
  const [taste, setTaste] = useState<number | null>(original?.taste ?? null)
  const [missingTitle, setMissingTitle] = useState(false)
  const [rows, setRows] = useState<Row[]>(() =>
    original && original.ingredients.length > 0
      ? original.ingredients.map((item, index) => ({
          key: index + 1,
          name: item.name,
          amount: item.amount === null ? '' : String(item.amount),
          unit: item.unit,
        }))
      : [{ key: 1, name: '', amount: '', unit: 'g' }],
  )

  if (id && !original) {
    return (
      <div>
        <a className="kd-back" href={routeToHash({ name: 'list' })}>
          ← {t('recipe.back')}
        </a>
        <h1>{t('recipe.notfound')}</h1>
      </div>
    )
  }

  const backTo = id ? routeToHash({ name: 'recipe', id }) : routeToHash({ name: 'list' })
  const patchRow = (key: number, patch: Partial<Row>) =>
    setRows((list) => list.map((row) => (row.key === key ? { ...row, ...patch } : row)))
  const addRow = () => setRows((list) => [...list, { key: nextKey.current++, name: '', amount: '', unit: 'g' }])
  const removeRow = (key: number) => setRows((list) => list.filter((row) => row.key !== key))

  const submit = (event: SyntheticEvent) => {
    event.preventDefault()
    if (!title.trim()) {
      setMissingTitle(true)
      titleRef.current?.focus()
      return
    }
    const ingredients: Ingredient[] = rows
      .filter((row) => row.name.trim())
      .map((row) => ({ name: row.name.trim(), amount: parseNumber(row.amount), unit: row.unit }))
    const saved = saveRecipe(
      {
        id: id ?? newId(),
        title: title.trim(),
        minutes: parseNumber(minutes),
        servings: parseNumber(servings),
        ingredients,
        method: method.trim(),
        favorite: original?.favorite ?? false,
        difficulty,
        taste,
      },
      category,
    )
    navigate({ name: 'recipe', id: saved.id })
  }

  const remove = () => {
    if (!id || !window.confirm(t('editor.delete.confirm'))) return
    deleteRecipe(id)
    navigate({ name: 'list' })
  }

  return (
    <form className="kd-editor" onSubmit={submit} noValidate>
      <a className="kd-back" href={backTo}>
        ← {id ? t('editor.back.recipe') : t('recipe.back')}
      </a>
      <h1 className="kd-visually-hidden">{id ? t('screen.editor.title') : t('nav.new')}</h1>

      <div className="kd-field">
        <label className="kd-label" htmlFor={`${formId}-title`}>
          {t('editor.title')}
        </label>
        <input
          ref={titleRef}
          id={`${formId}-title`}
          className="kd-input kd-input-title"
          value={title}
          onChange={(event) => {
            setTitle(event.target.value)
            setMissingTitle(false)
          }}
          placeholder={t('editor.title.placeholder')}
          aria-invalid={missingTitle || undefined}
          aria-describedby={missingTitle ? `${formId}-title-error` : undefined}
          autoComplete="off"
          maxLength={120}
        />
        {missingTitle && (
          <p className="kd-error" id={`${formId}-title-error`} role="alert">
            {t('editor.title.required')}
          </p>
        )}
      </div>

      <div className="kd-field-row">
        <div className="kd-field">
          <label className="kd-label" htmlFor={`${formId}-category`}>
            {t('list.category')}
          </label>
          <input
            id={`${formId}-category`}
            className="kd-input"
            list={`${formId}-categories`}
            value={category}
            onChange={(event) => setCategory(event.target.value)}
            placeholder={t('editor.category.placeholder')}
            autoComplete="off"
            maxLength={40}
          />
          <datalist id={`${formId}-categories`}>
            {categories.map((item) => (
              <option key={item.id} value={item.name} />
            ))}
          </datalist>
        </div>
        <div className="kd-field">
          <label className="kd-label" htmlFor={`${formId}-minutes`}>
            {t('editor.minutes')}
          </label>
          <input
            id={`${formId}-minutes`}
            className="kd-input"
            inputMode="numeric"
            value={minutes}
            onChange={(event) => setMinutes(event.target.value)}
            autoComplete="off"
            maxLength={4}
          />
        </div>
        <div className="kd-field">
          <label className="kd-label" htmlFor={`${formId}-servings`}>
            {t('editor.servings')}
          </label>
          <input
            id={`${formId}-servings`}
            className="kd-input"
            inputMode="numeric"
            value={servings}
            onChange={(event) => setServings(event.target.value)}
            autoComplete="off"
            maxLength={3}
          />
        </div>
      </div>

      <div className="kd-ratings kd-ruled">
        <RatingInput kind="difficulty" value={difficulty} onChange={setDifficulty} />
        <RatingInput kind="taste" value={taste} onChange={setTaste} />
      </div>

      <fieldset className="kd-fieldset">
        <legend className="kd-label">{t('recipe.ingredients')}</legend>
        <ul className="kd-rows">
          {rows.map((row, index) => (
            <li key={row.key} className="kd-row">
              <input
                className="kd-input kd-row-name"
                value={row.name}
                onChange={(event) => patchRow(row.key, { name: event.target.value })}
                placeholder={t('editor.ingredient.name')}
                aria-label={`${t('editor.ingredient.name')} ${index + 1}`}
                autoComplete="off"
                maxLength={80}
              />
              <input
                className="kd-input kd-row-amount"
                inputMode="decimal"
                value={row.amount}
                onChange={(event) => patchRow(row.key, { amount: event.target.value })}
                placeholder={t('editor.ingredient.amount')}
                aria-label={`${t('editor.ingredient.amount')} ${index + 1}`}
                autoComplete="off"
                maxLength={7}
              />
              <select
                className="kd-input kd-row-unit"
                value={row.unit}
                onChange={(event) => patchRow(row.key, { unit: event.target.value as Unit })}
                aria-label={`${t('editor.ingredient.unit')} ${index + 1}`}
              >
                {UNITS.map((unit) => (
                  <option key={unit} value={unit}>
                    {t(`unit.${unit}` as StringKey)}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="kd-row-remove"
                onClick={() => removeRow(row.key)}
                aria-label={`${t('editor.ingredient.remove')} ${index + 1}`}
              >
                ✕
              </button>
            </li>
          ))}
        </ul>
        <button type="button" className="kd-add" onClick={addRow}>
          + {t('editor.ingredient.add')}
        </button>
      </fieldset>

      <div className="kd-field">
        <label className="kd-label" htmlFor={`${formId}-method`}>
          {t('recipe.method')}
        </label>
        <textarea
          id={`${formId}-method`}
          className="kd-textarea kd-ruled"
          value={method}
          onChange={(event) => setMethod(event.target.value)}
          placeholder={t('editor.method.placeholder')}
          rows={6}
        />
      </div>

      <div className="kd-actions">
        <button type="submit" className="kd-save">
          {t('editor.save')}
        </button>
        <a className="kd-cancel" href={backTo}>
          {t('editor.cancel')}
        </a>
        {id && (
          <button type="button" className="kd-delete" onClick={remove}>
            {t('editor.delete')}
          </button>
        )}
      </div>
    </form>
  )
}
