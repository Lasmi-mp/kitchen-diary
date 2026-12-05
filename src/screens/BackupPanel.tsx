import { useEffect, useId, useRef, useState } from 'react'
import { t, useLang } from '../i18n'
import { useLibrary, useSetting, useTrash } from '../data/library'
import {
  applyRestore,
  backupStatus,
  buildBackup,
  deliverBackup,
  describeError,
  openKdiaryFile,
  restorePlans,
  setPendingImport,
  skippedText,
  type BuiltBackup,
  type HandOver,
  type RestorePlans,
  type RestoreResult,
  type SettingsRestore,
  planSettingsRestore,
} from '../data/backup'
import type { ParsedFile, RestoreStrategy } from '../data/kdiary'
import { navigate } from '../router/hash'
import './settings.css'
import './import.css'

// Stage 6 in settings (architecture §8.2): save the whole diary as a file, and restore from one.
// Restoring never writes before the person has seen what the file holds and chosen how recipes
// already here are treated; the merge never deletes anything.

const STRATEGIES: readonly RestoreStrategy[] = ['skip', 'replace-newer', 'copies']
/** How many reasons for left-out items are listed before "…and N more". */
const SKIPPED_SHOWN = 10

type Step =
  | { name: 'idle' }
  | { name: 'saving' }
  | { name: 'ready'; built: BuiltBackup }
  | { name: 'reading' }
  | { name: 'preview'; parsed: ParsedFile; plans: RestorePlans; settings: SettingsRestore['added']; changed?: boolean }
  | { name: 'restoring'; done: number; total: number }
  | { name: 'restored'; result: RestoreResult }

type Note = { kind: 'ok' | 'error' | 'info'; text: string } | null

/** Lets the busy state paint before a call that holds the main thread (zip, inflate). */
const nextFrame = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

const canShareFiles = () => {
  const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean }
  return typeof nav.share === 'function' && typeof nav.canShare === 'function'
}

