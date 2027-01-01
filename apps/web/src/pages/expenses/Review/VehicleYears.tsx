import { formatAmount, formatDistance } from '@reimbear/core'
import { useState } from 'react'
import { api } from '../../../api/client.ts'
import { useErrorText } from '../../../api/errors.ts'
import { useApi } from '../../../api/useApi.ts'
import { useReviewChanged } from '../../../app/slots/useReviewWaiting.ts'
import { Alert, Button } from '../../../components/index.ts'
import { useDistanceUnit, useLocale, useTranslation } from '../../../i18n/index.ts'
import styles from './Review.module.css'

const readYear = (year: number) => api.GET('/api/mileage/years/{year}', { params: { path: { year } } })

/**
 * The vehicles whose trips of this year or the last one were not paid what the scale gives for them all. It says nothing
 * while every year adds up.
 */
export function VehicleYears({ today }: { today: Date }) {
  const { t } = useTranslation()
  const locale = useLocale()
  const unit = useDistanceUnit()
  const errorText = useErrorText()
  const [thisYear] = useState(() => today.getFullYear())
  const { data, code, loading, reload } = useApi(async () => {
    const [now, before] = await Promise.all([readYear(thisYear), readYear(thisYear - 1)])
    const error = now.error ?? before.error
    if (error !== undefined || !now.data || !before.data) return { error }
    const vehicles = [now.data, before.data].flatMap(({ year, currency, vehicles }) =>
      vehicles.filter(({ difference }) => difference !== 0).map((vehicle) => ({ ...vehicle, year, currency })),
    )
    return { data: vehicles }
  }, [thisYear])
  // A reversal is what most often leaves a year that does not add up.
  useReviewChanged(reload)

  if (code !== null) {
    return (
      <Alert kind="danger">
        <p>{t('accounting.review.years.unknown')}</p>
        <p>{errorText(code)}</p>
        <Button variant="secondary" loading={loading} onClick={() => void reload()}>
          {t('accounting.review.retry')}
        </Button>
      </Alert>
    )
  }
  if (data === null || data.length === 0) return null
  return (
    <Alert title={t('accounting.review.years.title')}>
      <ul className={styles.years}>
        {data.map(({ vehicleId, person, name, registration, year, currency, metres, paid, scale, difference }) => {
          const money = (amount: number) => formatAmount(amount, currency, locale)
          const distance = formatDistance({ metres }, unit, locale)
          const words = { person, vehicle: name, registration, year, distance }
          return (
            <li key={`${vehicleId} ${year}`}>
              {t('accounting.review.years.line', { ...words, paid: money(paid), scale: money(scale) })}{' '}
              <strong>
                {t(`accounting.review.years.${difference < 0 ? 'less' : 'more'}`, {
                  amount: money(Math.abs(difference)),
                })}
              </strong>
            </li>
          )
        })}
      </ul>
      <p>{t('accounting.review.years.next')}</p>
    </Alert>
  )
}
