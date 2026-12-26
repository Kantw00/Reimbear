import { type Country, todayIn } from '@reimbear/core'
import { Link } from 'react-router'
import { api } from '../../../api/client.ts'
import { useErrorText } from '../../../api/errors.ts'
import { useApi } from '../../../api/useApi.ts'
import { EXPENSE_PATHS } from '../../../app/expense-paths.ts'
import { Badge, Skeleton } from '../../../components/index.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { writePercent } from '../../../i18n/percent.ts'
import { Section } from '../configure/ConfigurePage.tsx'
import listStyles from '../configure/configure.module.css'
import { countryName } from '../configure/format.ts'
import { Sources } from '../configure/Sources.tsx'
import type { AccountingSettings } from '../configure/types.ts'
import styles from './Rules.module.css'

/** The country of the accounts: its rates of today, who checked its rules, and where they were read. */
export function CountryRules({ settings }: { settings: AccountingSettings }) {
  const { t } = useTranslation()
  const locale = useLocale()
  const { country, currency, countryRules } = settings
  const name = countryName(country, locale)
  const checked = countryRules.checked ? 'checked' : 'unchecked'
  return (
    <Section id="country" title={t('configure.rules.country.title')} text={t('configure.rules.country.abroad')}>
      <div className={styles.country}>
        <div className={styles.countryPart}>
          <h3>{`${name}, ${currency}`}</h3>
          <p className={listStyles.muted}>{t('configure.rules.country.fixed')}</p>
          <Badge tone={countryRules.checked ? 'success' : 'warning'}>{t(`configure.parts.${checked}`)}</Badge>
          <p>{t(`configure.rules.country.${checked}`)}</p>
        </div>
        <div className={styles.countryPart}>
          <h3>{t('configure.rules.country.vat', { country: name })}</h3>
          <RatesOfToday country={country as Country} />
          <p className={listStyles.muted}>
            {t('configure.rules.country.vatOther')}{' '}
            <Link to={EXPENSE_PATHS.accounting}>{t('configure.rules.country.vatLink')}</Link>
          </p>
        </div>
        <div className={styles.countryPart}>
          <h3>{t('configure.rules.country.mileage')}</h3>
          <p className={listStyles.muted}>
            {t('configure.rules.country.mileageText')}{' '}
            <Link to={EXPENSE_PATHS.mileageRates}>{t('configure.rules.country.mileageLink')}</Link>
          </p>
        </div>
      </div>
      <details className={styles.sourceList} open>
        <summary>{t('configure.rules.country.sources')}</summary>
        <Sources sources={countryRules.sources} />
      </details>
    </Section>
  )
}

function RatesOfToday({ country }: { country: Country }) {
  const { t } = useTranslation()
  const locale = useLocale()
  const errorText = useErrorText()
  const day = todayIn(country, new Date())
  const { data, code } = useApi(() => api.GET('/api/vat-rates', { params: { query: { day } } }), [day])
  if (code !== null) return <p>{errorText(code)}</p>
  if (data === null) return <Skeleton lines={3} width="100%" />
  if (data.country === null) return <p>{t('configure.accounting.vat.unknown')}</p>
  const { standard, reduced } = data.country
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
