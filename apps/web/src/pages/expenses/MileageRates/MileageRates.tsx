import { type AnyCountry, type DistanceUnit, hasUnknownSteps, isCountry } from '@reimbear/core'
import { useState } from 'react'
import { api } from '../../../api/client.ts'
import { companyDay } from '../../../api/companyTime.ts'
import { useApi } from '../../../api/useApi.ts'
import { Alert, Table, type TableColumn } from '../../../components/index.ts'
import { writeDay } from '../../../i18n/days.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { Clip } from '../configure/ArchivedList.tsx'
import { ConfigurePage, focusSection, Section } from '../configure/ConfigurePage.tsx'
import listStyles from '../configure/configure.module.css'
import { countryName, writeRate } from '../configure/format.ts'
import { Sources } from '../configure/Sources.tsx'
import { TextButton } from '../configure/TextButton.tsx'
import type {
  AccountingSettings,
  ListedRate,
  RateChange,
  MileageRates as Rates,
  VehicleKind,
} from '../configure/types.ts'
import { usePermission } from '../configure/usePermission.ts'
import styles from './MileageRates.module.css'
import { RateDialog } from './RateDialog.tsx'
import { RemovalDialog } from './RemovalDialog.tsx'
import { decisionOn, officialOf, officialRangeOf, type Price, priceOf, VEHICLES } from './rates.ts'
import { TripDistance } from './TripDistance.tsx'
import { useRateWords } from './useRateWords.ts'
import { VehicleRate } from './VehicleRate.tsx'

/** What a kilometre or a mile pays, for each vehicle: the official rate of the country, or the one that the company sets. */
export function MileageRates() {
  const { t } = useTranslation()
  const locale = useLocale()
  const isAdmin = usePermission('settings.manage')
  const rates = useApi(() => api.GET('/api/mileage/rates'), [])
  const settings = useApi(() => api.GET('/api/accounting-settings'), [])
  return (
    <ConfigurePage
      title={t('shell.pages.mileageRates')}
      intro={
        <>
          {t('configure.mileage.intro')}{' '}
          {settings.data &&
            isCountry(settings.data.country) &&
            t('configure.mileage.introCountry', { country: countryName(settings.data.country, locale) })}
          {!isAdmin && ` ${t('configure.mileage.fromToday')}`}
        </>
      }
      asked={[rates, settings]}
    >
      {rates.data && settings.data && (
        <Content data={rates.data} settings={settings.data} isAdmin={isAdmin} onChanged={rates.reload} />
      )}
    </ConfigurePage>
  )
}

type ContentProps = {
  data: Rates
  settings: AccountingSettings
  /** An administrator decides for any day, everyone else from today on. */
  isAdmin: boolean
  /** Reads the rates again. */
  onChanged: () => Promise<void>
}

