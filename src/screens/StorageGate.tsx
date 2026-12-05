import type { ReactNode } from 'react'
import { t, useLang } from '../i18n'
import type { StringKey } from '../i18n/strings'
import { useStorageStatus, type StorageStatus } from '../data/library'
import './storage-gate.css'

const TEXTS: Record<Exclude<StorageStatus, 'ready'>, [title: StringKey, text: StringKey]> = {
  blocked: ['storage.blocked.title', 'storage.blocked.text'],
  broken: ['storage.broken.title', 'storage.broken.text'],
  closed: ['storage.closed.title', 'storage.closed.text'],
}

/** Shows the app only while the diary can really be read and written. Otherwise a notebook page
    says what to do, instead of an empty diary that looks like the real one. */
export function StorageGate({ children, reload = () => location.reload() }: { children: ReactNode; reload?: () => void }) {
  useLang()
  const status = useStorageStatus()
  if (status === 'ready') return <>{children}</>
  const [title, text] = TEXTS[status]
  return (
    <main className="kd-gate">
      <section className="kd-gate-page" role="alert" aria-labelledby="kd-gate-title">
        <p className="kd-gate-brand">{t('app.name')}</p>
        <h1 id="kd-gate-title" className="kd-gate-title">
          {t(title)}
        </h1>
        <p className="kd-gate-text">{t(text)}</p>
        <button type="button" className="kd-gate-reload" onClick={reload}>
          {t('storage.reload')}
        </button>
      </section>
    </main>
  )
}