export function BackupPanel() {
  const lang = useLang()
  const locale = lang === 'uk' ? 'uk-UA' : 'en-GB'
  const library = useLibrary()
  const trash = useTrash()
  const lastBackupAt = useSetting<unknown>('lastBackupAt', null)
  const changes = useSetting<unknown>('recipeChangesSinceBackup', 0)
  const [step, setStep] = useState<Step>({ name: 'idle' })
  const [note, setNote] = useState<Note>(null)
  const [strategy, setStrategy] = useState<RestoreStrategy>('skip')
  const fileInput = useRef<HTMLInputElement>(null)
  const focusTarget = useRef<HTMLHeadingElement>(null)
  const pickButton = useRef<HTMLButtonElement>(null)
  const readyButton = useRef<HTMLButtonElement>(null)
  const handing = useRef(false)
  const headingId = useId()
  const previewId = useId()

  // A new part of the flow takes the focus, so keyboard and screen reader users land on it.
  useEffect(() => {
    if (step.name === 'preview' || step.name === 'restored') focusTarget.current?.focus()
    // "Tap again": the buttons that need the tap get the focus, so the state is announced.
    if (step.name === 'ready') readyButton.current?.focus()
  }, [step])

  /** Back to where the restore started, instead of dropping the focus to the page. */
  const toIdle = (next: Note = null) => {
    setStep({ name: 'idle' })
    setNote(next)
    pickButton.current?.focus()
  }

  const status = backupStatus({ lastBackupAt, recipeChangesSinceBackup: changes }, library.recipes.length + trash.length)
  const formatDate = (value: number) =>
    new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(value)
  const busy = step.name === 'saving' || step.name === 'reading' || step.name === 'restoring'

  const handOverNote = (outcome: HandOver, built: BuiltBackup): Note => {
    if (outcome === 'shared') return { kind: 'ok', text: t('backup.done.shared') }
    if (outcome === 'downloaded') return { kind: 'ok', text: t('backup.done.downloaded', { name: built.name }) }
    if (outcome === 'cancelled') return { kind: 'info', text: t('backup.cancelled') }
    return null
  }

  const deliver = async (built: BuiltBackup, download: boolean) => {
    // A second tap while a sheet or download is under way would start a second one.
    if (handing.current) return
    handing.current = true
    setNote(null)
    try {
      const outcome = await deliverBackup(built, { download })
      if (outcome === 'blocked') {
        setStep({ name: 'ready', built })
        return
      }
      setStep({ name: 'idle' })
      setNote(handOverNote(outcome, built))
    } catch (error) {
      setStep({ name: 'idle' })
      setNote({ kind: 'error', text: t('backup.error', { reason: describeError(error) }) })
    } finally {
      handing.current = false
    }
  }

  const save = async () => {
    setNote(null)
    setStep({ name: 'saving' })
    await nextFrame()
    let built: BuiltBackup
    try {
      built = await buildBackup()
    } catch (error) {
      setStep({ name: 'idle' })
      setNote({ kind: 'error', text: t('backup.error', { reason: describeError(error) }) })
      return
    }
    await deliver(built, false)
  }

  const pick = async (file: File | undefined) => {
    if (fileInput.current) fileInput.current.value = ''
    if (!file) return
    setNote(null)
    setStep({ name: 'reading' })
    await nextFrame()
    try {
      const parsed = await openKdiaryFile(file)
      if (parsed.kind === 'recipe') {
        // One shared recipe: that is the import screen's job, with its own preview.
        setPendingImport(parsed)
        setStep({ name: 'idle' })
        navigate({ name: 'import' })
        return
      }
      const plans = await restorePlans(parsed)
      setStrategy('skip')
      setStep({ name: 'preview', parsed, plans, settings: planSettingsRestore(parsed.settings).added })
    } catch (error) {
      setStep({ name: 'idle' })
      setNote({ kind: 'error', text: t('restore.error', { reason: describeError(error) }) })
    }
  }

  const restore = async (parsed: ParsedFile, shown: RestorePlans, shownSettings: SettingsRestore['added']) => {
    // The diary may have changed since the preview (sync, another tab, an edit): plan again, and
    // when the numbers differ, show them instead of writing something the person did not see.
    let plans: RestorePlans
    try {
      plans = await restorePlans(parsed)
    } catch (error) {
      toIdle({ kind: 'error', text: t('restore.error', { reason: describeError(error) }) })
      return
    }
    const settings = planSettingsRestore(parsed.settings).added
    const same =
      STRATEGIES.every((name) => JSON.stringify(plans[name].summary) === JSON.stringify(shown[name].summary)) &&
      JSON.stringify(settings) === JSON.stringify(shownSettings)
    if (!same) {
      setStep({ name: 'preview', parsed, plans, settings, changed: true })
      return
    }
    const plan = plans[strategy]
    setStep({ name: 'restoring', done: 0, total: plan.images.length })
    pickButton.current?.focus()
    await nextFrame()
    try {
      const result = await applyRestore(plan, {
        settings: parsed.settings,
        onProgress: (done, total) => setStep({ name: 'restoring', done, total }),
      })
      setStep({ name: 'restored', result })
    } catch (error) {
      toIdle({ kind: 'error', text: t('restore.error', { reason: describeError(error) }) })
    }
  }

  return (
    <section className="kd-settings-group" role="group" aria-labelledby={headingId}>
      <h2 id={headingId} className="kd-settings-heading">
        {t('backup.title')}
      </h2>
      <p className="kd-file-text">{t('backup.intro')}</p>
      <p className="kd-file-muted">
        {status.lastBackupAt === null ? t('backup.last.never') : t('backup.last', { when: formatDate(status.lastBackupAt) })}
        {status.lastBackupAt !== null && (
          <>
            <br />
            {t('backup.changes', { n: status.changes })}
          </>
        )}
      </p>
      {status.remind && <p className="kd-file-remind">{t(`backup.remind.${status.remind}`)}</p>}

      <div className="kd-choices">
        <button type="button" className="kd-choice kd-choice-primary" disabled={busy} onClick={() => void save()}>
          {t('backup.save')}
        </button>
        <button
          ref={pickButton}
          type="button"
          className="kd-choice"
          // aria-disabled, not disabled: the focus is parked here while a restore runs.
          aria-disabled={busy || step.name === 'preview'}
          onClick={() => {
            if (!busy && step.name !== 'preview') fileInput.current?.click()
          }}
        >
          {t('restore.pick')}
        </button>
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
      <p className="kd-file-muted">{t('restore.hint')}</p>

      <div role="status" aria-live="polite">
        {step.name === 'saving' && <p className="kd-file-text">{t('backup.saving')}</p>}
        {step.name === 'reading' && <p className="kd-file-text">{t('restore.reading')}</p>}
        {step.name === 'restoring' && (
          <>
            <p className="kd-file-text">
              {step.total > 0 && step.done < step.total
                ? t('restore.progress', { done: step.done, total: step.total })
                : t('restore.writing')}
            </p>
            <progress className="kd-file-progress" max={Math.max(step.total, 1)} value={Math.min(step.done, step.total)} />
          </>
        )}
        {note && note.kind !== 'error' && <p className={note.kind === 'ok' ? 'kd-file-ok' : 'kd-file-text'}>{note.text}</p>}
        {step.name === 'ready' && <p className="kd-file-text">{t('backup.ready')}</p>}
      </div>
      {note?.kind === 'error' && (
        <p className="kd-file-error" role="alert">
          {note.text}
        </p>
      )}

      {step.name === 'ready' && (
        <div className="kd-file-preview">
          <div className="kd-choices">
            {canShareFiles() && (
              <button
                ref={readyButton}
                type="button"
                className="kd-choice kd-choice-primary"
                onClick={() => void deliver(step.built, false)}
              >
                {t('backup.ready.share')}
              </button>
            )}
            <button
              ref={canShareFiles() ? undefined : readyButton}
              type="button"
              className="kd-choice"
              onClick={() => void deliver(step.built, true)}
            >
              {t('backup.ready.download')}
            </button>
          </div>
          {step.built.skippedImages > 0 && <p className="kd-file-muted">{t('backup.skippedImages', { n: step.built.skippedImages })}</p>}
        </div>
      )}

      {step.name === 'preview' && (
        <div className="kd-file-preview" role="region" aria-labelledby={previewId}>
          <h3 id={previewId} ref={focusTarget} tabIndex={-1}>
            {t('restore.preview')}
          </h3>
          {step.changed && (
            <p className="kd-file-remind" role="alert">
              {t('restore.changed')}
            </p>
          )}
          <FileSummary parsed={step.parsed} formatDate={formatDate} />
          <fieldset className="kd-file-strategies">
            <legend>{t('restore.strategy')}</legend>
            {STRATEGIES.map((name) => {
              const { summary } = step.plans[name]
              return (
                <label key={name} className="kd-file-option">
                  <input
                    type="radio"
                    name={`${previewId}-strategy`}
                    value={name}
                    checked={strategy === name}
                    onChange={() => setStrategy(name)}
                  />
                  <span className="kd-file-option-text">
                    <span className="kd-file-option-name">{t(`restore.strategy.${name}`)}</span>
                    <span className="kd-file-option-numbers">{t('restore.numbers', summary)}</span>
                  </span>
                </label>
              )
            })}
          </fieldset>
          {step.parsed.settings && <SettingsLines added={step.settings} />}
          <p className="kd-file-remind">{t('restore.settingsNote')}</p>
          <div className="kd-choices">
            <button type="button" className="kd-choice kd-choice-primary" onClick={() => void restore(step.parsed, step.plans, step.settings)}>
              {t('restore.confirm')}
            </button>
            <button type="button" className="kd-choice" onClick={() => toIdle()}>
              {t('restore.cancel')}
            </button>
          </div>
        </div>
      )}

      {step.name === 'restored' && (
        <div className="kd-file-preview">
          <h3 ref={focusTarget} tabIndex={-1}>
            {t('restore.done')}
          </h3>
          <ul className="kd-file-list">
            <li>{t('restore.done.recipes', { n: step.result.written })}</li>
            <li>{t('restore.done.photos', { n: step.result.images })}</li>
            {step.result.failedImages > 0 && <li>{t('restore.done.failed', { n: step.result.failedImages })}</li>}
          </ul>
          <SettingsLines added={step.result.settings} />
          <div className="kd-choices">
            <button type="button" className="kd-choice" onClick={() => toIdle()}>
              {t('restore.done.ok')}
            </button>
          </div>
        </div>
      )}
    </section>
  )
}

