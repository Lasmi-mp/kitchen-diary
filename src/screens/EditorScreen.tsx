import { t, useLang } from '../i18n'

export function EditorScreen(_props: { id?: string }) {
  useLang()
  return <h1>{t('screen.editor.title')}</h1>
}
