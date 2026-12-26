import { can } from '@reimbear/core'
import { Link } from 'react-router'
import { api } from '../../../api/client.ts'
import { useCompany } from '../../../api/company.tsx'
import { useApi } from '../../../api/useApi.ts'
import { EXPENSE_PATHS } from '../../../app/expense-paths.ts'
import { writeDay } from '../../../i18n/days.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import styles from './Calculation.module.css'
import type { Estimate, Option, OwnRates, Vehicle } from './trip.ts'

type Source = { topic: string; url: string; readOn: string; confirmed: boolean }

type RateSourceProps = {
  option: Option
  /** The rule as it is applied to this vehicle. */
  rule: Estimate['rule']
  vehicle: Vehicle
  spentOn: string | null
  countryRules: { checked: boolean; sources: Source[] } | undefined
}

const firstRate = (rule: Estimate['rule']) => (rule.kind === 'rate' ? rule.perKm : rule.bands[0]?.perKm)

/** Who sets the rate, what it leaves out and, for whoever may change it, the way to do so. */
export function RateSource({ option, rule, vehicle, spentOn, countryRules }: RateSourceProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const { current } = useCompany()
  const mayChange = can(current?.roles ?? [], 'mileage-rate.manage')
  const isOwn = option.source === 'company'
  // Only those who may change the rates may ask who set them.
  const rates = useApi<OwnRates>(
    async () => (isOwn && mayChange ? api.GET('/api/mileage/rates') : {}),
    [isOwn, mayChange],
  ).data
  const company = current?.name ?? ''
  const day = (value: string) => writeDay(value, locale)

  function whoSetIt(): string {
    if (!isOwn) return t('expenses.mileage.source.official')
    const inForce = rates?.rates
      .filter(({ vehicleKind, fromDay }) => vehicleKind === vehicle.kind && spentOn !== null && fromDay <= spentOn)
      .sort((one, other) => one.fromDay.localeCompare(other.fromDay))
      .at(-1)
    if (!inForce) return t('expenses.mileage.source.own', { company })
    return t('expenses.mileage.source.ownBy', { name: inForce.setBy.name, company, day: day(inForce.fromDay) })
  }

  const isPaidMore = !isOwn && vehicle.electric && firstRate(rule) !== firstRate(option.rule)
  const isOutdated = option.knownUntil !== null && spentOn !== null && spentOn > option.knownUntil
  return (
    <div className={styles.notes}>
      <p>
        {whoSetIt()}{' '}
        {mayChange ? (
          <Link to={EXPENSE_PATHS.mileageRates}>{t('expenses.mileage.source.change')}</Link>
        ) : (
          t('expenses.mileage.source.who')
        )}
      </p>
      {isPaidMore && <p>{t('expenses.mileage.notes.electric')}</p>}
      {rule.includesFuel === false && <p>{t('expenses.mileage.notes.fuel')}</p>}
      {rule.roundsUpKilometre && <p>{t('expenses.mileage.notes.roundsUp')}</p>}
      {isOutdated && <p>{t('expenses.mileage.notes.knownUntil', { day: day(option.knownUntil ?? '') })}</p>}
      {!isOwn && countryRules && <Documents {...countryRules} />}
    </div>
  )
}

/** The address of a document, short enough to read: its site and its last part. */
function shortAddress(address: string): string {
  const { hostname, pathname } = new URL(address)
  const parts = pathname.split('/').filter((part) => part !== '')
  const site = hostname.replace(/^www\./, '')
  return [site, ...(parts.length > 1 ? ['…'] : []), ...parts.slice(-1)].join('/')
}

function Documents({ checked, sources }: { checked: boolean; sources: Source[] }) {
  const { t } = useTranslation()
  const locale = useLocale()
  const read = sources.filter(({ topic, confirmed }) => topic === 'mileage' && confirmed)
  if (read.length === 0) return null
  return (
    <details>
      <summary>{t('expenses.mileage.source.documents')}</summary>
      <ul>
        {read.map(({ url, readOn }) => (
          <li key={url}>
            <a href={url} target="_blank" rel="noreferrer">
              {shortAddress(url)}
            </a>
            , {t('expenses.mileage.source.readOn', { day: writeDay(readOn, locale) })}
          </li>
        ))}
      </ul>
      {!checked && <p>{t('expenses.mileage.source.unchecked')}</p>}
    </details>
  )
}