function Content({ data, settings, isAdmin, onChanged }: ContentProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const { rates, changes, country } = data
  const { currency, countryRules } = settings
  const unit: DistanceUnit = settings.distanceUnit === 'mile' ? 'mile' : 'km'
  const hasRules = isCountry(settings.country)
  const hasSteps = hasUnknownSteps(settings.country as AnyCountry)
  // The day where the company is, as the server counts it.
  const today = companyDay(settings)
  const { priceWords } = useRateWords(currency)
  const [changed, setChanged] = useState<{ vehicle: VehicleKind; back: boolean } | null>(null)
  const [removedId, setRemovedId] = useState<string | null>(null)
  // As it is now: somebody else can change it while the dialog is open.
  const removed = rates.find(({ id }) => id === removedId)
  const optionsOf = (vehicle: VehicleKind) => country.options.filter((option) => option.vehicle === vehicle)
  /** Whether some rate is not by the unit of the company, which changed it. Each one then says its own. */
  const isMixed = [
    ...rates.map(priceOf),
    ...changes.flatMap(({ before, beforeUnit, after, afterUnit }) => [
      priceIn(before, beforeUnit),
      priceIn(after, afterUnit),
    ]),
  ].some((price) => price !== null && price.unit !== unit)
  /** The official rate is only named: what it was when a decision was taken is not known here. */
  const amountOf: AmountOf = (vehicle, price) =>
    price !== null
      ? isMixed
        ? priceWords(price)
        : writeRate(price.amount, currency, locale)
      : t(`configure.mileage.${optionsOf(vehicle).length > 0 ? 'official' : 'none'}`)
  /** Whether the company pays by a rate of its own today. */
  const paysOwn = VEHICLES.some((vehicle) => {
    const decision = decisionOn(rates, vehicle, today)
    return decision !== undefined && priceOf(decision) !== null
  })
  const mayRemove = ({ fromDay }: ListedRate) => isAdmin || fromDay >= today
  return (
    <>
      {country.options.length === 0 && (hasRules || !paysOwn) && (
        <Alert kind="warning" title={t(`configure.mileage.${hasRules ? 'noOfficial' : 'noRules'}.title`)}>
          {t(`configure.mileage.${hasRules ? 'noOfficial' : 'noRules'}.text`)}
        </Alert>
      )}
      <Section
        id="today"
        title={t('configure.mileage.today')}
        text={
          country.options.length > 0
            ? !country.checked && t('configure.mileage.unchecked')
            : hasSteps && paysOwn && t(`configure.mileage.steps.${unit}`)
        }
      >
        <ul className={styles.vehicles}>
          {VEHICLES.map((vehicle) => (
            <VehicleRate
              key={vehicle}
              vehicle={vehicle}
              rates={rates}
              options={optionsOf(vehicle)}
              currency={currency}
              today={today}
              onChange={() => setChanged({ vehicle, back: false })}
              onBack={() => setChanged({ vehicle, back: true })}
            />
          ))}
        </ul>
      </Section>
      {rates.length > 0 && (
        <Section id="own" title={t('configure.mileage.decisions.title')}>
          <Decisions
            rates={rates}
            amountOf={amountOf}
            currency={currency}
            unit={isMixed ? null : unit}
            today={today}
            mayRemove={mayRemove}
            onRemove={({ id }) => setRemovedId(id)}
          />
        </Section>
      )}
      {isAdmin && <TripDistance />}
      <Section id="history" title={t('configure.mileage.history.title')}>
        <History
          changes={changes}
          amountOf={amountOf}
          currency={currency}
          // The day where the company is, wherever whoever reads it is.
          dayOf={(at) => companyDay(settings, new Date(at))}
        />
      </Section>
      {country.options.length > 0 && (
        <details className={styles.fold}>
          <summary>{t('configure.mileage.sources')}</summary>
          <Sources sources={countryRules.sources} topic="mileage" />
        </details>
      )}
      {changed && (
        <RateDialog
          {...changed}
          hasClasses={optionsOf(changed.vehicle).length > 1}
          rates={rates}
          official={officialOf(optionsOf(changed.vehicle))}
          range={officialRangeOf(optionsOf(changed.vehicle), currency)}
          currency={currency}
          unit={unit}
          hasSteps={hasSteps}
          today={today}
          isAdmin={isAdmin}
          onClose={() => setChanged(null)}
          onChanged={onChanged}
        />
      )}
      {removed && (
        <RemovalDialog
          rate={removed}
          rates={rates}
          official={officialOf(optionsOf(removed.vehicleKind))}
          currency={currency}
          today={today}
          onClose={() => setRemovedId(null)}
          onChanged={onChanged}
          onRemoved={async () => {
            await onChanged()
            focusSection('today')
          }}
        />
      )}
    </>
  )
}

/** What a rate pays, as the tables write it: with its unit only when they do not all have the one of the company. */
type AmountOf = (vehicle: VehicleKind, price: Price | null) => string

type DecisionsProps = {
  rates: ListedRate[]
  amountOf: AmountOf
  currency: string
  /** That of every rate, or null where they differ and each amount says its own. */
  unit: DistanceUnit | null
  today: string
  mayRemove: (rate: ListedRate) => boolean
  onRemove: (rate: ListedRate) => void
}

