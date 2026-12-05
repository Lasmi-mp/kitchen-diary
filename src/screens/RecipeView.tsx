import { t, useLang } from '../i18n'
import type { StringKey } from '../i18n/strings'
import { categoryName, patchRecipe, type Ingredient, type Recipe } from '../data/library'
import { FavoriteButton } from '../ui/FavoriteButton'
import { RatingInput } from '../ui/Rating'
import './recipe.css'

export function formatTime(minutes: number | null): string {
  if (!minutes) return ''
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (h === 0) return t('time.min', { m })
  if (m === 0) return t('time.hour', { h })
  return t('time.hourmin', { h, m })
}

export function formatAmount(item: Ingredient): string {
  const unit = t(`unit.${item.unit}` as StringKey)
  return item.amount === null ? unit : `${item.amount} ${unit}`
}

export function recipeMeta(recipe: Recipe): string {
  return [
    categoryName(recipe.categoryId),
    formatTime(recipe.minutes),
    recipe.servings ? t('recipe.servings', { n: recipe.servings }) : '',
  ]
    .filter(Boolean)
    .join(' · ')
}

/** One recipe written on a notebook page. `headingLevel` 1 on its own screen, 2 inside the list. */
export function RecipeView({ recipe, headingLevel }: { recipe: Recipe; headingLevel: 1 | 2 }) {
  useLang()
  const Title = headingLevel === 1 ? 'h1' : 'h2'
  const Section = headingLevel === 1 ? 'h2' : 'h3'
  const meta = recipeMeta(recipe)
  return (
    <article className="kd-recipe">
      {meta && <p className="kd-label kd-label-accent">{meta}</p>}
      <div className="kd-recipe-titlerow">
        <Title className="kd-recipe-title">{recipe.title}</Title>
        <FavoriteButton id={recipe.id} favorite={recipe.favorite} size={32} className="kd-recipe-heart" />
      </div>
      <div className="kd-ratings kd-ruled">
        <RatingInput
          kind="difficulty"
          value={recipe.difficulty}
          onChange={(difficulty) => patchRecipe(recipe.id, { difficulty })}
        />
        <RatingInput kind="taste" value={recipe.taste} onChange={(taste) => patchRecipe(recipe.id, { taste })} />
      </div>
      {recipe.ingredients.length > 0 && (
        <>
          <Section className="kd-label">{t('recipe.ingredients')}</Section>
          <ul className="kd-ingredients kd-ruled">
            {recipe.ingredients.map((item, index) => (
              <li key={index}>
                <label className="kd-ingredient">
                  <input type="checkbox" />
                  <span className="kd-ingredient-name">{item.name}</span>
                  <span className="kd-ingredient-amount">{formatAmount(item)}</span>
                </label>
              </li>
            ))}
          </ul>
        </>
      )}
      {recipe.method && (
        <>
          <Section className="kd-label">{t('recipe.method')}</Section>
          <p className="kd-method kd-ruled">{recipe.method}</p>
        </>
      )}
    </article>
  )
}
