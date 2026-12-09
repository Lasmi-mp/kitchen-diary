import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { t, useLang } from '../i18n'
import type { Recipe } from '../data/model'
import {
  AUTHOR_MAX,
  buildRecipeFile,
  describeError,
  handOverFile,
  readShareAuthor,
  recipeLink,
  recipePhotoFiles,
  recipeText,
  writeShareAuthor,
  type BuiltFile,
  type HandOver,
} from '../data/backup'
import { MAX_LINK_LENGTH, type RecipeLink } from '../data/kdiary'
import './settings.css'
import './import.css'
import './share.css'

// "Share" on a recipe (architecture §8.3): as a .kdiary file (share sheet or download), as
// plain text (share sheet, else the clipboard, else a text box to copy from) or as a link that
// carries the recipe itself, without photos (copied to the clipboard and offered to the share
// sheet, else a box to copy from; a recipe too long for a link is sent to the file). The panel opens under the button, in the page's flow, so it never
// sticks out of a narrow screen; focus moves in, Escape closes it and focus goes back.
//
// Photos cannot travel inside a text or a link, but a share sheet can hand them over beside it:
// where the browser shares files, the recipe's photos go along as an album (they are read when
// the panel opens, so the tap that shares has nothing to wait for). The text or link is copied
// first, because some messengers keep only the pictures of such a message.

type Note = { kind: 'ok' | 'error'; text: string } | null

const nextFrame = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

const errorName = (error: unknown) => (error instanceof Error || error instanceof DOMException ? error.name : '')

type ShareNavigator = Navigator & { canShare?: (data: ShareData) => boolean }

