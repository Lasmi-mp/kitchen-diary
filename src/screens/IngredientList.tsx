import { useMemo, useState, type ReactNode } from 'react'
import { t, useLang } from '../i18n'
import type { StringKey } from '../i18n/strings'
import type { Ingredient, Recipe } from '../data/library'
import {
  factorFromIngredient,
  factorFromServings,
  formatAmountNumber,
  scaleIngredients,
  scaleServings,
  type ScaledIngredient,
} from '../domain/scale'
import { capitalize, recipeNutrition } from '../data/nutrition'
import { useCustomProducts } from './custom-products'
import { NutritionBlock } from './NutritionBlock'

const SERVINGS = 'servings'

/** "1,5" and "1.5" both mean one and a half; anything else is not a number yet. */
export function parseAmount(text: string): number | null {
  const cleaned = text.trim().replace(',', '.')
  if (!/^\d*\.?\d+$|^\d+\.$/.test(cleaned)) return null
  const value = Number(cleaned)
  return Number.isFinite(value) && value > 0 ? value : null
}

function unitName(item: { unit: Ingredient['unit'] }): string {
  return t(`unit.${item.unit}` as StringKey)
}

function groupsOf(items: readonly ScaledIngredient[]): { name: string; items: ScaledIngredient[] }[] {
  const groups: { name: string; items: ScaledIngredient[] }[] = []
  for (const item of items) {
    const name = item.group?.trim() ?? ''
    const last = groups[groups.length - 1]
    if (last && last.name === name) last.items.push(item)
    else groups.push({ name, items: [item] })
  }
  return groups
}

/**
 * The ingredients of a recipe with the "recalculate" mode (architecture §17.2): change one amount
 * or the number of servings and the rest follow. Nothing is saved: it is a view of the recipe.
 */
