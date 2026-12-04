import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.tsx'
import { getLang, setLang } from './i18n'
import { applyTheme, getThemeId, resolveTheme } from './theme/apply'
import './theme/base.css'

applyTheme(resolveTheme(getThemeId(), matchMedia('(prefers-color-scheme: dark)').matches))
setLang(getLang())

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
