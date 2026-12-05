import { t, useLang } from '../i18n'
import { categoryName, patchRecipe, type Recipe } from '../data/library'
import { FavoriteButton } from '../ui/FavoriteButton'
import { RatingInput } from '../ui/Rating'
import { isEmptyDoc } from '../domain/doc'
import { RichTextView } from '../editor/RichTextView'
import { IngredientList } from './IngredientList'
import { useImageUrl } from '../data/image-url'
import { emptyListState, encodeListState } from '../domain/list-state'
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

/** The address of the list showing only the recipes with this tag. */
export const tagHref = (tag: string): string => '#/' + encodeListState({ ...emptyListState(), tags: [tag] })

/** The cover photo taped to the top of the page; the small thumbnail stands in until the picture
    is on this device. Nothing at all without a cover. */
function RecipeCover({ recipe }: { recipe: Recipe }) {
  const url = useImageUrl(recipe.coverImageId)
  const src = url ?? (recipe.coverImageId ? recipe.coverThumb : null)
  if (!src) return null
  return (
    <figure className="kd-photo kd-cover">
      <img className="kd-cover-img" src={src} alt={t('photo.cover.alt', { title: recipe.title })} />
    </figure>
  )
}

/** One recipe written on a notebook page. `headingLevel` 1 on its own screen, 2 inside the list. */
export function RecipeView({ recipe, headingLevel, cooking = false }: { recipe: Recipe; headingLevel: 1 | 2; cooking?: boolean }) {
  useLang()
  const Title = headingLevel === 1 ? 'h1' : 'h2'
  const Section = headingLevel === 1 ? 'h2' : 'h3'
  const meta = recipeMeta(recipe)
  return (
    <article className="kd-recipe" data-cooking={cooking || undefined}>
      <RecipeCover recipe={recipe} />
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
      {recipe.tags.length > 0 && (
        <ul className="kd-recipe-tags" aria-label={t('recipe.tags')}>
          {recipe.tags.map((tag) => (
            <li key={tag}>
              <a className="kd-recipe-tag" href={tagHref(tag)} aria-label={t('tags.show', { tag })}>
                #{tag}
              </a>
            </li>
          ))}
        </ul>
      )}
      <IngredientList
        key={recipe.id}
        recipe={recipe}
        heading={(label) => <Section className="kd-label">{label}</Section>}
      />
      {!isEmptyDoc(recipe.content) && (
        <>
          <Section className="kd-label">{t('recipe.method')}</Section>
          <RichTextView doc={recipe.content} steps={cooking} />
        </>
      )}
    </article>
  )
}
