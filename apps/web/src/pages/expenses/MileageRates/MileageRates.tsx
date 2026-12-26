import { type Country, todayIn } from '@reimbear/core'
import { useState } from 'react'
import { api } from '../../../api/client.ts'
import { useApi } from '../../../api/useApi.ts'
import { Alert, Table, type TableColumn } from '../../../components/index.ts'
import { writeDay } from '../../../i18n/days.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { Clip } from '../configure/ArchivedList.tsx'
import { ConfigurePage, focusSection, Section } from '../configure/ConfigurePage.tsx'
import listStyles from '../configure/configure.module.css'
import { countryName, ratePerKm } from '../configure/format.ts'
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
import { decisionOn, officialOf, officialRangeOf, VEHICLES } from './rates.ts'
import { TripDistance } from './TripDistance.tsx'
import { useRateWords } from './useRateWords.ts'
import { VehicleRate } from './VehicleRate.tsx'

/** What a kilometre pays, for each vehicle: the official rate of the country, or the one that the company sets. */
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
  // The day in the country of the company, as the server counts it.
  const today = todayIn(settings.country as Country, new Date())
  const [changed, setChanged] = useState<{ vehicle: VehicleKind; back: boolean } | null>(null)
  const [removedId, setRemovedId] = useState<string | null>(null)
  // As it is now: somebody else can change it while the dialog is open.
  const removed = rates.find(({ id }) => id === removedId)
  const optionsOf = (vehicle: VehicleKind) => country.options.filter((option) => option.vehicle === vehicle)
  /** The official rate is only named: what it was when a decision was taken is not known here. */
  const amountOf: AmountOf = (vehicle, perKm) =>
    perKm !== null
      ? ratePerKm(perKm, currency, locale)
      : t(`configure.mileage.${optionsOf(vehicle).length > 0 ? 'official' : 'none'}`)
  const mayRemove = ({ fromDay }: ListedRate) => isAdmin || fromDay >= today
  return (
    <>
      {country.options.length === 0 && (
        <Alert kind="warning" title={t('configure.mileage.noOfficial.title')}>
          {t('configure.mileage.noOfficial.text')}
        </Alert>
      )}
      <Section
        id="today"
        title={t('configure.mileage.today')}
        text={country.options.length > 0 && !country.checked && t('configure.mileage.unchecked')}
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
          dayOf={(at) => todayIn(settings.country as Country, new Date(at))}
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

/** What a kilometre pays, as the tables write it. */
type AmountOf = (vehicle: VehicleKind, perKm: string | null) => string

type DecisionsProps = {
  rates: ListedRate[]
  amountOf: AmountOf
  currency: string
  today: string
  mayRemove: (rate: ListedRate) => boolean
  onRemove: (rate: ListedRate) => void
}

/** What the company decided and did not take back, from the latest day. */
function Decisions({ rates, amountOf, currency, today, mayRemove, onRemove }: DecisionsProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const { vehicleName } = useRateWords(currency)
  const stateOf = (rate: ListedRate) =>
    rate.fromDay > today ? 'later' : decisionOn(rates, rate.vehicleKind, today)?.id === rate.id ? 'current' : 'replaced'
  const columns: TableColumn<ListedRate>[] = [
    {
      id: 'vehicle',
      header: t('configure.mileage.history.vehicle'),
      cell: ({ vehicleKind }) => vehicleName(vehicleKind),
    },
    {
      id: 'rate',
      header: t('configure.mileage.decisions.rate'),
      cell: ({ vehicleKind, perKm }) => amountOf(vehicleKind, perKm),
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
          cell: ({ vehicleKind, before }) => amountOf(vehicleKind, before),
        },
        {
          id: 'after',
          header: t('configure.mileage.history.after'),
          cell: ({ vehicleKind, after }) => <strong>{amountOf(vehicleKind, after)}</strong>,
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
