import { useMemo, useState } from 'react'
import { t, useLang } from '../i18n'
import { useLibrary, useSetting, writeSetting, type Fridge, type Recipe } from '../data/library'
import { routeToHash } from '../router/hash'
import { defaultAlwaysHave, rankByFridge, type FridgeMatch } from '../domain/fridge'
import { IngredientPicker } from './list/IngredientPicker'
import { keyCache, useCustomProducts } from './list/search-context'
import { lastListHref } from './list/last-list'
import './list/filters.css'
import './fridge.css'

/**
 * "What's in the fridge" (architecture §17.5): what is at home now and what always is, both kept
 * in the synced setting `fridge`; below, the dishes that can be cooked, most complete first.
 */
export function FridgeScreen() {
  const lang = useLang()
  const { recipes } = useLibrary()
  const extra = useCustomProducts()
  const stored = useSetting<Fridge | null>('fridge', null)
  const [failed, setFailed] = useState(false)

  // Before the first change the staples of the dictionary are offered as "always at home".
  const fridge = useMemo<Fridge>(() => stored ?? { have: [], alwaysHave: defaultAlwaysHave(), updated: 0 }, [stored])

  const save = (patch: Partial<Pick<Fridge, 'have' | 'alwaysHave'>>) => {
    const next: Fridge = { ...fridge, ...patch, updated: Math.max(Date.now(), fridge.updated + 1) }
    void writeSetting('fridge', next).then((ok) => setFailed(!ok))
  }

  const matches = useMemo(
    () => rankByFridge(recipes, fridge.have, fridge.alwaysHave, { locale: lang, extra, keys: keyCache }),
    [recipes, fridge, lang, extra],
  )
  const byId = useMemo(() => new Map(recipes.map((r) => [r.id, r])), [recipes])
  const groups: { key: string; title: string; items: FridgeMatch[] }[] = [
    { key: 'ready', title: t('fridge.ready'), items: matches.filter((m) => m.ready) },
    { key: 'few', title: t('fridge.few'), items: matches.filter((m) => !m.ready && m.missing.length <= 2) },
    { key: 'more', title: t('fridge.more'), items: matches.filter((m) => m.missing.length > 2) },
  ].filter((group) => group.items.length > 0)

  return (
    <div className="kd-fridge">
      <a className="kd-back" href={lastListHref()}>
        ← {t('recipe.back')}
      </a>
      <h1>{t('fridge.title')}</h1>
      <p className="kd-fridge-intro">{t('fridge.intro')}</p>

      <div className="kd-fridge-lists">
        <div className="kd-fridge-list">
          <IngredientPicker
            label={t('fridge.have')}
            placeholder={t('fridge.have.placeholder')}
            values={fridge.have}
            onChange={(have) => save({ have })}
            recipes={recipes}
            lang={lang}
            extra={extra}
            suggestOnEmpty
          />
          {fridge.have.length > 0 && (
            <button type="button" className="kd-reset kd-fridge-clear" onClick={() => save({ have: [] })}>
              {t('fridge.clear')}
            </button>
          )}
        </div>
        <div className="kd-fridge-list">
          <IngredientPicker
            label={t('fridge.always')}
            hint={t('fridge.always.hint')}
            placeholder={t('fridge.always.placeholder')}
            values={fridge.alwaysHave}
            onChange={(alwaysHave) => save({ alwaysHave })}
            recipes={recipes}
            lang={lang}
            extra={extra}
          />
        </div>
      </div>
      {failed && (
        <p className="kd-error" role="alert">
          {t('fridge.saveFailed')}
        </p>
      )}

      <section className="kd-fridge-results" aria-labelledby="kd-fridge-results">
        <h2 id="kd-fridge-results" className="kd-label">
          {t('fridge.results')}
        </h2>
        {fridge.have.length === 0 ? (
          <p className="kd-fridge-empty">{t('fridge.empty')}</p>
        ) : groups.length === 0 ? (
          <p className="kd-fridge-empty">{t('fridge.none')}</p>
        ) : (
          groups.map((group) => (
            <section key={group.key} className="kd-fridge-group" aria-labelledby={`kd-fridge-${group.key}`}>
              <h3 id={`kd-fridge-${group.key}`} className="kd-fridge-group-title">
                {group.title}
              </h3>
              <ul className="kd-fridge-recipes">
                {group.items.map((match) => (
                  <FridgeRow key={match.id} match={match} recipe={byId.get(match.id)} />
                ))}
              </ul>
            </section>
          ))
        )}
      </section>
    </div>
  )
}

function FridgeRow({ match, recipe }: { match: FridgeMatch; recipe: Recipe | undefined }) {
  return (
    <li className="kd-fridge-row">
      <a className="kd-fridge-name" href={routeToHash({ name: 'recipe', id: match.id })}>
        {recipe?.title || t('fridge.untitled')}
      </a>
      <span className="kd-fridge-count">{t('fridge.count', { n: match.haveCount, m: match.total })}</span>
      {match.missing.length > 0 && (
        <span className="kd-fridge-missing">{t('fridge.missing', { list: match.missing.join(', ') })}</span>
      )}
    </li>
  )
}
