import { type AnyCountry, isCountry } from '@reimbear/core'
import { Link } from 'react-router'
import { api } from '../../../api/client.ts'
import { companyDay } from '../../../api/companyTime.ts'
import { useApi } from '../../../api/useApi.ts'
import { EXPENSE_PATHS } from '../../../app/expense-paths.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { PhotoIcon, RulesIcon } from '../../../icons/index.ts'
import { hasOwnMileage, ownTaxRates } from '../configure/entered.ts'
import { countryName } from '../configure/format.ts'
import styles from './FinishSetUp.module.css'

type FinishSetUpProps = {
  /** The country of the company, or null while it is not known. */
  country: AnyCountry | null
  isKeyMissing: boolean
}

/** The first thing on the page of an administrator, until the company has what Reimbear cannot bring itself. */
export function FinishSetUp({ country, isKeyMissing }: FinishSetUpProps) {
  if (country !== null && !isCountry(country)) return <WithoutRules country={country} isKeyMissing={isKeyMissing} />
  return isKeyMissing ? <KeyAlone /> : null
}

/** Where we have rules for the country, only the AI key can be missing. */
function KeyAlone() {
  const { t } = useTranslation()
  return (
    <section className={styles.setUp} aria-labelledby="set-up">
      <span className={styles.icon}>
        <PhotoIcon size={28} />
      </span>
      <div className={styles.words}>
        <h2 id="set-up">{t('expenses.home.setUp.title')}</h2>
        <p>{t('expenses.home.setUp.text')}</p>
      </div>
      <Link to={EXPENSE_PATHS.reading} className={styles.action}>
        {t('expenses.home.setUp.action')}
      </Link>
    </section>
  )
}

/** What the rules of a country would say, and where the company enters it instead. */
const ENTERED_AT = {
  taxes: `${EXPENSE_PATHS.accounting}#vat-rates`,
  mileage: EXPENSE_PATHS.mileageRates,
  retention: `${EXPENSE_PATHS.rules}#retention`,
} as const
type Missing = keyof typeof ENTERED_AT

/** What nobody has entered yet. What could not be asked is left out: it is not known to be missing. */
async function readMissing(): Promise<{ data: Missing[] }> {
  const [{ data: settings }, { data: mileage }] = await Promise.all([
    api.GET('/api/accounting-settings'),
    api.GET('/api/mileage/rates'),
  ])
  if (!settings) return { data: [] }
  const day = companyDay(settings)
  // A company that keeps its taxes as printed needs no rates.
  const { data: rates } =
    settings.taxMode === 'rates' ? await api.GET('/api/vat-rates', { params: { query: { day } } }) : {}
  const isMissing = {
    taxes: rates !== undefined && ownTaxRates(rates, day).length === 0,
    mileage: mileage !== undefined && !hasOwnMileage(mileage, day),
    retention: settings.retentionYears === null,
  }
  return { data: (Object.keys(ENTERED_AT) as Missing[]).filter((topic) => isMissing[topic]) }
}

function WithoutRules({ country, isKeyMissing }: { country: AnyCountry; isKeyMissing: boolean }) {
  const { t } = useTranslation()
  const locale = useLocale()
  const { data } = useApi(readMissing, [country])
  // All of it comes at once, so that nothing moves under a finger.
  if (data === null || (data.length === 0 && !isKeyMissing)) return null
  return (
    <section className={styles.setUp} aria-labelledby="set-up">
      <span className={styles.icon}>
        <RulesIcon size={28} />
      </span>
      <div className={styles.words}>
        <h2 id="set-up">{t('expenses.home.setUp.own.title')}</h2>
        <p>{t('expenses.home.setUp.own.text', { country: countryName(country, locale) })}</p>
      </div>
      <ul className={styles.missing}>
        {isKeyMissing && (
          <li>
            <p>
              <strong>{t('expenses.home.setUp.own.key.name')}</strong> {t('expenses.home.setUp.own.key.text')}
            </p>
            <Link to={EXPENSE_PATHS.reading}>{t('expenses.home.setUp.action')}</Link>
          </li>
        )}
        {data.map((topic) => (
          <li key={topic}>
            <p>
              <strong>{t(`expenses.home.setUp.own.${topic}.name`)}</strong> {t(`expenses.home.setUp.own.${topic}.text`)}
            </p>
            <Link to={ENTERED_AT[topic]}>{t(`expenses.home.setUp.own.${topic}.action`)}</Link>
          </li>
        ))}
      </ul>
    </section>
  )
}
