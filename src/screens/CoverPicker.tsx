import { useEffect, useId, useRef, useState } from 'react'
import { t } from '../i18n'
import { addRecipeImage, collectUnusedImages } from '../data/library'
import { makeThumbnail } from '../data/image-process'
import { useImageUrl } from '../data/image-url'
import { photoErrorText, type PhotoError } from './photo-errors'

export interface Cover {
  coverImageId: string | null
  coverThumb: string | null
}

/** The cover picture of a recipe in the editor: choose, replace, remove. The picture is stored at
    once (for this recipe id, saved or not); the recipe refers to it only once it is saved. */
export function CoverPicker({
  recipeId,
  cover,
  onChange,
  onBusyChange,
}: {
  recipeId: string
  cover: Cover
  onChange(cover: Cover): void
  /** True while a picture is being prepared and stored: the editor holds Save and Cancel. */
  onBusyChange?(busy: boolean): void
}) {
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusyState] = useState(false)
  const [error, setError] = useState<PhotoError | null>(null)
  const alive = useRef(true)
  const onBusyRef = useRef(onBusyChange)
  onBusyRef.current = onBusyChange

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const setBusy = (value: boolean) => {
    setBusyState(value)
    onBusyRef.current?.(value)
  }
  const url = useImageUrl(cover.coverImageId)
  const shown = url ?? (cover.coverImageId ? cover.coverThumb : null)

  const choose = async (file: File | undefined) => {
    if (!file) return
    setBusy(true)
    setError(null)
    try {
      const result = await addRecipeImage(recipeId, file)
      if ('error' in result) {
        if (alive.current) setError(result.error)
        return
      }
      // The list shows the thumbnail before any picture is loaded; without one it shows none.
      const thumb = await makeThumbnail(file).catch(() => null)
      if (!alive.current) {
        // The editor was left meanwhile: nothing will refer to this picture unless a draft does.
        void collectUnusedImages(recipeId).catch(() => {})
        return
      }
      onChange({ coverImageId: result.id, coverThumb: thumb })
    } finally {
      if (alive.current) {
        setBusy(false)
        if (input.current) input.current.value = ''
      }
    }
  }

  return (
    <div className="kd-field kd-cover-field" role="group" aria-labelledby={`${id}-label`}>
      <p className="kd-label" id={`${id}-label`}>
        {t('photo.cover')}
      </p>
      <div className="kd-cover-edit">
        {shown ? (
          <img className="kd-cover-preview" src={shown} alt="" />
        ) : (
          <p className="kd-cover-empty">{cover.coverImageId ? t('photo.missing') : t('photo.cover.none')}</p>
        )}
        <div className="kd-cover-actions">
          <input
            ref={input}
            id={`${id}-file`}
            className="kd-cover-file"
            type="file"
            accept="image/*"
            tabIndex={-1}
            aria-label={t('photo.cover.add')}
            onChange={(event) => void choose(event.target.files?.[0])}
          />
          <button type="button" className="kd-add" disabled={busy} aria-busy={busy || undefined} onClick={() => input.current?.click()}>
            {cover.coverImageId ? t('photo.cover.replace') : t('photo.cover.add')}
          </button>
          {cover.coverImageId && (
            <button
              type="button"
              className="kd-cover-remove"
              disabled={busy}
              onClick={() => {
                setError(null)
                onChange({ coverImageId: null, coverThumb: null })
              }}
            >
              {t('photo.cover.remove')}
            </button>
          )}
        </div>
      </div>
      <div aria-live="polite">
        {busy && <p className="kd-cover-busy">{t('photo.adding')}</p>}
        {error && (
          <p className="kd-error" role="alert">
            {photoErrorText(error)}
          </p>
        )}
      </div>
    </div>
  )
}
