import { t, useLang } from '../i18n'

export function ListScreen() {
  useLang()
  return <p>{t('screen.list.empty')}</p>
}
