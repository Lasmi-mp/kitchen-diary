import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.tsx'
import { handleSignInLaunch } from './auth'
import { initLibrary } from './data/library'
import { initLang } from './i18n'
import { initTheme } from './theme/apply'
import { StorageGate } from './screens/StorageGate'
import { startSync, useSyncLifecycle } from './sync/app-sync'
import '@fontsource/caveat/cyrillic-700.css'
import '@fontsource/caveat/latin-700.css'
import '@fontsource/nunito/cyrillic-400.css'
import '@fontsource/nunito/latin-400.css'
import '@fontsource/nunito/cyrillic-700.css'
import '@fontsource/nunito/latin-700.css'
import './theme/base.css'
import { startAutoUpdate } from './pwa/auto-update'

initTheme()
initLang()

// initLibrary() never rejects and never waits longer than a few seconds: the app renders once the
// diary is loaded, or StorageGate explains why it cannot be (another tab, an unreadable database)
// and switches to the app by itself when the database becomes free.
function Root() {
  useSyncLifecycle()
  return (
    <StorageGate>
      <App />
    </StorageGate>
  )
}

// A sign-in comes back through the address; that is settled before anything reads the address.
// When the page is leaving for Google's half-second renewal, there is nothing to draw.
// Not under the dev server: it has no service worker file to register.
if (import.meta.env.PROD) startAutoUpdate()

void handleSignInLaunch().then((leaving) => {
  if (leaving) return
  void initLibrary().then(() => {
    startSync()
    createRoot(document.getElementById('root')!).render(
      <StrictMode>
        <Root />
      </StrictMode>,
    )
  })
})
