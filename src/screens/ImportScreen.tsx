import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { t, useLang } from '../i18n'
import { allCategories, newId } from '../data/library'
import { describeError, openKdiaryFile, peekPendingImport, readPastedRecipe, saveImportedRecipe, setPendingImport } from '../data/backup'
import { RecipeLinkError, planRecipeImport, type ParsedFile } from '../data/kdiary'
import { getImageGetter, setImageGetter, useImageUrl, type ImageGetter } from '../data/image-url'
import type { Recipe } from '../data/model'
import { isEmptyDoc } from '../domain/doc'
import { RichTextView } from '../editor/RichTextView'
import { IngredientList } from './IngredientList'
import { formatTime } from './RecipeView'
import { navigate } from '../router/hash'
import './settings.css'
import './import.css'
import './recipe.css'

// Someone else's recipe from a .kdiary file (architecture §8.4): a read-only preview first, then
// "Save to my diary" (new ids, source "imported"), or "Cancel", which stores nothing.
//
// Two ways in, one for each way of sharing: a file from the picker, or pasted text — a recipe
// link or the recipe itself as "Share as text" gives it. Opening a file straight from a
// messenger needs a file handler / share target in the PWA manifest, which is not part of this
// release.
// A recipe link (`#/s/…`, SharedScreen) comes here with its recipe already read: `initial`.

type Step =
  | { name: 'pick' }
  | { name: 'reading' }
  | { name: 'preview'; parsed: ParsedFile; note?: string; pasted?: true }
  | { name: 'saving'; parsed: ParsedFile }
  /** Saved, but some pictures did not decode: said before leaving for the recipe. */
  | { name: 'saved'; id: string; failedImages: number }

const nextFrame = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

