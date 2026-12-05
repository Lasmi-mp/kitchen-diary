import { useEffect, useRef, useState } from 'react'
import { t, useLang } from '../i18n'
import { routeToHash } from '../router/hash'
import './file-drop.css'

const hasFiles = (event: DragEvent): boolean => Array.from(event.dataTransfer?.types ?? []).includes('Files')
const isKdiary = (file: File): boolean => /\.kdiary$/i.test(file.name)

type Note = { kind: 'reading' } | { kind: 'message'; text: string } | null

/**
 * Dropping a `.kdiary` file anywhere on the window (architecture §10): a shared recipe opens in
 * the import preview; a backup leads to Settings, where restoring starts with its own preview.
 * Nothing is ever written by the drop itself. Other files are left to whoever wants them (the
 * editor takes pictures) and never make the browser leave the page.
 */
export function FileDrop({ onRecipeFile }: { onRecipeFile: () => void }) {
  useLang()
  const [over, setOver] = useState(false)
  const [note, setNote] = useState<Note>(null)
  const depth = useRef(0)

  useEffect(() => {
    const onEnter = (event: DragEvent) => {
      if (!hasFiles(event)) return
      depth.current += 1
      setOver(true)
    }
    const onLeave = (event: DragEvent) => {
      if (!hasFiles(event)) return
      depth.current = Math.max(0, depth.current - 1)
      if (depth.current === 0) setOver(false)
    }
    const onOver = (event: DragEvent) => {
      // Allow the drop: otherwise the browser opens the file instead of the diary.
      if (hasFiles(event)) event.preventDefault()
    }
    const onDrop = (event: DragEvent) => {
      depth.current = 0
      setOver(false)
      if (!hasFiles(event)) return
      const file = Array.from(event.dataTransfer?.files ?? []).find(isKdiary)
      // A picture dropped on the editor is the editor's (it has already taken it).
      if (!file) {
        if (!event.defaultPrevented) event.preventDefault()
        return
      }
      event.preventDefault()
      setNote({ kind: 'reading' })
      // The file format code loads only now, when a file has really been dropped.
      void (async () => {
        let describe: (failure: unknown) => string = () => t('drop.failed')
        try {
          const backup = await import('../data/backup')
          describe = backup.describeError
          const parsed = await backup.openKdiaryFile(file)
          if (parsed.kind === 'recipe') {
            backup.setPendingImport(parsed)
            setNote(null)
            window.location.hash = routeToHash({ name: 'import' })
            onRecipeFile()
          } else {
            window.location.hash = routeToHash({ name: 'settings' })
            setNote({ kind: 'message', text: t('drop.backup') })
          }
        } catch (failure) {
          setNote({ kind: 'message', text: describe(failure) })
        }
      })()
    }
    window.addEventListener('dragenter', onEnter)
    window.addEventListener('dragleave', onLeave)
    window.addEventListener('dragover', onOver)
    window.addEventListener('drop', onDrop)
    return () => {
      window.removeEventListener('dragenter', onEnter)
      window.removeEventListener('dragleave', onLeave)
      window.removeEventListener('dragover', onOver)
      window.removeEventListener('drop', onDrop)
    }
  }, [onRecipeFile])

  return (
    <>
      {over && (
        <div className="kd-drop-veil" aria-hidden="true">
          <p className="kd-drop-veil-text">{t('drop.hint')}</p>
        </div>
      )}
      {note && (
        <div className="kd-drop-note" role="status">
          <p className="kd-drop-note-text">{note.kind === 'reading' ? t('drop.reading') : note.text}</p>
          {note.kind === 'message' && (
            <button type="button" className="kd-drop-note-close" onClick={() => setNote(null)}>
              {t('drop.close')}
            </button>
          )}
        </div>
      )}
    </>
  )
}
