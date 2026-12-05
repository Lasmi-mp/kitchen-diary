import { lazy, Suspense, useCallback, useEffect, useId, useRef, useState, type SyntheticEvent } from 'react'
import { t, useLang } from '../i18n'
import type { StringKey } from '../i18n/strings'
import { EMPTY_DOC } from '../domain/doc'
import {
  DRAFT_NEW,
  TRASH_DAYS,
  UNITS,
  categoryName,
  clearDraft,
  deleteRecipe,
  findRecipe,
  newId,
  readDraft,
  saveDraft,
  useLibrary,
  writeRecipe,
  type Draft,
  type Ingredient,
  type Recipe,
  type RichDoc,
  type Unit,
} from '../data/library'
import { navigate, routeToHash } from '../router/hash'
import { RatingInput } from '../ui/Rating'
import './editor.css'

const RichTextEditor = lazy(() => import('../editor/RichTextEditor').then((module) => ({ default: module.RichTextEditor })))

/** The draft is written this long after the last change (and at once when the tab is hidden). */
export const AUTOSAVE_MS = 3000

interface Row {
  key: number
  name: string
  amount: string
  unit: Unit
  /** Not shown by the form yet, but kept: an edit must not drop it. */
  group?: string
}

/** Everything the form holds; this is also what a draft keeps. */
interface FormState {
  title: string
  /** The name of the recipe's first category; the others are kept as they are. */
  category: string
  minutes: string
  servings: string
  method: RichDoc
  difficulty: number | null
  taste: number | null
  rows: Row[]
}

const emptyRow = (key: number): Row => ({ key, name: '', amount: '', unit: 'g' })

function formFromRecipe(recipe: Recipe | undefined): FormState {
  return {
    title: recipe?.title ?? '',
    category: recipe ? categoryName(recipe.categoryIds[0]) : '',
    minutes: recipe?.minutes ? String(recipe.minutes) : '',
    servings: recipe?.servings ? String(recipe.servings) : '',
    method: recipe?.content ?? EMPTY_DOC,
    difficulty: recipe?.difficulty ?? null,
    taste: recipe?.taste ?? null,
    rows:
      recipe && recipe.ingredients.length > 0
        ? recipe.ingredients.map((item, index) => ({
            key: index + 1,
            name: item.name,
            amount: item.amount === null ? '' : String(item.amount),
            unit: item.unit,
            ...(item.group ? { group: item.group } : {}),
          }))
        : [emptyRow(1)],
  }
}

/** What a draft keeps: the form, and the recipe's `updated` when the editor was opened. */
interface DraftContent {
  form: FormState
  baseUpdated: number | null
}

/** The form without the row keys (they only exist for React): two forms that say the same. */
const formKey = (form: FormState) => JSON.stringify({ ...form, rows: form.rows.map(({ key: _key, ...row }) => row) })

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
const text = (value: unknown) => (typeof value === 'string' ? value : '')
const rating = (value: unknown) =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 5 ? value : null

/** A draft read back from storage, checked field by field; null when it is not a form at all.
    Accepts { form, baseUpdated } and the bare form the first drafts were written as. */
function formFromDraft(stored: unknown): FormState | null {
  const content = isObject(stored) && isObject(stored.form) ? stored.form : stored
  if (!isObject(content)) return null
  const rows = Array.isArray(content.rows)
    ? content.rows.filter(isObject).map((row, index) => ({
        key: index + 1,
        name: text(row.name),
        amount: text(row.amount),
        unit: (UNITS as readonly unknown[]).includes(row.unit) ? (row.unit as Unit) : 'g',
        ...(typeof row.group === 'string' && row.group ? { group: row.group } : {}),
      }))
    : []
  return {
    title: text(content.title),
    category: text(content.category),
    minutes: text(content.minutes),
    servings: text(content.servings),
    method: isObject(content.method) && typeof content.method.type === 'string' ? (content.method as unknown as RichDoc) : EMPTY_DOC,
    difficulty: rating(content.difficulty),
    taste: rating(content.taste),
    rows: rows.length > 0 ? rows : [emptyRow(1)],
  }
}

