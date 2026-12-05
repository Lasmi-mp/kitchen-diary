import { t, useLang, type Lang } from '../i18n'
import { categoryName, loc, type DemoRecipe } from '../demo/recipes'
import './recipe.css'

export function formatTime(minutes: number): string {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (h === 0) return t('time.min', { m })
  if (m === 0) return t('time.hour', { h })
  return t('time.hourmin', { h, m })
}

export function recipeMeta(recipe: DemoRecipe, lang: Lang): string {
  return [
    categoryName(recipe.categoryId, lang),
    formatTime(recipe.minutes),
    t('recipe.servings', { n: recipe.servings }),
  ].join(' · ')
}

/** One recipe written on a notebook page. `headingLevel` 1 on its own screen, 2 inside the list. */
export function RecipeView({ recipe, headingLevel }: { recipe: DemoRecipe; headingLevel: 1 | 2 }) {
  const lang = useLang()
  const Title = headingLevel === 1 ? 'h1' : 'h2'
  const Section = headingLevel === 1 ? 'h2' : 'h3'
  return (
    <article className="kd-recipe">
      <div className="kd-recipe-top">
        <div className="kd-recipe-heading">
          <p className="kd-label kd-label-accent">{recipeMeta(recipe, lang)}</p>
          <Title className="kd-recipe-title">{loc(recipe.title, lang)}</Title>
        </div>
        <p className="kd-photo">{t('recipe.photo')}</p>
      </div>
      <Section className="kd-label">{t('recipe.ingredients')}</Section>
      <ul className="kd-ingredients kd-ruled">
        {recipe.ingredients.map((item) => (
          <li key={item.name[0]}>
            <label className="kd-ingredient">
              <input type="checkbox" />
              <span className="kd-ingredient-name">{loc(item.name, lang)}</span>
              <span className="kd-ingredient-amount">{loc(item.amount, lang)}</span>
            </label>
          </li>
        ))}
      </ul>
      <Section className="kd-label">{t('recipe.method')}</Section>
      <p className="kd-method kd-ruled">{loc(recipe.method, lang)}</p>
    </article>
  )
}
