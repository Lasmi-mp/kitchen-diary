import { t, useLang } from '../i18n'
import { patchRecipe } from '../data/library'
import { HeartIcon } from './icons'
import './rating.css'

/** The heart: marks a recipe as favourite straight in the diary. */
export function FavoriteButton({
  id,
  favorite,
  size,
  className,
  describedBy,
}: {
  id: string
  favorite: boolean
  size: number
  className?: string
  describedBy?: string
}) {
  useLang()
  return (
    <button
      type="button"
      className={className ? `kd-favorite ${className}` : 'kd-favorite'}
      aria-pressed={favorite}
      aria-label={t(favorite ? 'favorite.remove' : 'favorite.add')}
      aria-describedby={describedBy}
      onClick={() => patchRecipe(id, { favorite: !favorite })}
    >
      <HeartIcon size={size} filled={favorite} />
    </button>
  )
}
