import { isCountry } from '@reimbear/core'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { api } from '../../../api/client.ts'
import { companyDay } from '../../../api/companyTime.ts'
import { useErrorText } from '../../../api/errors.ts'
import { useApi } from '../../../api/useApi.ts'
import { EXPENSE_PATHS } from '../../../app/expense-paths.ts'
import { Badge, Skeleton } from '../../../components/index.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { writePercent } from '../../../i18n/percent.ts'
import { Section } from '../configure/ConfigurePage.tsx'
import listStyles from '../configure/configure.module.css'
import { hasOwnMileage, ownTaxRates } from '../configure/entered.ts'
import { countryName } from '../configure/format.ts'
import { Sources } from '../configure/Sources.tsx'
import type { AccountingSettings, RuleSource, VatRates } from '../configure/types.ts'
import { fileKindOf } from '../Payments/paymentFiles.ts'
import styles from './Rules.module.css'

/** Who a rule comes from: us with its source, the company, or nobody yet. */
type State = 'ours' | 'yours' | 'missing'
const TONES = { ours: 'neutral', yours: 'accent', missing: 'warning' } as const

/** What we know about the country of the company, what the company entered, and what nobody has: a line for each topic. */
export function CountryRules({ settings }: { settings: AccountingSettings }) {
  const { t } = useTranslation()
  const locale = useLocale()
  const { country, currency, countryRules } = settings
  const checked = countryRules.checked ? 'checked' : 'unchecked'
  const hasRules = isCountry(country)
  return (
    <Section id="country" title={t('configure.rules.country.title')} text={t('configure.rules.country.abroad')}>
      <div className={styles.countryPart}>
        <h3>{`${countryName(country, locale)}, ${currency}`}</h3>
        <p className={listStyles.muted}>{t('configure.rules.country.fixed')}</p>
        {/* Nobody can check what is not there. */}
        {hasRules && (
          <Badge tone={countryRules.checked ? 'success' : 'warning'}>{t(`configure.parts.${checked}`)}</Badge>
        )}
        <p>{t(hasRules ? `configure.rules.country.${checked}` : 'configure.rules.country.none')}</p>
      </div>
      <ul className={styles.topics}>
        <Taxes settings={settings} />
        <Mileage settings={settings} />
        <Retention settings={settings} />
        <BankFiles country={country} currency={currency} />
      </ul>
    </Section>
  )
}

type TopicProps = {
  name: string
  /** Null while it is not known. */
  state: State | null
  /** Where our rule was read. */
  sources?: readonly RuleSource[] | false
  topic?: 'vat' | 'mileage' | 'retention'
  /** Where the company enters its own. */
  link?: { to: string; text: string }
  children: ReactNode
}

function Topic({ name, state, sources = false, topic, link, children }: TopicProps) {
  const { t } = useTranslation()
  return (
    <li>
      <h3>{name}</h3>
      <div className={styles.topicText}>
        {children}
        {link && <Link to={link.to}>{link.text}</Link>}
        {sources && topic && <Sources sources={sources} topic={topic} />}
      </div>
      {state && <Badge tone={TONES[state]}>{t(`configure.rules.country.state.${state}`)}</Badge>}
    </li>
  )
}

type OfSettings = { settings: AccountingSettings }

function Taxes({ settings }: OfSettings) {
  const { t } = useTranslation()
  const locale = useLocale()
  const errorText = useErrorText()
  const day = companyDay(settings)
  const { data, code } = useApi(() => api.GET('/api/vat-rates', { params: { query: { day } } }), [day])
  const name = t('configure.rules.country.taxes.name')
  const link = { to: `${EXPENSE_PATHS.accounting}#vat-rates`, text: t('configure.rules.country.taxes.action') }
  if (settings.taxMode === 'printed') {
    return (
      <Topic name={name} state="yours">
        <p>{t('configure.rules.country.taxes.printed')}</p>
      </Topic>
    )
  }
  if (data === null) {
    return (
      <Topic name={name} state={null} link={link}>
        {code === null ? <Skeleton lines={1} width="100%" /> : <p>{errorText(code)}</p>}
      </Topic>
    )
  }
  const own = ownTaxRates(data, day)
  const state = data.country ? 'ours' : own.length > 0 ? 'yours' : 'missing'
  const rates = new Intl.ListFormat(locale).format(own.map(({ rate }) => writePercent(rate, locale)))
  return (
    <Topic
      name={name}
      state={state}
      sources={state === 'ours' && settings.countryRules.sources}
      topic="vat"
      link={link}
    >
      {data.country && <RatesOfToday rates={data.country} />}
      {data.country && <p>{t('configure.rules.country.taxes.ours')}</p>}
      {own.length > 0 && <p>{t('configure.rules.country.taxes.yours', { rates })}</p>}
      {state === 'missing' && (
        <p>
          {t(
            // The rates of a country with rules can be unknown for a day, which says nothing on what the company claims.
            isCountry(settings.country) ? 'configure.accounting.vat.unknown' : 'configure.rules.country.taxes.missing',
          )}
        </p>
      )}
    </Topic>
  )
}

