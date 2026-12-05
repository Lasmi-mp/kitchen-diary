import { t, useLang } from '../i18n'
import { categoryName, patchRecipe, type Recipe } from '../data/library'
import { FavoriteButton } from '../ui/FavoriteButton'
import { RatingInput } from '../ui/Rating'
import { isEmptyDoc } from '../domain/doc'
import { RichTextView } from '../editor/RichTextView'
import { IngredientList } from './IngredientList'
import './recipe.css'

export function formatTime(minutes: number | null): string {
  if (!minutes) return ''
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (h === 0) return t('time.min', { m })
  if (m === 0) return t('time.hour', { h })
  return t('time.hourmin', { h, m })
}

export function recipeMeta(recipe: Recipe): string {
  return [
    recipe.categoryIds.map(categoryName).filter(Boolean).join(', '),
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
      <IngredientList
        key={recipe.id}
        recipe={recipe}
        heading={(label) => <Section className="kd-label">{label}</Section>}
      />
      {!isEmptyDoc(recipe.content) && (
        <>
          <Section className="kd-label">{t('recipe.method')}</Section>
          <RichTextView doc={recipe.content} />
        </>
      )}
    </article>
  )
}
