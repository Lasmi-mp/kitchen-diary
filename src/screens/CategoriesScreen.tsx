import { t, useLang } from '../i18n'

export function CategoriesScreen() {
  useLang()
  return <h1>{t('screen.categories.title')}</h1>
}
