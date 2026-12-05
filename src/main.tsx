import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.tsx'
import { initLang } from './i18n'
import { initTheme } from './theme/apply'
import '@fontsource/caveat/cyrillic-700.css'
import '@fontsource/caveat/latin-700.css'
import '@fontsource/nunito/cyrillic-400.css'
import '@fontsource/nunito/latin-400.css'
import '@fontsource/nunito/cyrillic-700.css'
import '@fontsource/nunito/latin-700.css'
import './theme/base.css'

initTheme()
initLang()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