/** "1,5" and "1.5" are both fine; anything else means "no amount". */
function parseNumber(value: string): number | null {
  const number = Number(value.trim().replace(',', '.'))
  return value.trim() !== '' && Number.isFinite(number) && number > 0 ? number : null
}

export function EditorScreen({ id }: { id?: string }) {
  const lang = useLang()
  const { categories } = useLibrary()
  const original = id ? findRecipe(id) : undefined
  const formId = useId()
  const titleRef = useRef<HTMLInputElement>(null)
  const draftId = id ?? DRAFT_NEW

  const [form, setForm] = useState<FormState>(() => formFromRecipe(original))
  const [missingTitle, setMissingTitle] = useState(false)
  const [offer, setOffer] = useState<Draft | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)
  const offerRef = useRef<HTMLElement>(null)
  const baseUpdated = useRef(original?.updated ?? null)
  const nextKey = useRef(Math.max(...form.rows.map((row) => row.key)) + 1)

  // Draft protection (architecture §7): the form is kept AUTOSAVE_MS after the last change,
  // when the tab is hidden or closed, and when the editor is left without Save or Cancel.
  const formRef = useRef(form)
  const pending = useRef(false) // changed since the last draft write
  const touched = useRef(false) // changed at all since the editor opened
  const finished = useRef(false) // saved, cancelled or deleted: nothing more to keep
  // While "Restore unsaved changes?" waits for an answer, the old draft must not be overwritten.
  const offered = useRef(false)

  useEffect(() => {
    formRef.current = form
  }, [form])

  useEffect(() => {
    offered.current = offer !== null
    if (offer) offerRef.current?.focus()
  }, [offer])

  const flush = useCallback(() => {
    if (!pending.current || finished.current || offered.current) return
    pending.current = false
    const content: DraftContent = { form: formRef.current, baseUpdated: baseUpdated.current }
    void saveDraft(draftId, content)
  }, [draftId])

  useEffect(() => {
    if (!pending.current) return
    const timer = setTimeout(flush, AUTOSAVE_MS)
    return () => clearTimeout(timer)
  }, [form, flush])

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush()
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', flush)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', flush)
      flush()
    }
  }, [flush])

  // On opening: offer any draft that says something the stored recipe does not. A draft that is
  // the same as the recipe (saved since) is forgotten quietly; any other one is never deleted
  // without asking, whatever happened to the recipe meanwhile (a heart, a rating, a restore).
  useEffect(() => {
    let alive = true
    void readDraft(draftId).then((draft) => {
      if (!alive || !draft) return
      const base = id ? findRecipe(id) : undefined
      if (id && !base) return
      const drafted = formFromDraft(draft.content)
      if (!drafted) return
      if (formKey(drafted) === formKey(formFromRecipe(base))) {
        void clearDraft(draftId)
        return
      }
      offered.current = true
      setOffer(draft)
    })
    return () => {
      alive = false
    }
  }, [draftId, id])

  const update = (patch: Partial<FormState>) => {
    pending.current = true
    touched.current = true
    setForm((current) => ({ ...current, ...patch }))
  }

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
  const { rows } = form
  const patchRow = (key: number, patch: Partial<Row>) =>
    update({ rows: rows.map((row) => (row.key === key ? { ...row, ...patch } : row)) })
  const addRow = () => update({ rows: [...rows, emptyRow(nextKey.current++)] })
  const removeRow = (key: number) => update({ rows: rows.filter((row) => row.key !== key) })

  const finish = () => {
    finished.current = true
    void clearDraft(draftId)
  }

  // Cancel with an unanswered offer keeps the old draft: it was never looked at.
  const cancel = () => {
    if (offered.current) finished.current = true
    else finish()
  }

  const restore = () => {
    const restored = offer && formFromDraft(offer.content)
    offered.current = false
    setOffer(null)
    if (!restored) return
    nextKey.current = Math.max(...restored.rows.map((row) => row.key)) + 1
    update(restored)
  }

  const discard = () => {
    offered.current = false
    setOffer(null)
    void clearDraft(draftId).then(() => {
      // Whatever was typed since the editor opened is still worth keeping.
      if (!touched.current) return
      pending.current = true
      flush()
    })
  }

  const submit = (event: SyntheticEvent) => {
    event.preventDefault()
    if (!form.title.trim()) {
      setMissingTitle(true)
      titleRef.current?.focus()
      return
    }
    const ingredients: Ingredient[] = rows
      .filter((row) => row.name.trim())
      .map((row) => ({
        name: row.name.trim(),
        amount: parseNumber(row.amount),
        unit: row.unit,
        ...(row.group ? { group: row.group } : {}),
      }))
    setSaveFailed(false)
    const { recipe: saved, written } = writeRecipe(
      {
        id: id ?? newId(),
        title: form.title.trim(),
        minutes: parseNumber(form.minutes),
        servings: parseNumber(form.servings),
        ingredients,
        // The same document as stored unless the method was edited (MethodField).
        content: form.method,
        difficulty: form.difficulty,
        taste: form.taste,
      },
      form.category,
    )
    const done = () => {
      finish()
      navigate({ name: 'recipe', id: saved.id })
    }
    if (!written) {
      done()
      return
    }
    // The draft goes only once the recipe is safely stored; on failure the form stays as typed.
    setSaving(true)
    written.then(done, () => {
      setSaving(false)
      setSaveFailed(true)
      pending.current = true
      flush()
    })
  }

  const remove = () => {
    if (!id || !window.confirm(t('editor.delete.confirm', { n: TRASH_DAYS }))) return
    finish()
    deleteRecipe(id)
    navigate({ name: 'list' })
  }

  const when = (ms: number) =>
    new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ms))

  return (
    <form className="kd-editor" onSubmit={submit} noValidate>
      <a className="kd-back" href={backTo}>
        ← {id ? t('editor.back.recipe') : t('recipe.back')}
      </a>
      <h1 className="kd-visually-hidden">{id ? t('screen.editor.title') : t('nav.new')}</h1>

      {offer && (
        <section
          ref={offerRef}
          className="kd-draft"
          role="status"
          aria-labelledby={`${formId}-draft`}
          tabIndex={-1}
        >
          <p className="kd-draft-question" id={`${formId}-draft`}>
            {t('draft.question')}
          </p>
          <p className="kd-draft-detail">{t('draft.detail', { time: when(offer.savedAt) })}</p>
          <div className="kd-draft-actions">
            <button type="button" className="kd-draft-restore" onClick={restore}>
              {t('draft.restore')}
            </button>
            <button type="button" className="kd-draft-discard" onClick={discard}>
              {t('draft.discard')}
            </button>
          </div>
        </section>
      )}

      <div className="kd-field">
        <label className="kd-label" htmlFor={`${formId}-title`}>
          {t('editor.title')}
        </label>
        <input
          ref={titleRef}
          id={`${formId}-title`}
          className="kd-input kd-input-title"
          value={form.title}
          onChange={(event) => {
            update({ title: event.target.value })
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
            value={form.category}
            onChange={(event) => update({ category: event.target.value })}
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
            value={form.minutes}
            onChange={(event) => update({ minutes: event.target.value })}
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
            value={form.servings}
            onChange={(event) => update({ servings: event.target.value })}
            autoComplete="off"
            maxLength={3}
          />
        </div>
      </div>

      <div className="kd-ratings kd-ruled">
        <RatingInput kind="difficulty" value={form.difficulty} onChange={(difficulty) => update({ difficulty })} />
        <RatingInput kind="taste" value={form.taste} onChange={(taste) => update({ taste })} />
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
        <p className="kd-label" id={`${formId}-method`}>
          {t('recipe.method')}
        </p>
        {/* The editor is a big chunk (ProseMirror): loaded only when a recipe is being written. */}
        <Suspense fallback={<div className="kd-textarea kd-ruled" aria-busy="true" />}>
          <RichTextEditor
            value={form.method}
            onChange={(method) => update({ method })}
            ariaLabelledBy={`${formId}-method`}
            placeholder={t('editor.method.placeholder')}
          />
        </Suspense>
      </div>

      {saveFailed && (
        <p className="kd-error kd-save-error" role="alert">
          {t('storage.save.failed')}
        </p>
      )}

      <div className="kd-actions">
        <button type="submit" className="kd-save" disabled={saving} aria-busy={saving || undefined}>
          {t('editor.save')}
        </button>
        <a className="kd-cancel" href={backTo} onClick={cancel}>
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
