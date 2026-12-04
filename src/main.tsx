import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.tsx'
import { getLang, setLang } from './i18n'
import { initTheme } from './theme/apply'
import './theme/base.css'

initTheme()
setLang(getLang())

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
