import { can, formatAmount, formatFigures } from '@reimbear/core'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { api } from '../../../api/client.ts'
import { useCompany } from '../../../api/company.tsx'
import { useErrorText } from '../../../api/errors.ts'
import { useApi } from '../../../api/useApi.ts'
import { EXPENSE_PATHS } from '../../../app/expense-paths.ts'
import { Alert, Button, Skeleton } from '../../../components/index.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import styles from './Calculation.module.css'
import { Paper } from './Paper.tsx'
import { type Part, partsOf } from './parts.ts'
import { RateSource } from './RateSource.tsx'
import type { Estimate, Me, Option, Settings, Vehicle } from './trip.ts'
import type { EstimateState } from './useEstimate.ts'
import { classWords, countryWords, distanceWords, rateWords } from './words.ts'
import { YearOnScale } from './YearOnScale.tsx'

type CalculationProps = EstimateState & {
  /** From where to where, as a person says it. */
  way: string
  metres: number | null
  spentOn: string | null
  vehicle: Vehicle | undefined
  settings: Settings
  /** What pays this vehicle on that day. */
  option: Option | undefined
  /** The class of the vehicle decides on the rate, and is not known. */
  lacksClass: boolean
  onChooseClass: () => void
}

/** The amount as the server gives it, with the rule behind it, or what keeps it from being there. */
export function Calculation({ way, metres, spentOn, vehicle, settings, option, ...rest }: CalculationProps) {
  const { lacksClass, estimate, code, loading, retry, onChooseClass } = rest
  const { t } = useTranslation()
  const locale = useLocale()
  const { current } = useCompany()
  const trip = estimate && metres !== null ? { metres, metresBefore: estimate.metresBefore } : null
  const parts = estimate && trip ? partsOf(estimate.rule, trip) : []

  function ruleWords(): ReactNode {
    if (!option) return null
    if (option.source === 'company') return t('expenses.mileage.rule.own', { company: current?.name ?? '' })
    const country = countryWords(locale, settings.country)
    return t(`expenses.mileage.rule.${option.rule.kind}`, {
      of: [country, classWords(t, locale, option)].filter(Boolean).join(', '),
    })
  }

  function whyWords(currency: string, { metres, scale, paid }: NonNullable<Estimate['year']>): string {
    return t('expenses.mileage.slip.why', {
      year: spentOn?.slice(0, 4),
      distance: distanceWords(locale, metres),
      scale: formatAmount(scale, currency, locale),
      paid: formatAmount(paid, currency, locale),
    })
  }

  return (
    <section aria-label={t('expenses.mileage.slip.label')} className={styles.result}>
      <Paper>
        <div className={styles.slip}>
          <h2>{way}</h2>
          {estimate && (
            <Parts
              caption={ruleWords()}
              parts={parts}
              currency={estimate.currency}
              setsRight={estimate.year && estimate.amount - estimate.year.alone}
            />
          )}
          {loading && <Skeleton lines={2} />}
          <output aria-label={t('expenses.mileage.slip.amount')} className={estimate ? styles.amount : undefined}>
            {estimate && formatAmount(estimate.amount, estimate.currency, locale)}
            {loading && <Skeleton shape="block" height="2.375rem" width="70%" />}
            {!estimate && !loading && code === null && t('expenses.mileage.slip.waiting')}
          </output>
          {estimate?.year && spentOn !== null && <p>{whyWords(estimate.currency, estimate.year)}</p>}
        </div>
      </Paper>
      {code === 'MILEAGE_RATE_MISSING' && <NoRate lacksClass={lacksClass} onChooseClass={onChooseClass} />}
      {code !== null && code !== 'MILEAGE_RATE_MISSING' && <NoAmount code={code} onRetry={retry} />}
      {estimate && option && vehicle && (
        <RateSource
          {...{ option, vehicle, spentOn }}
          rule={estimate.rule}
          countryRules={settings.countryRules}
          key={`${vehicle.kind} ${option.source}`}
        />
      )}
      {estimate?.rule.kind === 'scale' &&
        trip &&
        spentOn !== null &&
        (estimate.metresBefore > 0 || parts.length > 1) && (
          <YearOnScale rule={estimate.rule} trip={trip} year={spentOn.slice(0, 4)} />
        )}
    </section>
  )
}

type PartsProps = {
  caption: ReactNode
  parts: Part[]
  currency: string
  /** What the trip gets or loses beside its parts, because another one of the year was taken back. */
  setsRight?: number | null | undefined
}

function Parts({ caption, parts, currency, setsRight }: PartsProps) {
  const { t } = useTranslation()
  const locale = useLocale()

  function words(part: Part): string {
    if (part.kind === 'step') {
      return t('expenses.mileage.slip.step', { distance: distanceWords(locale, part.at) })
    }
    const { metres, perKm } = part
    const values = { distance: distanceWords(locale, metres), rate: rateWords(locale, perKm) }
    return t('expenses.mileage.slip.part', values)
  }

  return (
    <table>
      <caption>{caption}</caption>
      <tbody>
        {parts.map((part) => (
          <tr key={part.kind === 'step' ? `step ${part.at}` : part.perKm}>
            <th scope="row">{words(part)}</th>
            {/* The currency stands with the total. */}
            <td>{formatFigures(part.amount, currency, locale)}</td>
          </tr>
        ))}
        {setsRight != null && (
          <tr>
            <th scope="row">{t('expenses.mileage.slip.setsRight')}</th>
            <td>{formatFigures(setsRight, currency, locale)}</td>
          </tr>
        )}
      </tbody>
    </table>
  )
}

/** No rate for this vehicle on this day: who can set one, or what the vehicle lacks. */
function NoRate({ lacksClass, onChooseClass }: { lacksClass: boolean; onChooseClass: () => void }) {
  const { t } = useTranslation()
  const { current } = useCompany()
  const mayChange = can(current?.roles ?? [], 'mileage-rate.manage')
  const manager = useApi<Me>(async () => (mayChange ? {} : api.GET('/api/people/me')), [mayChange]).data?.manager

  if (lacksClass) {
    return (
      <Alert kind="warning" title={t('expenses.mileage.missing.title')}>
        <p>{t('expenses.mileage.missing.class')}</p>
        <Button variant="secondary" onClick={onChooseClass} className={styles.inAlert}>
          {t('expenses.mileage.missing.choose')}
        </Button>
      </Alert>
    )
  }
  return (
    <Alert kind="warning" title={t('expenses.mileage.missing.title')}>
      {t('expenses.mileage.missing.text', { company: current?.name ?? '' })}{' '}
      {mayChange ? (
        <Link to={EXPENSE_PATHS.mileageRates}>{t('expenses.mileage.missing.set')}</Link>
      ) : manager ? (
        t('expenses.mileage.missing.ask', { name: manager.name })
      ) : (
        t('expenses.mileage.missing.askAny')
      )}
    </Alert>
  )
}

function NoAmount({ code, onRetry }: { code: string; onRetry: () => Promise<void> }) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  return (
    <Alert kind="warning">
      <p>{errorText(code)}</p>
      {code === 'UNKNOWN' && (
        <Button variant="secondary" onClick={() => void onRetry()} className={styles.inAlert}>
          {t('expenses.mileage.slip.retry')}
        </Button>
      )}
    </Alert>
  )
}
