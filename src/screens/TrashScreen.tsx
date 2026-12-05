import { useId } from 'react'
import { t, useLang } from '../i18n'
import { TRASH_DAYS, purgeRecipe, restoreRecipe, trashDaysLeft, useTrash } from '../data/library'
import { routeToHash } from '../router/hash'
import './trash.css'

/** Deleted recipes wait here for TRASH_DAYS days (architecture §5, deletion). */
export function TrashScreen() {
  useLang()
  const trash = useTrash()
  const listId = useId()
  const now = Date.now()

  const purge = (id: string, title: string) => {
    if (window.confirm(t('trash.purge.confirm', { title: title || t('trash.untitled') }))) purgeRecipe(id)
  }

  return (
    <div className="kd-trash">
      <a className="kd-back" href={routeToHash({ name: 'settings' })}>
        ← {t('trash.back')}
      </a>
      <h1>{t('trash.title')}</h1>
      <p className="kd-trash-intro">{t('trash.intro', { n: TRASH_DAYS })}</p>
      {trash.length === 0 ? (
        <p className="kd-trash-empty">{t('trash.empty')}</p>
      ) : (
        <ul className="kd-trash-list">
          {trash.map((recipe) => {
            const left = trashDaysLeft(recipe, now)
            const titleId = `${listId}-${recipe.id}`
            return (
              <li key={recipe.id} className="kd-trash-item">
                <div className="kd-trash-text">
                  <p className="kd-trash-name" id={titleId}>
                    {recipe.title || t('trash.untitled')}
                  </p>
                  <p className="kd-trash-left">{left > 1 ? t('trash.daysLeft', { n: left }) : t('trash.lastDay')}</p>
                </div>
                <div className="kd-trash-actions">
                  <button
                    type="button"
                    className="kd-trash-restore"
                    aria-describedby={titleId}
                    onClick={() => restoreRecipe(recipe.id)}
                  >
                    {t('trash.restore')}
                  </button>
                  <button
                    type="button"
                    className="kd-trash-purge"
                    aria-describedby={titleId}
                    onClick={() => purge(recipe.id, recipe.title)}
                  >
                    {t('trash.purge')}
                  </button>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
