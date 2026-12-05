import { useId } from 'react'
import { t, useLang } from '../i18n'
import { StarIcon, ThumbIcon } from './icons'
import './rating.css'

export type RatingKind = 'difficulty' | 'taste'

const STEPS = [1, 2, 3, 4, 5] as const

function RatingIcon({ kind, size, filled }: { kind: RatingKind; size: number; filled: boolean }) {
  return kind === 'difficulty' ? <StarIcon size={size} filled={filled} /> : <ThumbIcon size={size} filled={filled} />
}

/** A ruled row: the label on the left, five stars (difficulty) or thumbs (taste) on the right.
    Choosing the current value again clears it. */
export function RatingInput({
  kind,
  value,
  onChange,
}: {
  kind: RatingKind
  value: number | null
  onChange: (value: number | null) => void
}) {
  useLang()
  const labelId = useId()
  return (
    <div className="kd-rating-row">
      <span className="kd-label kd-rating-label" id={labelId}>
        {t(`rating.${kind}`)}
      </span>
      <div className="kd-rating" role="radiogroup" aria-labelledby={labelId}>
        {STEPS.map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            className="kd-rating-step"
            aria-checked={value === n}
            aria-label={t('rating.value', { n })}
            onClick={() => onChange(value === n ? null : n)}
          >
            <RatingIcon kind={kind} size={24} filled={value !== null && n <= value} />
          </button>
        ))}
      </div>
    </div>
  )
}

/** One small filled icon and the digit, for the contents row. Nothing when not rated. */
export function RatingBadge({ kind, value }: { kind: RatingKind; value: number | null }) {
  useLang()
  if (value === null) return null
  return (
    <span className="kd-rating-badge">
      <RatingIcon kind={kind} size={16} filled />
      <span aria-hidden="true">{value}</span>
      <span className="kd-visually-hidden">{t('rating.summary', { label: t(`rating.${kind}`), n: value })}</span>
    </span>
  )
}
