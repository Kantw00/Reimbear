import { formatNumber } from '@reimbear/core'
import { budgetShares } from '../../../expenses/reading/budgetShares.ts'
import type { ReadingStatus } from '../../../expenses/reading/readingRoutes.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { dollarsIn, whatFor } from './price.ts'
import styles from './ReceiptReading.module.css'

type LimitsProps = { status: ReadingStatus; provider: string; isOwn: boolean }

/** How much is read at most, for those who see the limits and do not set them. With the key of the installation, that is everybody, and nobody pays. */
export function Limits({ status, provider, isOwn }: LimitsProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const { dailyPerPerson = 0, monthlyTokenLimit = 0 } = status
  const write = (value: number) => formatNumber(value, locale)
  const reach = whatFor(monthlyTokenLimit)
  return (
    <section className={styles.section} aria-labelledby="reading-budget">
      <h2 id="reading-budget">{t('configure.reading.budget.title')}</h2>
      <p className={styles.quiet}>
        {t(
          isOwn ? 'configure.reading.budget.text' : 'configure.reading.budget.textOfInstallation',
          budgetShares(locale),
        )}
      </p>
      <dl className={styles.facts}>
        <div>
          <dt>{t('configure.reading.budget.day')}</dt>
          <dd>{write(dailyPerPerson)}</dd>
        </div>
        <div>
          <dt>{t('configure.reading.budget.month')}</dt>
          <dd>{write(monthlyTokenLimit)}</dd>
          <dd>
            {isOwn
              ? t('configure.reading.budget.monthHint', {
                  provider,
                  receipts: write(reach.receipts),
                  price: dollarsIn(locale, reach.dollars),
                })
              : t('configure.reading.budget.monthHintOfInstallation', { receipts: write(reach.receipts) })}
          </dd>
        </div>
      </dl>
    </section>
  )
}
