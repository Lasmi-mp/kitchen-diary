import { t, useLang } from '../i18n'

export function RecipeScreen(_props: { id: string }) {
  useLang()
  return <h1>{t('screen.recipe.title')}</h1>
}