/** What the company decided and did not take back, from the latest day. */
function Decisions({ rates, amountOf, currency, unit, today, mayRemove, onRemove }: DecisionsProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const { vehicleName } = useRateWords(currency)
  const stateOf = (rate: ListedRate) =>
    rate.fromDay > today ? 'later' : decisionOn(rates, rate.vehicleKind, today)?.id === rate.id ? 'current' : 'replaced'
  const header = unit === null ? 'rateOfAny' : unit === 'mile' ? 'rateByMile' : 'rate'
  const columns: TableColumn<ListedRate>[] = [
    {
      id: 'vehicle',
      header: t('configure.mileage.history.vehicle'),
      cell: ({ vehicleKind }) => vehicleName(vehicleKind),
    },
    {
      id: 'rate',
      header: t(`configure.mileage.decisions.${header}`),
      cell: (rate) => amountOf(rate.vehicleKind, priceOf(rate)),
    },
    {
      id: 'from',
      header: t('configure.mileage.history.firstDay'),
      cell: ({ fromDay }) => writeDay(fromDay, locale),
    },
    {
      id: 'state',
      header: t('configure.mileage.decisions.state'),
      cell: (rate) => t(`configure.mileage.decisions.${stateOf(rate)}`),
    },
  ]
  if (rates.some(mayRemove)) {
    columns.push({
      id: 'action',
      header: t('configure.mileage.decisions.remove'),
      align: 'end',
      cell: (rate) =>
        mayRemove(rate) && (
          <TextButton
            aria-label={t('configure.mileage.decisions.removeOf', {
              vehicle: vehicleName(rate.vehicleKind),
              day: writeDay(rate.fromDay, locale),
            })}
            onClick={() => onRemove(rate)}
          >
            {t('configure.mileage.decisions.remove')}
          </TextButton>
        ),
    })
  }
  return (
    <Table
      className={listStyles.list}
      caption={t('configure.mileage.decisions.title')}
      hideCaption
      rows={rates.toSorted((a, b) => (a.fromDay > b.fromDay ? -1 : 1))}
      rowKey={({ id }) => id}
      columns={columns}
    />
  )
}

const priceIn = (amount: string | null, unit: DistanceUnit = 'km'): Price | null =>
  amount === null ? null : { amount, unit }

type HistoryProps = {
  changes: RateChange[]
  amountOf: AmountOf
  currency: string
  /** The day of a moment, written YYYY-MM-DD. */
  dayOf: (at: string) => string
}

/** Every decision as it was taken, also one that was replaced or removed since. */
function History({ changes, amountOf, currency, dayOf }: HistoryProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const { vehicleName } = useRateWords(currency)
  if (changes.length === 0) return <p className={listStyles.muted}>{t('configure.mileage.history.empty')}</p>
  return (
    <Table
      className={listStyles.list}
      caption={t('configure.mileage.history.title')}
      hideCaption
      rows={changes}
      rowKey={({ id }) => id}
      columns={[
        {
          id: 'at',
          header: t('configure.mileage.history.decided'),
          cell: ({ at }) => writeDay(dayOf(at), locale),
        },
        { id: 'by', header: t('configure.mileage.history.by'), cell: ({ by }) => <Clip>{by.name}</Clip> },
        {
          id: 'vehicle',
          header: t('configure.mileage.history.vehicle'),
          cell: ({ vehicleKind }) => vehicleName(vehicleKind),
        },
        {
          id: 'before',
          header: t('configure.mileage.history.before'),
          cell: ({ vehicleKind, before, beforeUnit }) => amountOf(vehicleKind, priceIn(before, beforeUnit)),
        },
        {
          id: 'after',
          header: t('configure.mileage.history.after'),
          cell: ({ vehicleKind, after, afterUnit }) => (
            <strong>{amountOf(vehicleKind, priceIn(after, afterUnit))}</strong>
          ),
        },
        {
          id: 'from',
          header: t('configure.mileage.history.firstDay'),
          cell: ({ fromDay }) => writeDay(fromDay, locale),
        },
      ]}
    />
  )
}