export function ShareMenu({ recipe }: { recipe: Recipe }) {
  useLang()
  const [open, setOpen] = useState(false)
  const [author, setAuthor] = useState(readShareAuthor)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<Note>(null)
  const [ready, setReady] = useState<BuiltFile | null>(null)
  const [manualText, setManualText] = useState<string | null>(null)
  const [manualLink, setManualLink] = useState<string | null>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const firstField = useRef<HTMLInputElement>(null)
  const textBox = useRef<HTMLTextAreaElement>(null)
  const linkBox = useRef<HTMLTextAreaElement>(null)
  const readyButton = useRef<HTMLButtonElement>(null)
  const handing = useRef(false)
  // The recipe's photos, ready for the share sheet; empty where files cannot be shared.
  const [photos, setPhotos] = useState<File[]>([])
  const [withPhotos, setWithPhotos] = useState(true)
  const photosId = useId()
  const panelId = useId()
  const titleId = useId()
  const authorId = useId()
  const textId = useId()
  const linkId = useId()

  useEffect(() => {
    if (open) firstField.current?.focus()
  }, [open])

  useEffect(() => {
    if (!open) return
    const nav = navigator as ShareNavigator
    if (typeof nav.share !== 'function' || typeof nav.canShare !== 'function') return
    let alive = true
    void recipePhotoFiles(recipe)
      .then((files) => {
        // Only what this browser's share sheet takes: asked with the files themselves.
        if (alive && files.length > 0 && nav.canShare?.({ files })) setPhotos(files)
      })
      .catch(() => {})
    return () => {
      alive = false
      setPhotos([])
    }
  }, [open, recipe])

  // "Tap again": the buttons that need the tap get the focus, so the state is announced.
  useEffect(() => {
    if (ready) readyButton.current?.focus()
  }, [ready])

  // The fallback box comes with its text selected: one "copy" away.
  useEffect(() => {
    if (manualText !== null) textBox.current?.focus()
  }, [manualText])

  useEffect(() => {
    if (manualLink !== null) linkBox.current?.focus()
  }, [manualLink])

  const reset = () => {
    setNote(null)
    setReady(null)
    setManualText(null)
    setManualLink(null)
  }

  const close = () => {
    setOpen(false)
    reset()
    trigger.current?.focus()
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      close()
    }
  }

  const fileNote = (outcome: HandOver, built: BuiltFile): Note => {
    if (outcome === 'shared') return { kind: 'ok', text: t('share.file.shared') }
    if (outcome === 'downloaded') return { kind: 'ok', text: t('share.file.downloaded', { name: built.name }) }
    return null
  }

  const handOver = async (built: BuiltFile, download: boolean) => {
    // A second tap while a sheet or download is under way would start a second one.
    if (handing.current) return
    handing.current = true
    setBusy(true)
    try {
      const outcome = await handOverFile(built.bytes, built.name, { download })
      if (outcome === 'blocked') {
        setReady(built)
        return
      }
      setReady(null)
      setNote(fileNote(outcome, built))
    } catch (error) {
      setReady(null)
      setNote({ kind: 'error', text: t('share.file.error', { reason: describeError(error) }) })
    } finally {
      handing.current = false
      setBusy(false)
    }
  }

  const sendFile = async () => {
    if (handing.current) return
    reset()
    writeShareAuthor(author)
    setBusy(true)
    await nextFrame()
    let built: BuiltFile
    try {
      built = await buildRecipeFile(recipe, author)
    } catch (error) {
      setNote({ kind: 'error', text: t('share.file.error', { reason: describeError(error) }) })
      setBusy(false)
      return
    }
    await handOver(built, false)
  }

  const sendText = async () => {
    reset()
    const text = recipeText(recipe)
    const nav = navigator as ShareNavigator
    if (withPhotos && photos.length > 0 && typeof nav.share === 'function' && nav.canShare?.({ title: recipe.title, text, files: photos })) {
      // Copied first: a messenger that keeps only the pictures still leaves the text to paste.
      const copied = await navigator.clipboard?.writeText(text).then(
        () => true,
        () => false,
      )
      try {
        await nav.share({ title: recipe.title, text, files: photos })
        setNote({ kind: 'ok', text: t(copied ? 'share.text.sharedPhotosCopied' : 'share.text.sharedPhotos', { n: photos.length }) })
        return
      } catch (error) {
        if (errorName(error) === 'AbortError') return
        // Refused with the photos: the text alone goes the usual way below.
      }
    }
    if (typeof nav.share === 'function' && (nav.canShare?.({ title: recipe.title, text }) ?? true)) {
      try {
        await nav.share({ title: recipe.title, text })
        setNote({ kind: 'ok', text: t('share.text.shared') })
        return
      } catch (error) {
        if (errorName(error) === 'AbortError') return
        // Refused for another reason (no fresh tap, say): the clipboard still works.
      }
    }
    try {
      await navigator.clipboard.writeText(text)
      setNote({ kind: 'ok', text: t('share.text.copied') })
      return
    } catch {
      // No clipboard (an older browser, a page without permission): a box to copy from.
    }
    setManualText(text)
  }

  const sendLink = async () => {
    reset()
    writeShareAuthor(author)
    let link: RecipeLink
    try {
      link = recipeLink(recipe, author)
    } catch (error) {
      setNote({ kind: 'error', text: t('share.link.error', { reason: describeError(error) }) })
      return
    }
    if (!link.ok) {
      setNote({ kind: 'error', text: t('share.link.tooLong', { n: link.length, max: MAX_LINK_LENGTH }) })
      return
    }
    const { url } = link
    // The clipboard first: whatever the share sheet does, the link is ready to paste.
    let copied = false
    try {
      await navigator.clipboard.writeText(url)
      copied = true
    } catch {
      // No clipboard (an older browser, a page without permission).
    }
    const nav = navigator as ShareNavigator
    // With photos the link goes as the text of the message: targets that take files drop `url`.
    if (withPhotos && photos.length > 0 && typeof nav.share === 'function' && nav.canShare?.({ title: recipe.title, text: url, files: photos })) {
      try {
        await nav.share({ title: recipe.title, text: url, files: photos })
        setNote({ kind: 'ok', text: t(copied ? 'share.link.sharedPhotosCopied' : 'share.link.sharedPhotos', { n: photos.length }) })
        return
      } catch (error) {
        if (errorName(error) === 'AbortError' && !copied) return
        // Closed or refused with the photos: the link alone goes the usual way below.
        if (errorName(error) === 'AbortError') {
          setNote({ kind: 'ok', text: t('share.link.copied') })
          return
        }
      }
    }
    if (typeof nav.share === 'function' && (nav.canShare?.({ title: recipe.title, url }) ?? true)) {
      try {
        await nav.share({ title: recipe.title, url })
        setNote({ kind: 'ok', text: t('share.link.shared') })
        return
      } catch (error) {
        if (errorName(error) === 'AbortError' && !copied) return
        // Closed or refused: the clipboard (or the box below) still has it.
      }
    }
    if (copied) setNote({ kind: 'ok', text: t('share.link.copied') })
    else setManualLink(url)
  }

  const canShareFiles = typeof navigator.share === 'function' && typeof (navigator as ShareNavigator).canShare === 'function'

  return (
    <div className="kd-share">
      <button
        ref={trigger}
        type="button"
        className="kd-choice"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        aria-haspopup="dialog"
        onClick={() => (open ? close() : setOpen(true))}
      >
        {t('share.button')}
      </button>
      {open && (
        <div
          ref={panel}
          id={panelId}
          className="kd-share-panel"
          role="dialog"
          aria-modal="false"
          aria-labelledby={titleId}
          onKeyDown={onKeyDown}
        >
          <div className="kd-share-head">
            <h2 id={titleId} className="kd-share-title">
              {t('share.title')}
            </h2>
            <button type="button" className="kd-share-close" aria-label={t('share.close')} onClick={close}>
              <span aria-hidden="true">×</span>
            </button>
          </div>
          <p className="kd-file-muted">{t('share.contains')}</p>
          {/* The name goes with a file and with a link alike. */}
          <div className="kd-share-way">
            <label className="kd-share-label" htmlFor={authorId}>
              {t('share.author')}
            </label>
            <input
              ref={firstField}
              id={authorId}
              className="kd-share-input"
              type="text"
              autoComplete="name"
              maxLength={AUTHOR_MAX}
              value={author}
              onChange={(event) => setAuthor(event.target.value)}
              onBlur={() => writeShareAuthor(author)}
            />
          </div>

          <section className="kd-share-way" aria-labelledby={`${titleId}-file`}>
            <h3 id={`${titleId}-file`} className="kd-settings-heading">
              {t('share.file')}
            </h3>
            <div className="kd-choices">
              <button type="button" className="kd-choice kd-choice-primary" disabled={busy} onClick={() => void sendFile()}>
                {busy ? t('share.file.building') : t('share.file.send')}
              </button>
            </div>
            {ready && (
              <div className="kd-share-ready">
                <p className="kd-file-text">{t('share.file.ready')}</p>
                <div className="kd-choices">
                  {canShareFiles && (
                    <button
                      ref={readyButton}
                      type="button"
                      className="kd-choice kd-choice-primary"
                      aria-disabled={busy}
                      onClick={() => void handOver(ready, false)}
                    >
                      {t('share.file.share')}
                    </button>
                  )}
                  <button
                    ref={canShareFiles ? undefined : readyButton}
                    type="button"
                    className="kd-choice"
                    aria-disabled={busy}
                    onClick={() => void handOver(ready, true)}
                  >
                    {t('share.file.download')}
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* For the two ways below: the file above carries its photos inside */}
          {photos.length > 0 && (
            <div className="kd-share-way">
              <label className="kd-file-check" htmlFor={photosId}>
                <input id={photosId} type="checkbox" checked={withPhotos} onChange={(event) => setWithPhotos(event.target.checked)} />
                <span>{t('share.photos', { n: photos.length })}</span>
              </label>
              <p className="kd-file-muted">{t('share.photos.note')}</p>
            </div>
          )}

          <section className="kd-share-way" aria-labelledby={`${titleId}-text`}>
            <h3 id={`${titleId}-text`} className="kd-settings-heading">
              {t('share.text')}
            </h3>
            <div className="kd-choices">
              <button type="button" className="kd-choice" onClick={() => void sendText()}>
                {t('share.text.send')}
              </button>
            </div>
            {manualText !== null && (
              <>
                <p className="kd-file-text" id={`${textId}-hint`}>
                  {t('share.text.manual')}
                </p>
                <textarea
                  ref={textBox}
                  id={textId}
                  className="kd-share-text"
                  readOnly
                  rows={8}
                  value={manualText}
                  aria-label={t('share.text.area')}
                  aria-describedby={`${textId}-hint`}
                  onFocus={(event) => event.currentTarget.select()}
                />
              </>
            )}
          </section>

          <section className="kd-share-way" aria-labelledby={`${titleId}-link`}>
            <h3 id={`${titleId}-link`} className="kd-settings-heading">
              {t('share.link')}
            </h3>
            <p className="kd-file-muted" id={`${linkId}-note`}>
              {t('share.link.note')}
            </p>
            <div className="kd-choices">
              <button
                type="button"
                className="kd-choice"
                aria-describedby={`${linkId}-note`}
                onClick={() => void sendLink()}
              >
                {t('share.link.send')}
              </button>
            </div>
            {manualLink !== null && (
              <>
                <p className="kd-file-text" id={`${linkId}-hint`}>
                  {t('share.link.manual')}
                </p>
                <textarea
                  ref={linkBox}
                  id={linkId}
                  className="kd-share-text"
                  readOnly
                  rows={4}
                  value={manualLink}
                  aria-label={t('share.link.area')}
                  aria-describedby={`${linkId}-hint`}
                  onFocus={(event) => event.currentTarget.select()}
                />
              </>
            )}
          </section>

          <div role="status" aria-live="polite">
            {note?.kind === 'ok' && <p className="kd-file-ok">{note.text}</p>}
            {ready && <p className="kd-visually-hidden">{t('share.file.ready')}</p>}
          </div>
          {note?.kind === 'error' && (
            <p className="kd-file-error" role="alert">
              {note.text}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
