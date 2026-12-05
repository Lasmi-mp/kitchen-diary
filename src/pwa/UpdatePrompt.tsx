import { useRegisterSW } from 'virtual:pwa-register/react'
import { t, useLang } from '../i18n'
import './update-prompt.css'

export function UpdatePrompt() {
  useLang()
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    // A tab left open for days never reloads: ask for a new version each time it is looked at again.
    onRegisteredSW(_url, registration) {
      if (!registration) return
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') void registration.update().catch(() => {})
      })
    },
  })

  if (!needRefresh) return null

  return (
    <div className="kd-update" role="status">
      <p className="kd-update-text">{t('pwa.update.text')}</p>
      <div className="kd-update-actions">
        <button type="button" className="kd-update-btn kd-update-primary" onClick={() => updateServiceWorker(true)}>
          {t('pwa.update.action')}
        </button>
        <button type="button" className="kd-update-btn" onClick={() => setNeedRefresh(false)}>
          {t('pwa.update.later')}
        </button>
      </div>
    </div>
  )
}
