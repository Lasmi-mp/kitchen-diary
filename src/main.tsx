import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.tsx'
import { initLibrary } from './data/library'
import { initLang } from './i18n'
import { initTheme } from './theme/apply'
import { StorageGate } from './screens/StorageGate'
import '@fontsource/caveat/cyrillic-700.css'
import '@fontsource/caveat/latin-700.css'
import '@fontsource/nunito/cyrillic-400.css'
import '@fontsource/nunito/latin-400.css'
import '@fontsource/nunito/cyrillic-700.css'
import '@fontsource/nunito/latin-700.css'
import './theme/base.css'

initTheme()
initLang()

// initLibrary() never rejects and never waits longer than a few seconds: the app renders once the
// diary is loaded, or StorageGate explains why it cannot be (another tab, an unreadable database)
// and switches to the app by itself when the database becomes free.
void initLibrary().then(() => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <StorageGate>
        <App />
      </StorageGate>
    </StrictMode>,
  )
})
