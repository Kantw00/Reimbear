import { type CSSProperties, memo, useState } from 'react'
import { Button, VisuallyHidden } from '../../../components/index.ts'
import { writeLimit } from '../../../expenses/limits.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { TextButton } from '../configure/TextButton.tsx'
import styles from './PlacesTable.module.css'
import type { PlaceRow } from './placeRows.ts'

/** As many lines as a browser draws without a wait. The search finds the others. */
const AT_ONCE = 100

type PlacesTableProps = {
  rows: readonly PlaceRow[]
  /** The lowest and the highest amount of all places, so that the scale stays the same while somebody searches. */
  range: readonly [lowest: number, highest: number]
  /** Null while there is no amount for everywhere else, and nothing to measure from. */
  elsewhere: number | null
  currency: string
  /** Absent for whoever only reads the list. */
  onChange?: ((row: PlaceRow) => void) | undefined
  onRemove?: ((row: PlaceRow) => void) | undefined
}

/** The places, each measured from the amount for everywhere else: a slip of the keyboard sticks out. */
export const PlacesTable = memo(function PlacesTable({
  rows,
  range: [lowest, highest],
  elsewhere,
  currency,
  onChange,
  onRemove,
}: PlacesTableProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const [shown, setShown] = useState(AT_ONCE)
  const span = highest - lowest || 1
  const placeOnScale = (night: number) => (night - lowest) / span
  const zero = placeOnScale(elsewhere ?? lowest)
  const write = (amount: number) => writeLimit(amount, currency, locale)
  const beside = (night: number, from: number) =>
    night === from
      ? t('policySettings.places.same')
      : t(`policySettings.places.${night > from ? 'more' : 'less'}`, { amount: write(Math.abs(night - from)) })

  return (
    <div className={styles.wrap} style={{ '--zero': zero } as CSSProperties}>
      <table>
        <caption>
          <VisuallyHidden>{t('policySettings.places.caption')}</VisuallyHidden>
        </caption>
        <thead>
          <tr>
            <th scope="col">{t('policySettings.city.label')}</th>
            <th scope="col">{t('policySettings.country')}</th>
            <th scope="col">{t('policySettings.places.beside')}</th>
            <th scope="col" className={styles.amountName}>
              {t('policySettings.places.night')}
            </th>
            <th scope="col">
              <VisuallyHidden>{t('policySettings.actions')}</VisuallyHidden>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, shown).map((row) => {
            const at = placeOnScale(row.amount)
            const line = { '--from': Math.min(at, zero), '--to': Math.max(at, zero) } as CSSProperties
            const name = row.city ?? row.country
            return (
              <tr key={row.key}>
                <th scope="row" className={styles.city}>
                  {row.city ?? t('policySettings.places.wholeCountry')}
                  {row.region && (
                    <span className={styles.cities}>
                      {t('policySettings.places.cities', { count: row.places.length })}
                    </span>
                  )}
                </th>
                <td className={styles.country}>{row.country}</td>
                <td className={styles.beside}>
                  {elsewhere !== null && (
                    <>
                      <span className={styles.scale} style={line} aria-hidden="true" />
                      <span className={styles.difference}>{beside(row.amount, elsewhere)}</span>
                    </>
                  )}
                </td>
                <td className={styles.amount}>{write(row.amount)}</td>
                <td className={styles.actions}>
                  {onChange && (
                    <TextButton aria-label={t('configure.parts.changeOf', { name })} onClick={() => onChange(row)}>
                      {t('configure.parts.change')}
                    </TextButton>
                  )}
                  {onRemove && (
                    <TextButton aria-label={t('policySettings.removeOf', { name })} onClick={() => onRemove(row)}>
                      {t('policySettings.remove')}
                    </TextButton>
                  )}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {rows.length > shown && (
        <Button variant="secondary" className={styles.next} onClick={() => setShown(shown + AT_ONCE)}>
          {t('policySettings.places.next', { count: Math.min(AT_ONCE, rows.length - shown), all: rows.length })}
        </Button>
      )}
    </div>
  )
})
