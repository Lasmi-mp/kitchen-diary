import { useState } from 'react'
import { emulatedUserName } from '../auth'
import { readSignInNotice } from '../auth/google'
import { t, useLang } from '../i18n'
import type { StringKey } from '../i18n/strings'
import {
  signIn, signOut, switchAccount, syncNow, useAuthState, useSyncAvailable, useSyncStatus,
} from '../sync/app-sync'
import type { SyncStatus } from '../sync/engine'
import './sync.css'

/**
 * What to call the state on screen. The engine says "synced" whenever nothing is wrong, also in
 * the seconds before a run starts; with changes still unsent, or before the very first run, the
 * honest word is "waiting".
 */
export function shownState(status: SyncStatus): SyncStatus['state'] | 'waiting' {
  return status.state === 'synced' && (status.pending > 0 || status.lastSyncedAt === null) ? 'waiting' : status.state
}

function stateLabel(status: SyncStatus): string {
  return t(`sync.state.${shownState(status)}` as StringKey)
}

function explanation(status: SyncStatus): string | null {
  if (status.message === 'restoring-remote') return t('sync.explain.restoring')
  if (status.message === 'rate-limited') return t('sync.explain.rate')
  switch (status.state) {
    case 'local-only': return t('sync.explain.local')
    case 'offline': return t('sync.explain.offline')
    case 'needs-refresh': return t('sync.explain.refresh')
    case 'error': return t('sync.explain.error')
    default: return null
  }
}

/** A small dot with words: where the diary is right now (architecture §5 "Індикатор"). */
export function SyncBadge({ status, compact = false }: { status: SyncStatus; compact?: boolean }) {
  return (
    <span className="kd-sync-badge" data-state={shownState(status) === 'waiting' ? 'syncing' : status.state}>
      <span className="kd-sync-dot" aria-hidden="true" />
      {compact ? t(`sync.short.${shownState(status)}` as StringKey) : stateLabel(status)}
      {!compact && status.state === 'syncing' && status.progress && status.progress.total > 0 && (
        <span className="kd-sync-progress">
          {' '}
          {t('sync.progress', { done: status.progress.done, total: status.progress.total })}
        </span>
      )}
    </span>
  )
}

/** The compact indicator for the header: shown only when this build can sync at all. */
export function SyncIndicator({ href, place }: { href: string; place: 'head' | 'nav' }) {
  useLang()
  const available = useSyncAvailable()
  const status = useSyncStatus()
  if (!available) return null
  return (
    <a
      className={`kd-sync-indicator kd-sync-indicator-${place}`}
      href={href}
      aria-label={t('sync.indicator', { state: stateLabel(status) })}
    >
      <SyncBadge status={status} compact />
    </a>
  )
}

/** The block on the settings screen: state, sign in/out, sync now, the account-switch question. */
export function SyncPanel() {
  const lang = useLang()
  const available = useSyncAvailable()
  const status = useSyncStatus()
  const auth = useAuthState()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  // Why the last trip to Google did not end in a sign-in (it comes back by reloading the page).
  const [notice] = useState(readSignInNotice)
  if (!available) return null

  // A refused or closed sign-in window, a storage error: say so instead of staying silent.
  const run = (action: () => Promise<void>) => {
    setBusy(true)
    setFailed(false)
    action()
      .catch(() => setFailed(true))
      .finally(() => setBusy(false))
  }
  const emuName = emulatedUserName(window.location)
  const signedIn = auth.status === 'signed-in'
  const needsRefresh = auth.status === 'needs-refresh'
  const conflict = status.state === 'account-conflict' ? status.accountConflict : undefined
  const text = explanation(status)
  const when = status.lastSyncedAt === null
    ? t('sync.never')
    : t('sync.last', {
        when: new Intl.DateTimeFormat(lang === 'uk' ? 'uk-UA' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' })
          .format(status.lastSyncedAt),
      })

  return (
    <section className="kd-settings-group" role="group" aria-labelledby="kd-settings-sync">
      <h2 id="kd-settings-sync" className="kd-settings-heading">{t('sync.title')}</h2>
      <p className="kd-sync-line" role="status">
        <SyncBadge status={status} />
        {status.pending > 0 && <span className="kd-sync-muted">{t('sync.pending', { n: status.pending })}</span>}
      </p>
      {auth.user && (signedIn || needsRefresh) && (
        <p className="kd-sync-muted">{t('sync.signedInAs', { name: auth.user.name })} · {when}</p>
      )}
      {emuName !== null && <p className="kd-sync-muted">{t('sync.emu.note', { name: emuName })}</p>}
      {text && <p className="kd-sync-text">{text}</p>}
      {notice && !failed && !signedIn && (
        <p className="kd-sync-text kd-sync-alert" role="alert">{t(`sync.notice.${notice}` as StringKey)}</p>
      )}
      {failed && <p className="kd-sync-text kd-sync-alert" role="alert">{t('sync.action.failed')}</p>}
      {conflict ? (
        <div className="kd-sync-conflict" role="alert">
          <p className="kd-sync-conflict-title">{t('sync.conflict.title')}</p>
          <p className="kd-sync-text">
            {t('sync.conflict.text', { recipes: conflict.recipes, drafts: conflict.drafts, pending: conflict.pending })}
          </p>
          <div className="kd-choices">
            <button type="button" className="kd-choice" disabled={busy} onClick={() => run(signOut)}>
              {t('sync.conflict.cancel')}
            </button>
            <button type="button" className="kd-choice kd-choice-danger" disabled={busy} onClick={() => run(switchAccount)}>
              {t('sync.conflict.switch')}
            </button>
          </div>
        </div>
      ) : (
        <div className="kd-choices">
          {!signedIn && (
            <button type="button" className="kd-choice" disabled={busy} onClick={() => run(signIn)}>
              {needsRefresh ? t('sync.signInAgain') : t('sync.signIn')}
            </button>
          )}
          {signedIn && (
            <button type="button" className="kd-choice" disabled={busy || status.state === 'syncing'} onClick={() => run(syncNow)}>
              {t('sync.now')}
            </button>
          )}
          {(signedIn || needsRefresh) && (
            <button type="button" className="kd-choice" disabled={busy} onClick={() => run(signOut)}>
              {t('sync.signOut')}
            </button>
          )}
        </div>
      )}
    </section>
  )
}