/** Kind, date, version, counts and what was left out of a backup file, in words. */
function FileSummary({ parsed, formatDate }: { parsed: ParsedFile; formatDate: (value: number) => string }) {
  const made = Date.parse(parsed.exportedAt)
  const inTrash = parsed.recipes.filter((recipe) => recipe.deleted).length
  const shown = parsed.skipped.slice(0, SKIPPED_SHOWN)
  return (
    <>
      <p className="kd-file-text">
        <strong>{t('restore.kind.backup')}</strong>
        <br />
        {t('restore.made', { when: Number.isFinite(made) ? formatDate(made) : '?', version: parsed.app.version })}
      </p>
      <ul className="kd-file-list">
        <li>
          {inTrash > 0
            ? t('restore.count.recipesTrash', { n: parsed.recipes.length, trash: inTrash })
            : t('restore.count.recipes', { n: parsed.recipes.length })}
        </li>
        <li>{t('restore.count.photos', { n: parsed.images.length })}</li>
        <li>{t('restore.count.categories', { n: parsed.categories.length })}</li>
      </ul>
      {parsed.skipped.length > 0 && (
        <>
          <p className="kd-file-text">{t('restore.skipped', { n: parsed.skipped.length })}</p>
          <ul className="kd-file-skipped">
            {shown.map((item, index) => (
              <li key={index}>{skippedText(item)}</li>
            ))}
            {parsed.skipped.length > shown.length && (
              <li>{t('restore.skipped.more', { n: parsed.skipped.length - shown.length })}</li>
            )}
          </ul>
        </>
      )}
    </>
  )
}

/** What the settings gain, in words: only the lines with something to add. */
function SettingsLines({ added }: { added: SettingsRestore['added'] }) {
  const lines = [
    added.products > 0 && t('restore.settings.products', { n: added.products }),
    added.have > 0 && t('restore.settings.have', { n: added.have }),
    added.alwaysHave > 0 && t('restore.settings.alwaysHave', { n: added.alwaysHave }),
  ].filter((line): line is string => Boolean(line))
  return (
    <div className="kd-file-settings">
      <p className="kd-file-text">
        <strong>{t('restore.settings')}</strong>
      </p>
      {lines.length > 0 ? (
        <ul className="kd-file-list">
          {lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      ) : (
        <p className="kd-file-muted">{t('restore.settings.none')}</p>
      )}
    </div>
  )
}
