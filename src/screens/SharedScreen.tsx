import { t, useLang } from '../i18n'
import { routeToHash } from '../router/hash'
import './settings.css'

/** `#/s/{id}`: links are not part of this release. The address stays harmless: it loads nothing
    and points to opening the recipe as a file instead. */
export function SharedScreen(_props: { id: string }) {
  useLang()
  return (
    <div className="kd-settings">
      <h1>{t('screen.shared.title')}</h1>
      <p>{t('shared.unavailable')}</p>
      <div className="kd-choices">
        <a className="kd-choice kd-choice-link" href={routeToHash({ name: 'import' })}>
          {t('shared.openFile')}
        </a>
      </div>
    </div>
  )
}