export function ImportScreen({ initial, note }: { initial?: ParsedFile; note?: string } = {}) {
  useLang()
  const [step, setStep] = useState<Step>(() => {
    const pending = initial ?? peekPendingImport()
    return pending ? { name: 'preview', parsed: pending } : { name: 'pick' }
  })
  useEffect(() => setPendingImport(null), [])
  const [error, setError] = useState<string | null>(null)
  const [createCategories, setCreateCategories] = useState(true)
  const [pasted, setPasted] = useState('')
  const pasteId = useId()
  // Reading the clipboard is offered only where the browser can do it; pasting by hand always works.
  const canReadClipboard = typeof navigator !== 'undefined' && typeof navigator.clipboard?.readText === 'function'
  const fileInput = useRef<HTMLInputElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const parsed = step.name === 'preview' || step.name === 'saving' ? step.parsed : null

  const openButton = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (step.name === 'preview') headingRef.current?.focus()
    if (step.name === 'saved') openButton.current?.focus()
  }, [step.name])

  const pick = async (file: File | undefined) => {
    if (fileInput.current) fileInput.current.value = ''
    if (!file) return
    setError(null)
    setStep({ name: 'reading' })
    await nextFrame()
    try {
      const read = await openKdiaryFile(file)
      if (read.kind !== 'recipe') {
        setStep({ name: 'pick' })
        setError(t('kdiary.error.isBackup'))
        return
      }
      setCreateCategories(true)
      setStep({ name: 'preview', parsed: read })
    } catch (failure) {
      setStep({ name: 'pick' })
      setError(describeError(failure))
    }
  }

  /** The pasted text as a recipe: a link in it, or the text itself. */
  const readText = (text: string) => {
    setError(null)
    if (!text.trim()) {
      setError(t('import.paste.empty'))
      return
    }
    try {
      const read = readPastedRecipe(text)
      setCreateCategories(true)
      setStep({ name: 'preview', parsed: read.parsed, pasted: true, note: t(read.from === 'link' ? 'shared.noPhotos' : 'import.paste.note') })
    } catch (failure) {
      setError(failure instanceof RecipeLinkError ? t('import.paste.badLink') : describeError(failure))
    }
  }

  const fromClipboard = async () => {
    setError(null)
    try {
      const text = await navigator.clipboard.readText()
      if (!text.trim()) {
        setError(t('import.paste.clipboardEmpty'))
        return
      }
      setPasted(text)
      readText(text)
    } catch {
      // Refused or unsupported: the field is right there for pasting by hand.
      setError(t('import.paste.clipboardDenied'))
    }
  }

  const save = async (file: ParsedFile) => {
    setError(null)
    setStep({ name: 'saving', parsed: file })
    try {
      const { id, failedImages } = await saveImportedRecipe(file, { createCategories })
      if (failedImages > 0) setStep({ name: 'saved', id, failedImages })
      else navigate({ name: 'recipe', id })
    } catch (failure) {
      setStep({ name: 'preview', parsed: file })
      setError(t('import.error', { reason: describeError(failure) }))
    }
  }

  const cancel = () => {
    setStep({ name: 'pick' })
    setError(null)
    navigate({ name: 'list' })
  }

  return (
    <div className="kd-import">
      <h1 ref={headingRef} tabIndex={-1}>
        {t('import.title')}
      </h1>
      {!parsed && step.name !== 'saved' && (
        <>
          <p className="kd-file-text">{t('import.intro')}</p>
          <p className="kd-file-muted">{t('import.noHandler')}</p>
        </>
      )}
      <div className="kd-choices" hidden={step.name === 'saved'}>
        <button
          type="button"
          className={parsed ? 'kd-choice' : 'kd-choice kd-choice-primary'}
          disabled={step.name === 'reading' || step.name === 'saving'}
          onClick={() => fileInput.current?.click()}
        >
          {parsed ? t('import.pickOther') : t('import.pick')}
        </button>
        {step.name === 'preview' && step.pasted && (
          // The text stays in the field, so a slip in it can be mended and shown again.
          <button type="button" className="kd-choice" onClick={() => setStep({ name: 'pick' })}>
            {t('import.paste.back')}
          </button>
        )}
        <input
          ref={fileInput}
          type="file"
          accept=".kdiary,.zip,application/zip"
          className="kd-visually-hidden"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(event) => void pick(event.target.files?.[0])}
        />
      </div>
      {!parsed && step.name !== 'saved' && (
        <div className="kd-import-paste">
          <label className="kd-label" htmlFor={pasteId}>
            {t('import.paste.label')}
          </label>
          <p className="kd-file-muted">{t('import.paste.hint')}</p>
          <textarea
            id={pasteId}
            className="kd-import-text"
            rows={6}
            value={pasted}
            disabled={step.name === 'reading'}
            onChange={(event) => setPasted(event.target.value)}
          />
          <div className="kd-choices">
            <button type="button" className="kd-choice kd-choice-primary" disabled={step.name === 'reading' || !pasted.trim()} onClick={() => readText(pasted)}>
              {t('import.paste.show')}
            </button>
            {canReadClipboard && (
              <button type="button" className="kd-choice" disabled={step.name === 'reading'} onClick={() => void fromClipboard()}>
                {t('import.paste.clipboard')}
              </button>
            )}
          </div>
        </div>
      )}
      <div role="status" aria-live="polite">
        {step.name === 'reading' && <p className="kd-file-text">{t('restore.reading')}</p>}
        {step.name === 'saving' && <p className="kd-file-text">{t('import.saving')}</p>}
        {step.name === 'saved' && <p className="kd-file-ok">{t('import.saved.failed', { n: step.failedImages })}</p>}
      </div>
      {step.name === 'saved' && (
        <div className="kd-choices">
          <button
            ref={openButton}
            type="button"
            className="kd-choice kd-choice-primary"
            onClick={() => navigate({ name: 'recipe', id: step.id })}
          >
            {t('import.open')}
          </button>
        </div>
      )}
      {error && (
        <p className="kd-file-error" role="alert">
          {error}
        </p>
      )}
      {parsed && note && parsed === initial && <p className="kd-file-muted">{note}</p>}
      {step.name === 'preview' && step.note && <p className="kd-file-muted">{step.note}</p>}
      {parsed && (
        <SharedPreview
          parsed={parsed}
          createCategories={createCategories}
          onCreateCategories={setCreateCategories}
          busy={step.name === 'saving'}
          onSave={() => void save(parsed)}
          onCancel={cancel}
        />
      )}
    </div>
  )
}