export function IngredientList({ recipe, heading }: { recipe: Recipe; heading: (label: string) => ReactNode }) {
  const lang = useLang()
  const locale = lang === 'uk' ? 'uk-UA' : 'en-GB'
  const [scaling, setScaling] = useState(false)
  // Groups the cook has folded away ("Dough" is done, "Cream" is next); nothing of it is saved.
  const [folded, setFolded] = useState<ReadonlySet<number>>(new Set())
  const toggleGroup = (index: number) =>
    setFolded((current) => {
      const next = new Set(current)
      if (!next.delete(index)) next.add(index)
      return next
    })
  const [factor, setFactor] = useState(1)
  // The field being typed in keeps its own text, so "1," is not rewritten under the fingers.
  const [typing, setTyping] = useState<{ field: number | typeof SERVINGS; text: string } | null>(null)
  // The amount the cook asked for is shown exactly as asked, never rounded to something handier.
  const [anchor, setAnchor] = useState<{ index: number; amount: number } | null>(null)

  // Calories of every ingredient that could be weighed (architecture §17.1), next to its amount.
  const custom = useCustomProducts()
  const kcalOf = useMemo(() => {
    const map = new Map<number, { kcal: number; approx: boolean }>()
    for (const item of recipeNutrition(recipe.ingredients, recipe.servings, custom).items) {
      if (item.kcal !== null) map.set(item.index, { kcal: item.kcal, approx: item.approx })
    }
    return map
  }, [recipe.ingredients, recipe.servings, custom])

  if (recipe.ingredients.length === 0) return null

  const scaled = scaleIngredients(recipe.ingredients, scaling ? factor : 1)
  const canScale = scaled.some((item) => item.scalable) || Boolean(recipe.servings)
  const servings = scaleServings(recipe.servings, factor)
  const anyRounded = scaling && scaled.some((item) => item.rounded && anchor?.index !== item.index)

  const close = () => {
    setScaling(false)
    setFactor(1)
    setTyping(null)
    setAnchor(null)
  }

  const typeAmount = (index: number, text: string) => {
    setTyping({ field: index, text })
    const amount = parseAmount(text)
    const next = amount === null ? null : factorFromIngredient(recipe.ingredients, index, amount)
    if (next !== null && amount !== null) {
      setFactor(next)
      setAnchor({ index, amount })
    }
  }

  const typeServings = (text: string) => {
    setTyping({ field: SERVINGS, text })
    const amount = parseAmount(text)
    const next = amount === null ? null : factorFromServings(recipe.servings, amount)
    if (next !== null) {
      setFactor(next)
      setAnchor(null)
    }
  }

  const stepServings = (delta: number) => {
    if (servings === null) return
    const whole = delta > 0 ? Math.floor(servings) + 1 : Math.ceil(servings) - 1
    const next = factorFromServings(recipe.servings, Math.max(whole, 1))
    if (next !== null) setFactor(next)
    setTyping(null)
    setAnchor(null)
  }

  const isAnchor = (item: ScaledIngredient) => scaling && anchor?.index === item.index
  const shownText = (item: ScaledIngredient) => {
    if (isAnchor(item) && anchor) return formatAmountNumber(anchor.amount, locale)
    return item.shown === null ? '' : formatAmountNumber(item.shown, locale)
  }
  const isRounded = (item: ScaledIngredient) => item.rounded && !isAnchor(item)
  const kcalText = (item: ScaledIngredient) => {
    const found = kcalOf.get(item.index)
    if (!found) return ''
    const n = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(Math.round(found.kcal * (scaling ? factor : 1)))
    return `${found.approx ? '≈ ' : ''}${t('nutrition.kcal', { n })}`
  }

  return (
    <>
      <div className="kd-scale-head">
        {heading(t('recipe.ingredients'))}
        {canScale && (
          <button
            type="button"
            className="kd-scale-toggle"
            aria-pressed={scaling}
            onClick={() => (scaling ? close() : setScaling(true))}
          >
            {scaling ? t('scale.reset') : t('scale.open')}
          </button>
        )}
      </div>
      {scaling && (
        <div className="kd-scale-panel">
          {servings !== null && (
            <div className="kd-scale-servings">
              <span id={`kd-scale-servings-${recipe.id}`}>{t('scale.servings')}</span>
              <button
                type="button"
                className="kd-scale-step"
                aria-label={t('scale.less')}
                disabled={servings <= 1}
                onClick={() => stepServings(-1)}
              >
                −
              </button>
              <input
                className="kd-scale-input kd-scale-input-servings"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                aria-labelledby={`kd-scale-servings-${recipe.id}`}
                value={typing?.field === SERVINGS ? typing.text : formatAmountNumber(servings, locale)}
                onChange={(event) => typeServings(event.target.value)}
                onBlur={() => setTyping(null)}
              />
              <button
                type="button"
                className="kd-scale-step"
                aria-label={t('scale.more')}
                onClick={() => stepServings(1)}
              >
                +
              </button>
            </div>
          )}
          <p className="kd-scale-hint">{t('scale.hint')}</p>
        </div>
      )}
      {groupsOf(scaled).map((group, groupIndex) => (
        <div key={groupIndex}>
          {group.name && (
            <button
              type="button"
              className="kd-ingredient-group"
              aria-expanded={!folded.has(groupIndex)}
              onClick={() => toggleGroup(groupIndex)}
            >
              <span className="kd-ingredient-group-name">{group.name}</span>
              <span className="kd-ingredient-group-count" aria-label={t('recipe.group.count', { n: group.items.length })}>
                {group.items.length}
              </span>
              <svg className="kd-ingredient-group-mark" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20">
                <path d="M5 8l5 5 5-5" />
              </svg>
            </button>
          )}
          <ul className="kd-ingredients kd-ruled" hidden={group.name !== '' && folded.has(groupIndex)}>
            {group.items.map((item) => (
              <li key={item.index} className="kd-ingredient">
                <label className="kd-ingredient-check">
                  <input type="checkbox" />
                  <span className="kd-ingredient-name">{capitalize(item.name)}</span>
                </label>
                {scaling && item.scalable ? (
                  <label className="kd-scale-field">
                    {isRounded(item) && (
                      <span className="kd-scale-approx" aria-label={t('scale.approx')}>
                        ≈
                      </span>
                    )}
                    <input
                      className="kd-scale-input"
                      type="text"
                      inputMode="decimal"
                      autoComplete="off"
                      aria-label={t('scale.amountOf', { name: item.name })}
                      value={typing?.field === item.index ? typing.text : shownText(item)}
                      onChange={(event) => typeAmount(item.index, event.target.value)}
                      onBlur={() => setTyping(null)}
                    />
                    <span>{unitName(item)}</span>
                  </label>
                ) : (
                  <span className="kd-ingredient-amount">
                    {item.shown === null ? unitName(item) : `${shownText(item)} ${unitName(item)}`}
                  </span>
                )}
                {kcalOf.size > 0 && <span className="kd-ingredient-kcal">{kcalText(item)}</span>}
              </li>
            ))}
          </ul>
        </div>
      ))}
      {scaling && (anyRounded || factor !== 1) && (
        <p className="kd-scale-note" aria-live="polite">
          {factor !== 1 && t('scale.factor', { n: formatAmountNumber(factor, locale) })}
          {factor !== 1 && anyRounded && ' · '}
          {anyRounded && t('scale.rounded')}
        </p>
      )}
      <NutritionBlock recipe={recipe} factor={scaling ? factor : 1} heading={heading} />
    </>
  )
}
