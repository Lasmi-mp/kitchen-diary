import { t, useLang } from '../i18n'
import { useLibrary } from '../data/library'
import { routeToHash } from '../router/hash'
import { RecipeView } from './RecipeView'

export function RecipeScreen({ id }: { id: string }) {
  useLang()
  const recipe = useLibrary().recipes.find((item) => item.id === id)
  return (
    <div>
      <p className="kd-recipe-bar">
        <a className="kd-back" href={routeToHash({ name: 'list' })}>
          ← {t('recipe.back')}
        </a>
        {recipe && (
          <a className="kd-back" href={routeToHash({ name: 'edit', id })}>
            {t('recipe.edit')}
          </a>
        )}
      </p>
      {recipe ? <RecipeView recipe={recipe} headingLevel={1} /> : <h1>{t('recipe.notfound')}</h1>}
    </div>
  )
}
