import { type DistanceUnit, formatDistance } from '@reimbear/core'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { yearOf } from './parts.ts'
import type { Estimate } from './trip.ts'
import styles from './YearOnScale.module.css'

type YearOnScaleProps = {
  rule: Extract<Estimate['rule'], { kind: 'scale' }>
  trip: { metres: number; metresBefore: number }
  year: string
  unit: DistanceUnit
}

/** The kilometres of the year on the scale, with the place where the rate changes. */
export function YearOnScale({ rule, trip, year, unit }: YearOnScaleProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const { before, after, boundary, paysMore } = yearOf(rule, trip)
  const write = (metres: number) => formatDistance({ metres }, unit, locale)
  const end = Math.max((boundary ?? 0) * 1.2, after * 1.1)
  const share = (metres: number) => `${(metres / end) * 100}%`

  function next(): string {
    if (boundary === null) return t('expenses.mileage.year.same')
    if (after <= boundary) return t('expenses.mileage.year.left', { distance: write(boundary - after) })
    return t(`expenses.mileage.year.${paysMore ? 'more' : 'less'}`, { distance: write(boundary) })
  }

  return (
    <div className={styles.year}>
      <h2>{t('expenses.mileage.year.title', { year })}</h2>
      <p>
        {t('expenses.mileage.year.text', { before: write(before), after: write(after) })} {next()}
      </p>
      <div className={styles.bar} aria-hidden="true">
        <span className={styles.before} style={{ width: share(before) }} />
        <span className={styles.trip} style={{ width: share(after - before) }} />
        {boundary !== null && (
          <span className={styles.boundary} style={{ insetInlineStart: share(boundary) }}>
            <span>{write(boundary)}</span>
          </span>
        )}
      </div>
      <p className={styles.key} aria-hidden="true">
        <span data-key="before">{t('expenses.mileage.year.before')}</span>
        <span data-key="trip">{t('expenses.mileage.year.trip')}</span>
      </p>
    </div>
  )
}