function SharedPreview(props: {
  parsed: ParsedFile
  createCategories: boolean
  onCreateCategories: (value: boolean) => void
  busy: boolean
  onSave: () => void
  onCancel: () => void
}) {
  const { parsed, busy } = props
  const lang = useLang()
  const locale = lang === 'uk' ? 'uk-UA' : 'en-GB'
  const checkId = useId()
  // The preview shows the recipe under fresh ids (as it would be saved), so its pictures can
  // never be confused with pictures of this diary while the preview's source is in place.
  const plan = useMemo(() => planRecipeImport(parsed, { categories: allCategories() }, { newId, now: Date.now() }), [parsed])

  useEffect(() => {
    const files = new Map(plan.images.map((image) => [image.id, image]))
    let previous: ImageGetter | null = null
    const preview: ImageGetter = async (id) => {
      const image = files.get(id)
      if (!image) return previous ? previous(id) : null
      const bytes = image.readBytes()
      return bytes ? new Blob([bytes as Uint8Array<ArrayBuffer>], { type: image.mime }) : null
    }
    previous = setImageGetter(preview)
    return () => {
      // Put the previous source back, unless the library already replaced ours (it reloaded).
      if (getImageGetter() === preview) setImageGetter(previous)
    }
  }, [plan])

  const author = parsed.shared?.authorName ?? null
  const shared = Date.parse(parsed.exportedAt)
  const sharedText = Number.isFinite(shared) ? new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(shared) : null

  return (
    <>
      <p className="kd-label kd-label-accent">{t('import.preview')}</p>
      {author && <p className="kd-import-from">{t('import.from', { name: author })}</p>}
      {sharedText && <p className="kd-file-muted">{t('import.sharedAt', { when: sharedText })}</p>}
      <div className="kd-import-page">
        <PreviewRecipe recipe={plan.recipe} categoryNames={parsed.shared?.categoryNames ?? []} />
      </div>
      {parsed.skipped.length > 0 && <p className="kd-file-muted">{t('import.skipped', { n: parsed.skipped.length })}</p>}
      {plan.unknownCategoryNames.length > 0 && (
        <label className="kd-file-check" htmlFor={checkId}>
          <input
            id={checkId}
            type="checkbox"
            checked={props.createCategories}
            disabled={busy}
            onChange={(event) => props.onCreateCategories(event.target.checked)}
          />
          <span>{t('import.categories', { names: plan.unknownCategoryNames.join(', ') })}</span>
        </label>
      )}
      <div className="kd-choices">
        <button type="button" className="kd-choice kd-choice-primary" disabled={busy} onClick={props.onSave}>
          {t('import.save')}
        </button>
        <button type="button" className="kd-choice" disabled={busy} onClick={props.onCancel}>
          {t('import.cancel')}
        </button>
      </div>
    </>
  )
}

/** The recipe page's look without its actions (no heart, no ratings: nothing here is stored). */
function PreviewRecipe({ recipe, categoryNames }: { recipe: Recipe; categoryNames: readonly string[] }) {
  const cover = useImageUrl(recipe.coverImageId)
  const meta = [
    categoryNames.join(', '),
    formatTime(recipe.minutes),
    recipe.servings ? t('recipe.servings', { n: recipe.servings }) : '',
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <article className="kd-recipe">
      {cover && (
        <figure className="kd-photo kd-cover">
          <img className="kd-cover-img" src={cover} alt={t('photo.cover.alt', { title: recipe.title })} />
        </figure>
      )}
      {meta && <p className="kd-label kd-label-accent">{meta}</p>}
      <div className="kd-recipe-titlerow">
        <h2 className="kd-recipe-title">{recipe.title}</h2>
      </div>
      {recipe.tags.length > 0 && (
        <ul className="kd-recipe-tags" aria-label={t('recipe.tags')}>
          {recipe.tags.map((tag) => (
            <li key={tag}>
              <span className="kd-recipe-tag">#{tag}</span>
            </li>
          ))}
        </ul>
      )}
      <IngredientList recipe={recipe} heading={(label) => <h3 className="kd-label">{label}</h3>} />
      {!isEmptyDoc(recipe.content) && (
        <>
          <h3 className="kd-label">{t('recipe.method')}</h3>
          <RichTextView doc={recipe.content} />
        </>
      )}
    </article>
  )
}
