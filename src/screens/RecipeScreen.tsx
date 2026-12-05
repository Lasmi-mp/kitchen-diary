import { t, useLang } from '../i18n'
import { findRecipe } from '../demo/recipes'
import { routeToHash } from '../router/hash'
import { RecipeView } from './RecipeView'

export function RecipeScreen({ id }: { id: string }) {
  useLang()
  const recipe = findRecipe(id)
  return (
    <div>
      <a className="kd-back" href={routeToHash({ name: 'list' })}>
        ← {t('recipe.back')}
      </a>
      {recipe ? <RecipeView recipe={recipe} headingLevel={1} /> : <h1>{t('recipe.notfound')}</h1>}
    </div>
  )
}
