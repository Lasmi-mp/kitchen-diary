import { lazy, Suspense } from 'react'
import { t, useLang, setLang, type Lang } from '../i18n'
import { THEME_IDS } from '../theme/themes'
import { setThemeId, useThemeId } from '../theme/apply'
import { useTrash } from '../data/library'
import { routeToHash } from '../router/hash'
import { SyncPanel } from '../ui/SyncPanel'
import { NUTRITION_SOURCE } from '../data/nutrition'
import './settings.css'

// Brings the file format code (zip, validation) with it, so it loads with this screen only.
const BackupPanel = lazy(() => import('./BackupPanel').then((m) => ({ default: m.BackupPanel })))

const LANGS: readonly Lang[] = ['en', 'uk']

export function SettingsScreen() {
  const lang = useLang()
  const themeId = useThemeId()
  const trash = useTrash()
  return (
    <div className="kd-settings">
      <h1>{t('screen.settings.title')}</h1>
      <section className="kd-settings-group" role="group" aria-labelledby="kd-settings-language">
        <h2 id="kd-settings-language" className="kd-settings-heading">{t('settings.language')}</h2>
        <div className="kd-choices">
          {LANGS.map((code) => (
            <button
              key={code}
              type="button"
              className="kd-choice"
              aria-pressed={lang === code}
              onClick={() => setLang(code)}
            >
              {t(code === 'en' ? 'lang.en' : 'lang.uk')}
            </button>
          ))}
        </div>
      </section>
      <section className="kd-settings-group" role="group" aria-labelledby="kd-settings-theme">
        <h2 id="kd-settings-theme" className="kd-settings-heading">{t('settings.theme')}</h2>
        <div className="kd-choices">
          {THEME_IDS.map((id) => (
            <button
              key={id}
              type="button"
              className="kd-choice"
              aria-pressed={themeId === id}
              onClick={() => setThemeId(id)}
            >
              {t(`theme.${id}`)}
            </button>
          ))}
        </div>
      </section>
      <SyncPanel />
      <Suspense fallback={<div aria-busy="true" />}>
        <BackupPanel />
      </Suspense>
      <section className="kd-settings-group" role="group" aria-labelledby="kd-settings-import">
        <h2 id="kd-settings-import" className="kd-settings-heading">{t('import.title')}</h2>
        <p className="kd-settings-note">{t('import.entry.note')}</p>
        <div className="kd-choices">
          <a className="kd-choice kd-choice-link" href={routeToHash({ name: 'import' })}>
            {t('import.entry')}
          </a>
        </div>
      </section>
      <section className="kd-settings-group" role="group" aria-labelledby="kd-settings-trash">
        <h2 id="kd-settings-trash" className="kd-settings-heading">{t('trash.title')}</h2>
        <div className="kd-choices">
          <a className="kd-choice kd-choice-link" href={routeToHash({ name: 'trash' })}>
            {t('settings.trash.open', { n: trash.length })}
          </a>
        </div>
      </section>
      <section className="kd-settings-group kd-settings-desktop" role="group" aria-labelledby="kd-settings-keys">
        <h2 id="kd-settings-keys" className="kd-settings-heading">{t('shortcuts.title')}</h2>
        <p className="kd-settings-note">{t('shortcuts.text')}</p>
      </section>
      <section className="kd-settings-group" role="group" aria-labelledby="kd-settings-about">
        <h2 id="kd-settings-about" className="kd-settings-heading">{t('settings.about')}</h2>
        <p className="kd-settings-note">
          {lang === 'uk' ? NUTRITION_SOURCE.creditUk : NUTRITION_SOURCE.creditEn}{' '}
          <a href={NUTRITION_SOURCE.url} target="_blank" rel="noopener noreferrer">
            {t('settings.about.source')}
          </a>
        </p>
      </section>
    </div>
  )
}
