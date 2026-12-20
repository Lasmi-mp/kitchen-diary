import { Fragment, lazy, Suspense, useCallback, useEffect, useId, useRef, useState, type SyntheticEvent } from 'react'
import { t, useLang } from '../i18n'
import type { StringKey } from '../i18n/strings'
import { EMPTY_DOC } from '../domain/doc'
import {
  DRAFT_NEW,
  TRASH_DAYS,
  UNITS,
  addCategory,
  addRecipeImage,
  allCategories,
  clearDraft,
  collectUnusedImages,
  deleteRecipe,
  findRecipe,
  imageIdsInDoc,
  newId,
  normalizeTags,
  readDraft,
  saveDraft,
  useLibrary,
  writeRecipe,
  type Category,
  type Draft,
  type Ingredient,
  type Recipe,
  type RichDoc,
  type Unit,
} from '../data/library'
import { displayName, findProduct, suggestProducts } from '../data/nutrition'
import { navigate, routeToHash } from '../router/hash'
import { RatingInput } from '../ui/Rating'
import { SuggestInput } from '../ui/SuggestInput'
import { ProductPicker } from './ProductPicker'
import { CustomProductForm } from './CustomProductForm'
import './product-table.css'
import { CategoryPicker } from './CategoryPicker'
import { CoverPicker } from './CoverPicker'
import { TagsField } from './TagsField'
import { useCustomProducts } from './custom-products'
import { photoErrorText, type PhotoError } from './photo-errors'
import './editor.css'

const RichTextEditor = lazy(() => import('../editor/RichTextEditor').then((module) => ({ default: module.RichTextEditor })))

/** The draft is written this long after the last change (and at once when the tab is hidden). */
export const AUTOSAVE_MS = 3000

interface Row {
  key: number
  name: string
  amount: string
  unit: Unit
  /** Not an ingredient but the heading of a group ("Dough"): the rows under it, up to the next
      heading, belong to it. A heading without a name ends the group before it. */
  heading?: true
}

/** "Тісто:" typed as a name — a colon at the end asks for a group heading. */
export function groupHeading(name: string): string | null {
  const match = /^(.*)[:：]$/su.exec(name.trim())
  return match ? match[1].trim() : null
}

/** How many rows travel together from `index`: an ingredient alone, a group heading with the
    ingredients under it. */
export function blockSize(rows: readonly { heading?: true }[], index: number): number {
  if (!rows[index]?.heading) return 1
  let size = 1
  while (index + size < rows.length && !rows[index + size].heading) size++
  return size
}

/** Where a block may land, as places among the rows left without it. An ingredient goes anywhere;
    a group only between groups (the very top, before a heading, the end), so it never cuts
    another group in two. */
export function landingSpots(rest: readonly { heading?: true }[], group: boolean): number[] {
  const spots: number[] = []
  for (let i = 0; i <= rest.length; i++) if (!group || i === 0 || i === rest.length || rest[i].heading) spots.push(i)
  return spots
}

/** The rows with the block of `size` at `from` put at place `spot` among the others. */
export function moveBlock<T>(rows: readonly T[], from: number, size: number, spot: number): T[] {
  const rest = [...rows.slice(0, from), ...rows.slice(from + size)]
  return [...rest.slice(0, spot), ...rows.slice(from, from + size), ...rest.slice(spot)]
}

type RowLike = { name: string; amount: string; unit: Unit; group?: string; heading?: boolean }

/** The form's rows out of stored ingredients or a draft. Ingredients carry their group on every
    row (so did the first drafts): a heading row appears wherever the group changes. A draft that
    already has headings is taken as it is. */
function rowsWithHeadings(items: readonly RowLike[]): Row[] {
  const headingOf = (item: RowLike) => (item.heading ? item.name.trim() : groupHeading(item.name))
  const hasHeadings = items.some((item) => headingOf(item) !== null)
  const rows: Row[] = []
  const heading = (name: string) => rows.push({ key: rows.length + 1, name, amount: '', unit: 'g', heading: true })
  let current = ''
  for (const item of items) {
    const own = headingOf(item)
    if (own !== null) {
      heading(own)
      continue
    }
    if (!hasHeadings) {
      const group = item.group?.trim() ?? ''
      if (group !== current) heading(group)
      current = group
    }
    rows.push({ key: rows.length + 1, name: item.name, amount: item.amount, unit: item.unit })
  }
  return rows
}

