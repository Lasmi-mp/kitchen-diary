import { useState } from 'react'
import { t, useLang } from '../i18n'
import { routeToHash } from '../router/hash'
import './whats-new.css'

const SEEN_KEY = 'kd.tourSeen'
/** Raise when the card should be shown again after a release with new things in it. */
const TOUR_VERSION = '1'

function seen(): boolean {
  try {
    return localStorage.getItem(SEEN_KEY) === TOUR_VERSION
  } catch {
    return true
  }
}

/** A note on the contents page, shown until dismissed: what the diary can do and where it is.
    Without it an update looks like nothing changed, most of all while the diary is empty.
    Folded to one line when there are recipes (`open` on the empty diary). */
export function WhatsNew({ open = false }: { open?: boolean }) {
  useLang()
  const [hidden, setHidden] = useState(seen)
  if (hidden) return null
  const dismiss = () => {
    try {
      localStorage.setItem(SEEN_KEY, TOUR_VERSION)
    } catch {
      // Private mode: the card simply comes back next time.
    }
    setHidden(true)
  }
  return (
    <details className="kd-tour" open={open}>
      <summary className="kd-tour-title">{t('tour.title')}</summary>
      <ul className="kd-tour-list">
        <li>{t('tour.recipe')}</li>
        <li>{t('tour.cooking')}</li>
        <li>
          {t('tour.find')}{' '}
          <a href={routeToHash({ name: 'fridge' })}>{t('tour.find.link')}</a>
        </li>
        <li>
          {t('tour.categories')}{' '}
          <a href={routeToHash({ name: 'categories' })}>{t('tour.categories.link')}</a>
        </li>
        <li>
          {t('tour.backup')}{' '}
          <a href={routeToHash({ name: 'settings' })}>{t('tour.backup.link')}</a>
        </li>
        <li>
          {t('tour.share')}{' '}
          <a href={routeToHash({ name: 'import' })}>{t('tour.share.link')}</a>
        </li>
      </ul>
      <button type="button" className="kd-tour-close" onClick={dismiss}>
        {t('tour.close')}
      </button>
    </details>
  )
}
