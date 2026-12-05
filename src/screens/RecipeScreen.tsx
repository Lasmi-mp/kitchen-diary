import { lazy, Suspense, useState } from 'react'
import { t, useLang } from '../i18n'
import { useLibrary } from '../data/library'
import { routeToHash } from '../router/hash'
import { useWakeLock } from '../ui/useWakeLock'
import { lastListHref } from './list/last-list'
import { RecipeView } from './RecipeView'
import './print.css'

// Sharing brings the file format code with it; the button appears a moment after the page.
const ShareMenu = lazy(() => import('./ShareMenu').then((m) => ({ default: m.ShareMenu })))

export function RecipeScreen({ id }: { id: string }) {
  useLang()
  const recipe = useLibrary().recipes.find((item) => item.id === id)
  // Cooking mode (architecture §10 "Режим готування"): lives only while this recipe is open
  // (App gives the screen a key per recipe).
  const [cooking, setCooking] = useState(false)
  const wake = useWakeLock(cooking && recipe !== undefined)
  return (
    <div>
      <p className="kd-recipe-bar">
        <a className="kd-back" href={lastListHref()}>
          ← {t('recipe.back')}
        </a>
        {recipe && (
          <a className="kd-back" href={routeToHash({ name: 'edit', id })}>
            {t('recipe.edit')}
          </a>
        )}
      </p>
      {recipe && (
        <div className="kd-cooking-bar">
          <button type="button" className="kd-scale-toggle" aria-pressed={cooking} onClick={() => setCooking(!cooking)}>
            {cooking ? t('cooking.stop') : t('cooking.start')}
          </button>
          <Suspense fallback={null}>
            <ShareMenu recipe={recipe} />
          </Suspense>
          <button type="button" className="kd-choice kd-print-button" onClick={() => window.print()}>
            {t('recipe.print')}
          </button>
          <p className="kd-cooking-note" role="status">
            {cooking ? t(wake === 'unsupported' ? 'cooking.noWakeLock' : 'cooking.on') : ''}
          </p>
        </div>
      )}
      {recipe ? <RecipeView recipe={recipe} headingLevel={1} cooking={cooking} /> : <h1>{t('recipe.notfound')}</h1>}
    </div>
  )
}