/** Everything the form holds; this is also what a draft keeps. */
interface FormState {
  title: string
  /** In the order they were chosen; the first one is the one the list shows first. */
  categoryIds: string[]
  /** A new category typed but not yet added: added on save. */
  newCategory: string
  /** New categories chosen in this editor: created only once the recipe is stored. */
  newCategories: string[]
  tags: string[]
  /** A tag typed but not yet made a chip: added on save. */
  tagText: string
  coverImageId: string | null
  coverThumb: string | null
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
    categoryIds: recipe ? [...recipe.categoryIds] : [],
    newCategory: '',
    newCategories: [],
    tags: recipe ? [...recipe.tags] : [],
    tagText: '',
    coverImageId: recipe?.coverImageId ?? null,
    coverThumb: recipe?.coverImageId ? recipe.coverThumb : null,
    minutes: recipe?.minutes ? String(recipe.minutes) : '',
    servings: recipe?.servings ? String(recipe.servings) : '',
    method: recipe?.content ?? EMPTY_DOC,
    difficulty: recipe?.difficulty ?? null,
    taste: recipe?.taste ?? null,
    rows:
      recipe && recipe.ingredients.length > 0
        ? rowsWithHeadings(
            recipe.ingredients.map((item) => ({
              name: item.name,
              amount: item.amount === null ? '' : String(item.amount),
              unit: item.unit,
              ...(item.group ? { group: item.group } : {}),
            })),
          )
        : [emptyRow(1)],
  }
}

/** What a draft keeps: the form, the recipe's `updated` when the editor was opened, and the id
    the recipe is written under (a new recipe has one from the start: its pictures belong to it). */
interface DraftContent {
  form: FormState
  baseUpdated: number | null
  recipeId: string
}

/** The form without the row keys (they only exist for React): two forms that say the same. */
const formKey = (form: FormState) => JSON.stringify({ ...form, rows: form.rows.map(({ key: _key, ...row }) => row) })

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
const text = (value: unknown) => (typeof value === 'string' ? value : '')
const rating = (value: unknown) =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 5 ? value : null
const strings = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [])
const ID = /^[A-Za-z0-9_-]{1,80}$/
const fold = (name: string) => name.trim().toLocaleLowerCase()

/** The recipe id a draft was written for, when it says. */
function draftRecipeId(stored: unknown): string | null {
  return isObject(stored) && typeof stored.recipeId === 'string' && ID.test(stored.recipeId) ? stored.recipeId : null
}

/** Categories as the form keeps them. Drafts of the first editor kept the NAME of the first
    category instead: it is found again among the categories (any case); a name that is not there
    any more goes to the "new category" line, so saving creates it as the old form did. */
function categoriesFromDraft(content: Record<string, unknown>, base: Recipe | undefined, categories: readonly Category[]) {
  const newCategories = strings(content.newCategories)
  if (Array.isArray(content.categoryIds)) return { categoryIds: strings(content.categoryIds), newCategory: text(content.newCategory), newCategories }
  const ids = base ? [...base.categoryIds] : []
  if (typeof content.category !== 'string') return { categoryIds: ids, newCategory: '', newCategories }
  const name = content.category.trim()
  const found = name ? categories.find((item) => fold(item.name) === fold(name)) : undefined
  const rest = ids.slice(1).filter((item) => item !== found?.id)
  return { categoryIds: found ? [found.id, ...rest] : rest, newCategory: found ? '' : name, newCategories }
}

/** A draft read back from storage, checked field by field; null when it is not a form at all.
    Accepts { form, baseUpdated, recipeId }, { form, baseUpdated } and the bare form the first
    drafts were written as. Fields a draft does not have come from the recipe it was based on. */
