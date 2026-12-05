import type { ReactNode } from 'react'
import { useLang, t } from '../i18n'
import { routeToHash, type Route } from '../router/hash'
import { SyncIndicator } from '../ui/SyncPanel'
import { NAV_ITEMS } from './nav-items'
import './shell.css'

/** The trash is reached from Settings and the fridge from the contents, so their sections stay marked. */
const SECTION_OF: Partial<Record<Route['name'], Route['name']>> = { trash: 'settings', fridge: 'list' }

export function Shell({ route, children }: { route: Route; children: ReactNode }) {
  useLang()
  const section = SECTION_OF[route.name] ?? route.name
  const settingsHref = routeToHash({ name: 'settings' })
  return (
    <div className="kd-shell" data-editing={route.name === 'new' || route.name === 'edit' ? 'true' : undefined}>
      <header className="kd-head">
        <p className="kd-brand">{t('app.name')}</p>
        <SyncIndicator href={settingsHref} place="head" />
      </header>
      <nav className="kd-nav" aria-label={t('nav.label')}>
        <ul className="kd-nav-list">
          {NAV_ITEMS.map((item) => (
            <li key={item.route.name}>
              <a
                className="kd-nav-link"
                href={routeToHash(item.route)}
                aria-current={item.route.name === section ? 'page' : undefined}
              >
                <span className="kd-nav-icon" dangerouslySetInnerHTML={{ __html: item.icon }} />
                <span className="kd-nav-label">{t(item.labelKey)}</span>
              </a>
            </li>
          ))}
        </ul>
        <SyncIndicator href={settingsHref} place="nav" />
        <a className="kd-new" href={routeToHash({ name: 'new' })}>
          <span className="kd-new-plus" aria-hidden="true">+</span>
          <span className="kd-new-label">{t('nav.new')}</span>
        </a>
      </nav>
      <main className="kd-main">
        <div className="kd-content">{children}</div>
      </main>
    </div>
  )
}
