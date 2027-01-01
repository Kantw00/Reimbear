import { useId, useState } from 'react'
import { Badge } from '../../../components/index.ts'
import { writeDay } from '../../../i18n/days.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import listStyles from '../configure/configure.module.css'
import { TextButton } from '../configure/TextButton.tsx'
import type { ListedRate, OfficialOption, VehicleKind } from '../configure/types.ts'
import styles from './MileageRates.module.css'
import { OfficialRates } from './OfficialRates.tsx'
import { decisionOn, decisionsAfter, officialOf, priceOf } from './rates.ts'
import { useRateWords } from './useRateWords.ts'

type VehicleRateProps = {
  vehicle: VehicleKind
  rates: readonly ListedRate[]
  /** What the country publishes for this vehicle. */
  options: readonly OfficialOption[]
  currency: string
  today: string
  onChange: () => void
  /** Goes back to the official rate, from a day that is asked for. */
  onBack: () => void
}

/** What a vehicle pays today, on one line. The rates of its country open under it. */
export function VehicleRate({ vehicle, rates, options, currency, today, onChange, onBack }: VehicleRateProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const { vehicleName, decisionWords } = useRateWords(currency)
  const name = vehicleName(vehicle)
  const official = officialOf(options)
  const decision = decisionOn(rates, vehicle, today)
  const price = decision && priceOf(decision)
  const own = price ? decision : undefined
  const later = decisionsAfter(rates, vehicle, today)
  const knownUntil = own ? undefined : options.find((option) => option.knownUntil !== null)?.knownUntil
  const action = own ? 'change' : official.kind === 'none' ? 'set' : 'useOwn'
  const [isOpen, setOpen] = useState(false)
  const table = useId()
  const state = own
    ? t('configure.mileage.setBy', { name: own.setBy.name, day: writeDay(own.fromDay, locale) })
    : official.kind === 'none'
      ? t('configure.mileage.cannotPay')
      : t('configure.mileage.official')
  // The rates that come later are also in the list of the company's own ones.
  const about = [
    knownUntil && t('configure.mileage.knownUntil', { day: writeDay(knownUntil, locale) }),
    state,
    ...later.map((rate) =>
      t('configure.mileage.later', {
        day: writeDay(rate.fromDay, locale),
        rate: decisionWords(priceOf(rate), official),
        name: rate.setBy.name,
      }),
    ),
  ]
    .filter(Boolean)
    .join(' · ')
  const hasTable = official.kind === 'scale' || official.kind === 'classes'
  const named = (label: string) => t('configure.mileage.actionOf', { action: label, vehicle: name })
  return (
    <li aria-label={name}>
      <div className={styles.line}>
        <h3>{name}</h3>
        <p className={styles.rate}>
          {!own && official.kind === 'none' ? (
            <Badge tone="warning">{t('configure.mileage.none')}</Badge>
          ) : (
            <strong>{decisionWords(price, official)}</strong>
          )}
          {own && <Badge tone="accent">{t('configure.mileage.own')}</Badge>}
        </p>
        <div className={styles.rest}>
          <p className={styles.about} title={about}>
            {about}
          </p>
          <span className={listStyles.actions}>
            {hasTable && (
              <TextButton
                aria-label={named(t('configure.mileage.see'))}
                aria-expanded={isOpen}
                aria-controls={isOpen ? table : undefined}
                onClick={() => setOpen(!isOpen)}
              >
                {t('configure.mileage.see')}
              </TextButton>
            )}
            {own && official.kind !== 'none' && (
              <TextButton aria-label={named(t('configure.mileage.back'))} onClick={onBack}>
                {t('configure.mileage.back')}
              </TextButton>
            )}
            <TextButton aria-label={named(t(`configure.mileage.${action}`))} onClick={onChange}>
              {t(`configure.mileage.${action}`)}
            </TextButton>
          </span>
        </div>
      </div>
      {hasTable && isOpen && (
        <div id={table}>
          <OfficialRates vehicle={name} options={options} />
        </div>
      )}
    </li>
  )
}