function formFromDraft(stored: unknown, base: Recipe | undefined, categories: readonly Category[]): FormState | null {
  const content = isObject(stored) && isObject(stored.form) ? stored.form : stored
  if (!isObject(content)) return null
  const has = (key: string) => key in content
  const rows = Array.isArray(content.rows)
    ? // A draft from before group headings kept the group on every row: it becomes headings.
      rowsWithHeadings(
        content.rows.filter(isObject).map((row) => ({
          name: text(row.name),
          amount: text(row.amount),
          unit: (UNITS as readonly unknown[]).includes(row.unit) ? (row.unit as Unit) : 'g',
          ...(typeof row.group === 'string' && row.group ? { group: row.group } : {}),
          ...(row.heading === true ? { heading: true } : {}),
        })),
      )
    : []
  return {
    title: text(content.title),
    ...categoriesFromDraft(content, base, categories),
    tags: has('tags') ? normalizeTags(content.tags) : base ? [...base.tags] : [],
    tagText: text(content.tagText),
    coverImageId: has('coverImageId')
      ? typeof content.coverImageId === 'string' && ID.test(content.coverImageId)
        ? content.coverImageId
        : null
      : (base?.coverImageId ?? null),
    coverThumb: has('coverThumb')
      ? typeof content.coverThumb === 'string' && content.coverThumb
        ? content.coverThumb
        : null
      : base?.coverImageId
        ? base.coverThumb
        : null,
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

/** The pictures the form shows right now (the text and the cover). */
const formPictures = (form: FormState): string[] => [
  ...imageIdsInDoc(form.method),
  ...(form.coverImageId ? [form.coverImageId] : []),
]

function quietly(promise: Promise<unknown>): void {
  promise.catch(() => {})
}

export function EditorScreen({ id }: { id?: string }) {
  const lang = useLang()
  const { categories } = useLibrary()
  const customProducts = useCustomProducts()
  const original = id ? findRecipe(id) : undefined
  const formId = useId()
  const titleRef = useRef<HTMLInputElement>(null)
  const draftId = id ?? DRAFT_NEW
  // A new recipe gets its id when the editor opens: pictures added before the first save
  // belong to it. The draft keeps it.
  const [recipeId, setRecipeId] = useState(() => id ?? newId())
  const recipeIdRef = useRef(recipeId)
  const [methodError, setMethodError] = useState<PhotoError | null>(null)
  // A cover picture is being stored: Save and Cancel wait for it.
  const [coverBusy, setCoverBusy] = useState(false)

  const [form, setForm] = useState<FormState>(() => formFromRecipe(original))
  const [missingTitle, setMissingTitle] = useState(false)
  const [offer, setOffer] = useState<Draft | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)
  // The ingredient row (by its key) the product list is open for.
  const [picking, setPicking] = useState<number | null>(null)
  const pickButtons = useRef(new Map<number, HTMLButtonElement>())
  // The row whose "add as my own product" form is open, and whether saving was refused because
  // some ingredient is not from the product list (architecture §17.6: one product, one name).
  const [creating, setCreating] = useState<{ key: number; name: string } | null>(null)
  const [unlisted, setUnlisted] = useState(false)
  const nameFields = useRef(new Map<number, HTMLDivElement>())
  const amountFields = useRef(new Map<number, HTMLInputElement>())
  const rowItems = useRef(new Map<number, HTMLLIElement>())
  const moveHandles = useRef(new Map<number, HTMLButtonElement>())
  // The row being dragged by its handle and the place it would land in (among the other rows).
  const [drag, setDrag] = useState<{ key: number; spot: number } | null>(null)
  const dragY = useRef(0)
  // The same row, known at once: a quick flick ends before the state above is drawn.
  const dragging = useRef<number | null>(null)
  // After a move from the keyboard the handle keeps the focus and the new place is said aloud.
  const [moved, setMoved] = useState<{ key: number; text: string } | null>(null)
  useEffect(() => {
    if (moved) moveHandles.current.get(moved.key)?.focus()
  }, [moved])
  // The row just added: its name gets the cursor once it is on the page.
  // While a row is dragged near the top or the bottom of the screen the page scrolls under it.
  const spotAtNow = useRef<(key: number, y: number) => number>(() => 0)
  const dragKey = drag?.key
  useEffect(() => {
    if (dragKey === undefined) return
    const timer = setInterval(() => {
      const y = dragY.current
      const step = y < 96 ? -12 : y > window.innerHeight - 150 ? 12 : 0
      if (step === 0) return
      window.scrollBy(0, step)
      const spot = spotAtNow.current(dragKey, y)
      setDrag((current) => (current && current.spot !== spot ? { ...current, spot } : current))
    }, 16)
    return () => clearInterval(timer)
  }, [dragKey])
  const [focusRow, setFocusRow] = useState<number | null>(null)
  useEffect(() => {
    if (focusRow === null) return
    nameFields.current.get(focusRow)?.querySelector('input')?.focus()
    setFocusRow(null)
  }, [focusRow])
  const productOf = (name: string) => (name.trim() ? findProduct(name, customProducts) : null)
  /** A row that names something the product list does not know (a group heading is not one). */
  const isStray = (row: Row) => !row.heading && row.name.trim() !== '' && !productOf(row.name)
  /** «картоплі», «картопелька» → «картопля»: the name of the product as the list has it. */
  const settleName = (key: number, name: string) => {
    const product = productOf(name)
    if (product && displayName(product, lang) !== name) patchRow(key, { name: displayName(product, lang) })
  }
  const closePicker = () => {
    const key = picking
    setPicking(null)
    if (key !== null) pickButtons.current.get(key)?.focus()
  }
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
    const content: DraftContent = { form: formRef.current, baseUpdated: baseUpdated.current, recipeId: recipeIdRef.current }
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
      const drafted = formFromDraft(draft.content, base, allCategories())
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
  /** Typing a name; "Dough:" in an ingredient's field turns the row into a group heading. */
  const nameRow = (row: Row, name: string) => {
    const asHeading = row.heading ? null : groupHeading(name)
    if (asHeading === null) patchRow(row.key, { name })
    else {
      patchRow(row.key, { name: asHeading, amount: '', heading: true })
      // The field is another one now: the cursor stays in it.
      setFocusRow(row.key)
    }
  }
  /** The block that starts at the row with `key`: where it is, how long, and the rows around it. */
  const blockAt = (key: number) => {
    const from = rows.findIndex((row) => row.key === key)
    const size = blockSize(rows, from)
    const rest = [...rows.slice(0, from), ...rows.slice(from + size)]
    return { from, size, rest, spots: landingSpots(rest, rows[from]?.heading === true) }
  }
  /** The landing place nearest to the finger: places are the gaps between the other rows. */
  const spotAt = (key: number, y: number): number => {
    const { from, size, rest, spots } = blockAt(key)
    // Over its own rows the block stays where it is: a tap on the handle moves nothing.
    const first = rowItems.current.get(key)?.getBoundingClientRect()
    const last = rowItems.current.get(rows[from + size - 1]?.key ?? -1)?.getBoundingClientRect()
    if (first && last && y >= first.top && y <= last.bottom) return from
    let best = from
    let distance = Infinity
    for (const spot of spots) {
      const item = rowItems.current.get(rest[Math.min(spot, rest.length - 1)]?.key ?? -1)
      if (!item) continue
      const box = item.getBoundingClientRect()
      const gap = Math.abs(y - (spot < rest.length ? box.top : box.bottom))
      if (gap < distance) {
        distance = gap
        best = spot
      }
    }
    return best
  }
  const dropRow = (key: number, spot: number) => {
    const { from, size } = blockAt(key)
    if (from >= 0 && spot !== from) update({ rows: moveBlock(rows, from, size, spot) })
  }
  /** Arrow up and down on the handle: one place at a time. */
  const stepRow = (key: number, by: 1 | -1) => {
    const { from, size, spots } = blockAt(key)
    const spot = by > 0 ? spots.find((place) => place > from) : [...spots].reverse().find((place) => place < from)
    if (spot === undefined) return
    update({ rows: moveBlock(rows, from, size, spot) })
    setMoved({ key, text: t('editor.row.moved', { n: spot + 1, total: rows.length - size + 1 }) })
  }
  spotAtNow.current = spotAt
  /** A new row at the end or right under another one; the cursor goes into its name. */
  const addRow = (heading = false, afterKey?: number) => {
    const row: Row = { ...emptyRow(nextKey.current++), ...(heading ? { heading: true as const } : {}) }
    const at = afterKey === undefined ? -1 : rows.findIndex((other) => other.key === afterKey)
    update({ rows: at < 0 ? [...rows, row] : [...rows.slice(0, at + 1), row, ...rows.slice(at + 1)] })
    setFocusRow(row.key)
  }
  const removeRow = (key: number) => update({ rows: rows.filter((row) => row.key !== key) })

  const finish = () => {
    finished.current = true
    return clearDraft(draftId)
  }

  // Cancel with an unanswered offer keeps the old draft: it was never looked at. Pictures added
  // since the editor opened that nothing kept refers to go (a kept draft protects its own).
  const cancel = () => {
    const forget = () => quietly(collectUnusedImages(recipeIdRef.current))
    if (offered.current) {
      finished.current = true
      forget()
    } else {
      void finish().then(forget)
    }
  }

  const restore = () => {
    const restored = offer && formFromDraft(offer.content, original, allCategories())
    const draftedId = offer && !id ? draftRecipeId(offer.content) : null
    offered.current = false
    setOffer(null)
    if (!restored) return
    if (draftedId && draftedId !== recipeIdRef.current) {
      // Back to the id the draft's pictures belong to; pictures added meanwhile are let go.
      const abandoned = recipeIdRef.current
      recipeIdRef.current = draftedId
      setRecipeId(draftedId)
      quietly(collectUnusedImages(abandoned))
    }
    nextKey.current = Math.max(...restored.rows.map((row) => row.key)) + 1
    update(restored)
  }

  const discard = () => {
    const draftedId = (offer && !id ? draftRecipeId(offer.content) : null) ?? recipeIdRef.current
    offered.current = false
    setOffer(null)
    void clearDraft(draftId).then(() => {
      // The discarded draft's pictures go, except what the form shows now.
      quietly(collectUnusedImages(draftedId, formPictures(formRef.current)))
      // Whatever was typed since the editor opened is still worth keeping.
      if (!touched.current) return
      pending.current = true
      flush()
    })
  }

  const addMethodImage = async (file: Blob): Promise<string | null> => {
    setMethodError(null)
    const result = await addRecipeImage(recipeIdRef.current, file)
    if ('id' in result) return result.id
    setMethodError(result.error)
    return null
  }

  const submit = (event: SyntheticEvent) => {
    event.preventDefault()
    if (coverBusy || saving) return
    if (!form.title.trim()) {
      setMissingTitle(true)
      titleRef.current?.focus()
      return
    }
    const stray = rows.find(isStray)
    if (stray) {
      setUnlisted(true)
      nameFields.current.get(stray.key)?.querySelector('input')?.focus()
      return
    }
    setUnlisted(false)
    const ingredients: Ingredient[] = []
    let group = ''
    for (const row of rows) {
      if (row.heading) group = row.name.trim()
      else if (row.name.trim()) {
        ingredients.push({ name: row.name.trim(), amount: parseNumber(row.amount), unit: row.unit, ...(group ? { group } : {}) })
      }
    }
    setSaveFailed(false)
    // Every id the recipe had stays unless it was toggled off here, also ids of categories this
    // device does not know yet (a recipe from sync or a backup can arrive before its category).
    const categoryIds = [...new Set(form.categoryIds)]
    // New categories are created only once the recipe is stored: a failed or cancelled save
    // leaves no empty category behind. A name that exists already is simply that category.
    const newNames: string[] = []
    for (const raw of [...form.newCategories, form.newCategory]) {
      const name = raw.trim().replace(/\s+/g, ' ')
      if (!name) continue
      const existing = allCategories().find((item) => fold(item.name) === fold(name))
      if (existing) {
        if (!categoryIds.includes(existing.id)) categoryIds.push(existing.id)
      } else if (!newNames.some((item) => fold(item) === fold(name))) {
        newNames.push(name)
      }
    }
    const title = form.title.trim()
    const { recipe: saved, written } = writeRecipe({
      id: recipeIdRef.current,
      title,
      categoryIds,
      tags: normalizeTags([...form.tags, ...form.tagText.split(',')]),
      coverImageId: form.coverImageId,
      coverThumb: form.coverImageId ? form.coverThumb : null,
      minutes: parseNumber(form.minutes),
      servings: parseNumber(form.servings),
      ingredients,
      // The same document as stored unless the method was edited (MethodField).
      content: form.method,
      difficulty: form.difficulty,
      taste: form.taste,
    })
    const done = () => {
      void finish()
      navigate({ name: 'recipe', id: saved.id })
    }
    const failed = () => {
      setSaving(false)
      setSaveFailed(true)
      pending.current = true
      flush()
    }
    // Step two, once the recipe is stored: create the new categories and put the recipe in them.
    const addNew = () => {
      if (newNames.length === 0) {
        done()
        return
      }
      const added = newNames.map((name) => addCategory({ name }).id)
      const second = writeRecipe({ id: saved.id, title, categoryIds: [...new Set([...categoryIds, ...added])] })
      if (second.written) second.written.then(done, failed)
      else done()
    }
    if (!written) {
      addNew()
      return
    }
    // The draft goes only once the recipe is safely stored; on failure the form stays as typed.
    setSaving(true)
    written.then(addNew, failed)
  }

  const remove = () => {
    if (!id || !window.confirm(t('editor.delete.confirm', { n: TRASH_DAYS }))) return
    void finish()
    deleteRecipe(id)
    navigate({ name: 'list' })
  }

  const when = (ms: number) =>
    new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ms))

  // While the rows are drawn: is there a named group above this row?
  let groupName = ''
  // The rows that travel with the dragged one, and the row the landing line is drawn at.
  const dragged = drag ? blockAt(drag.key) : null
  const draggedKeys = new Set(dragged ? rows.slice(dragged.from, dragged.from + dragged.size).map((row) => row.key) : [])
  const dropBefore = dragged && drag && drag.spot < dragged.rest.length ? dragged.rest[drag.spot].key : null
  const dropAfter = dragged && drag && drag.spot >= dragged.rest.length ? dragged.rest[dragged.rest.length - 1]?.key ?? null : null
  return (
    <form className="kd-editor" onSubmit={submit} noValidate>
      <a className="kd-back" href={backTo}>
        ← {id ? t('editor.back.recipe') : t('recipe.back')}
      </a>
      <h1 className="kd-visually-hidden">{id ? t('screen.editor.title') : t('nav.new')}</h1>
      {/* A new recipe may already exist somewhere: the way to bring it in starts here */}
      {!id && (
        <p className="kd-editor-import">
          {t('import.entry.ask')}{' '}
          <a href={routeToHash({ name: 'import' })}>{t('import.entry')}</a>
        </p>
      )}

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

      <CoverPicker
        recipeId={recipeId}
        cover={{ coverImageId: form.coverImageId, coverThumb: form.coverThumb }}
        onChange={(cover) => update(cover)}
        onBusyChange={setCoverBusy}
      />

      <CategoryPicker
        categories={categories}
        selected={form.categoryIds}
        onSelectedChange={(categoryIds) => update({ categoryIds })}
        newName={form.newCategory}
        onNewNameChange={(newCategory) => update({ newCategory })}
        pending={form.newCategories}
        onPendingChange={(newCategories) => update({ newCategories })}
      />

      <TagsField tags={form.tags} text={form.tagText} onChange={({ tags, text: tagText }) => update({ tags, tagText })} />

      <div className="kd-field-row kd-field-row-two">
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
          {rows.map((row, index) => {
            const heading = row.heading === true
            if (heading) groupName = row.name.trim()
            // The last row of a named group is followed by the button that adds to this very group.
            const closesGroup = groupName !== '' && (index === rows.length - 1 || rows[index + 1].heading === true)
            const className = [
              'kd-row',
              heading ? 'kd-row-group' : groupName ? 'kd-row-in-group' : '',
              draggedKeys.has(row.key) ? 'kd-row-dragging' : '',
              dropBefore === row.key ? 'kd-row-drop-before' : '',
              dropAfter === row.key ? 'kd-row-drop-after' : '',
            ].filter(Boolean).join(' ')
            return (
            <Fragment key={row.key}>
            <li
              className={className}
              ref={(node) => {
                if (node) rowItems.current.set(row.key, node)
                else rowItems.current.delete(row.key)
              }}
            >
              <button
                type="button"
                className="kd-row-move"
                ref={(node) => {
                  if (node) moveHandles.current.set(row.key, node)
                  else moveHandles.current.delete(row.key)
                }}
                aria-label={`${t(heading ? 'editor.group.move' : 'editor.row.move')} ${index + 1}`}
                title={t('editor.row.moveHint')}
                onPointerDown={(event) => {
                  if (event.pointerType === 'mouse' && event.button !== 0) return
                  event.currentTarget.setPointerCapture?.(event.pointerId)
                  dragY.current = event.clientY
                  dragging.current = row.key
                  setDrag({ key: row.key, spot: blockAt(row.key).from })
                }}
                onPointerMove={(event) => {
                  if (dragging.current !== row.key) return
                  dragY.current = event.clientY
                  const spot = spotAt(row.key, event.clientY)
                  if (spot !== drag?.spot) setDrag({ key: row.key, spot })
                }}
                onPointerUp={(event) => {
                  if (dragging.current === row.key) dropRow(row.key, spotAt(row.key, event.clientY))
                  dragging.current = null
                  setDrag(null)
                }}
                onPointerCancel={() => {
                  dragging.current = null
                  setDrag(null)
                }}
                onKeyDown={(event) => {
                  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
                  event.preventDefault()
                  stepRow(row.key, event.key === 'ArrowDown' ? 1 : -1)
                }}
              >
                <svg aria-hidden="true" width="16" height="22" viewBox="0 0 16 22">
                  <circle cx="4" cy="4" r="2" /><circle cx="12" cy="4" r="2" />
                  <circle cx="4" cy="11" r="2" /><circle cx="12" cy="11" r="2" />
                  <circle cx="4" cy="18" r="2" /><circle cx="12" cy="18" r="2" />
                </svg>
              </button>
              <div
                className="kd-row-name"
                ref={(node) => {
                  if (node) nameFields.current.set(row.key, node)
                  else nameFields.current.delete(row.key)
                }}
              >
                {heading ? (
                  <input
                    className="kd-input"
                    value={row.name}
                    onChange={(event) => patchRow(row.key, { name: event.target.value })}
                    onKeyDown={(event) => {
                      // Enter goes on to the first ingredient of the group, it does not save the recipe.
                      if (event.key !== 'Enter') return
                      event.preventDefault()
                      addRow(false, row.key)
                    }}
                    placeholder={t('editor.group.name')}
                    aria-label={`${t('editor.group.label')} ${index + 1}`}
                    autoComplete="off"
                    enterKeyHint="next"
                    maxLength={40}
                  />
                ) : (
                <SuggestInput
                  className="kd-input"
                  value={row.name}
                  onValueChange={(name) => nameRow(row, name)}
                  getSuggestions={(query) => {
                    const names = suggestProducts(query, lang, 8, customProducts).map((product) => displayName(product, lang))
                    // The name as typed already: nothing to suggest.
                    return names.length === 1 && fold(names[0]) === fold(query) ? [] : names
                  }}
                  onPick={(name) => patchRow(row.key, { name })}
                  onBlur={() => settleName(row.key, row.name)}
                  onKeyDown={(event) => {
                    // Enter goes on to the amount, it does not save the recipe.
                    if (event.key !== 'Enter') return
                    event.preventDefault()
                    amountFields.current.get(row.key)?.focus()
                  }}
                  aria-invalid={isStray(row) || undefined}
                  listLabel={t('products.suggestions')}
                  placeholder={t('editor.ingredient.name')}
                  aria-label={`${t('editor.ingredient.name')} ${index + 1}`}
                  enterKeyHint="next"
                  maxLength={80}
                />
                )}
                {!heading && <button
                  type="button"
                  className="kd-row-pick"
                  ref={(node) => {
                    if (node) pickButtons.current.set(row.key, node)
                    else pickButtons.current.delete(row.key)
                  }}
                  aria-haspopup="dialog"
                  aria-label={t('products.pickFor', { n: index + 1 })}
                  onClick={() => setPicking(row.key)}
                >
                  {t('products.pick')}
                </button>}
              </div>
              {!heading && <input
                className="kd-input kd-row-amount"
                ref={(node) => {
                  if (node) amountFields.current.set(row.key, node)
                  else amountFields.current.delete(row.key)
                }}
                onKeyDown={(event) => {
                  // Enter starts the next ingredient right under this one.
                  if (event.key !== 'Enter') return
                  event.preventDefault()
                  addRow(false, row.key)
                }}
                enterKeyHint="next"
                inputMode="decimal"
                value={row.amount}
                onChange={(event) => patchRow(row.key, { amount: event.target.value })}
                placeholder={t('editor.ingredient.amount')}
                aria-label={`${t('editor.ingredient.amount')} ${index + 1}`}
                autoComplete="off"
                maxLength={7}
              />}
              {!heading && <select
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
              </select>}
              <button
                type="button"
                className="kd-row-remove"
                onClick={() => removeRow(row.key)}
                aria-label={`${t(heading ? 'editor.group.remove' : 'editor.ingredient.remove')} ${index + 1}`}
              >
                ✕
              </button>
              {!heading && row.name.trim() !== '' && creating?.key !== row.key && (() => {
                const product = productOf(row.name)
                return product ? (
                  <p className="kd-row-state">
                    {t('editor.ingredient.known', { n: Math.round(product.kcal) })}
                  </p>
                ) : (
                  <p className="kd-row-state">
                    <span className="kd-row-unknown">{t('editor.ingredient.unknown', { name: row.name.trim() })}</span>
                    <button type="button" className="kd-row-fix" onClick={() => setPicking(row.key)}>
                      {t('editor.ingredient.choose')}
                    </button>
                    <button type="button" className="kd-row-fix" onClick={() => setCreating({ key: row.key, name: row.name.trim() })}>
                      {t('editor.ingredient.create')}
                    </button>
                  </p>
                )
              })()}
              {creating?.key === row.key && (
                <div className="kd-row-form">
                  <CustomProductForm
                    name={creating.name}
                    onDone={(product) => {
                      patchRow(row.key, { name: product.name })
                      setCreating(null)
                    }}
                    onCancel={() => setCreating(null)}
                  />
                </div>
              )}
            </li>
            {closesGroup && (
              <li className="kd-group-add">
                <button type="button" className="kd-group-add-button" onClick={() => addRow(false, row.key)}>
                  + {t('editor.group.addTo', { name: groupName })}
                </button>
              </li>
            )}
            </Fragment>
            )
          })}
        </ul>
        <p className="kd-visually-hidden" aria-live="polite">{moved?.text}</p>
        <div className="kd-row-adds">
          <button type="button" className="kd-add" onClick={() => addRow()}>
            + {t('editor.ingredient.add')}
          </button>
          <button type="button" className="kd-add kd-add-quiet" onClick={() => addRow(true)}>
            + {t('editor.group.add')}
          </button>
        </div>
        <p className="kd-row-hint">{t('editor.ingredient.groupHint')}</p>
        {unlisted && rows.some(isStray) && (
          <p className="kd-error" role="alert">
            {t('editor.ingredient.block')}
          </p>
        )}
        {picking !== null && (
          <ProductPicker
            initialQuery={productOf(rows.find((row) => row.key === picking)?.name ?? '') ? '' : rows.find((row) => row.key === picking)?.name.trim()}
            onPick={(name) => {
              patchRow(picking, { name })
              closePicker()
            }}
            onCreate={(typed) => {
              setCreating({ key: picking, name: typed })
              setPicking(null)
            }}
            onClose={closePicker}
          />
        )}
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
            onAddImage={addMethodImage}
          />
        </Suspense>
        {methodError && (
          <p className="kd-error" role="alert">
            {photoErrorText(methodError)}
          </p>
        )}
      </div>

      {saveFailed && (
        <p className="kd-error kd-save-error" role="alert">
          {t('storage.save.failed')}
        </p>
      )}

      <div className="kd-actions">
        <button type="submit" className="kd-save" disabled={saving || coverBusy} aria-busy={saving || coverBusy || undefined}>
          {t('editor.save')}
        </button>
        <a
          className="kd-cancel"
          href={backTo}
          aria-disabled={coverBusy || undefined}
          onClick={(event) => {
            if (coverBusy) {
              event.preventDefault()
              return
            }
            cancel()
          }}
        >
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
