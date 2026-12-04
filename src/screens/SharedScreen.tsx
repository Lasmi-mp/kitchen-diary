import { t, useLang } from '../i18n'

export function SharedScreen(_props: { id: string }) {
  useLang()
  return <h1>{t('screen.shared.title')}</h1>
}