function RatesOfToday({ rates: { standard, reduced } }: { rates: NonNullable<VatRates['country']> }) {
  const { t } = useTranslation()
  const locale = useLocale()
  return (
    <dl className={styles.rates}>
      <div>
        <dt>{t('configure.accounting.vat.standard')}</dt>
        <dd>{writePercent(standard, locale)}</dd>
      </div>
      {reduced.map((rate) => (
        <div key={rate}>
          <dt>{t('configure.accounting.vat.reduced')}</dt>
          <dd>{writePercent(rate, locale)}</dd>
        </div>
      ))}
    </dl>
  )
}

function Mileage({ settings }: OfSettings) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const { data, code } = useApi(() => api.GET('/api/mileage/rates'), [])
  const name = t('configure.rules.country.mileage.name')
  const link = { to: EXPENSE_PATHS.mileageRates, text: t('configure.rules.country.mileage.action') }
  if (data === null) {
    return (
      <Topic name={name} state={null} link={link}>
        {code === null ? <Skeleton lines={1} width="100%" /> : <p>{errorText(code)}</p>}
      </Topic>
    )
  }
  const isOurs = data.country.options.length > 0
  const isOwn = hasOwnMileage(data, companyDay(settings))
  const state = isOurs ? 'ours' : isOwn ? 'yours' : 'missing'
  return (
    <Topic name={name} state={state} sources={isOurs && settings.countryRules.sources} topic="mileage" link={link}>
      {isOurs && <p>{t('configure.rules.country.mileage.ours')}</p>}
      {isOwn && <p>{t('configure.rules.country.mileage.yours')}</p>}
      {state === 'missing' && <p>{t('configure.rules.country.mileage.missing')}</p>}
    </Topic>
  )
}

function Retention({ settings: { retentionYears: years, countryRules } }: OfSettings) {
  const { t } = useTranslation()
  const { retentionYears: least, sources } = countryRules
  const isConfirmed = sources.some(({ topic, confirmed }) => topic === 'retention' && confirmed)
  const state = least !== null ? 'ours' : years !== null ? 'yours' : 'missing'
  return (
    <Topic
      name={t('configure.rules.country.retention.name')}
      state={state}
      sources={state === 'ours' && sources}
      topic="retention"
      link={{ to: `${EXPENSE_PATHS.rules}#retention`, text: t('configure.rules.country.retention.action') }}
    >
      {least !== null && (
        <p>{t(`configure.rules.country.retention.${isConfirmed ? 'ours' : 'unconfirmed'}`, { count: least })}</p>
      )}
      {years !== null && years !== least && <p>{t('configure.rules.country.retention.yours', { count: years })}</p>}
      {state === 'missing' && <p>{t('configure.rules.country.retention.missing')}</p>}
    </Topic>
  )
}

/** Files for the bank exist for the countries that we have rules for, in two currencies. Everybody else has the list. */
function BankFiles({ country, currency }: { country: string; currency: string }) {
  const { t } = useTranslation()
  const hasFile = isCountry(country) && fileKindOf(currency) === 'pain.001'
  return (
    <Topic name={t('configure.rules.country.bank.name')} state="ours">
      <p>{hasFile ? t('configure.rules.country.bank.file', { currency }) : t('configure.rules.country.bank.list')}</p>
    </Topic>
  )
}
