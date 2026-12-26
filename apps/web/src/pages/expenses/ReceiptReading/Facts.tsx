import { formatNumber } from '@reimbear/core'
import { writeDay } from '../../../i18n/days.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { DOLLARS_FOR_A_THOUSAND, dollarsIn, PRICES_READ_ON } from './price.ts'
import styles from './ReceiptReading.module.css'

type FactsProps = {
  provider: string
  /** The company pays the provider with a key of its own. */
  isOwn: boolean
  hasKey: boolean
}

/** What an administrator asks before they add the key. */
export function Facts({ provider, isOwn, hasKey }: FactsProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  return (
    <section className={styles.section} aria-labelledby="reading-facts">
      <h2 id="reading-facts">{t('configure.reading.facts.about')}</h2>
      <dl className={styles.facts}>
        {isOwn && (
          <div>
            <dt>{t('configure.reading.facts.cost')}</dt>
            <dd>
              {t('configure.reading.facts.costText', {
                provider,
                price: dollarsIn(locale, DOLLARS_FOR_A_THOUSAND),
                receipts: formatNumber(1000, locale),
                day: writeDay(PRICES_READ_ON, locale),
              })}
            </dd>
          </div>
        )}
        <div>
          <dt>{t(hasKey || !isOwn ? 'configure.reading.facts.away' : 'configure.reading.facts.until')}</dt>
          <dd>{t(hasKey || !isOwn ? 'configure.reading.facts.awayText' : 'configure.reading.facts.untilText')}</dd>
        </div>
        <div>
          <dt>{t('configure.reading.facts.decides')}</dt>
          <dd>{t('configure.reading.facts.decidesText')}</dd>
        </div>
      </dl>
    </section>
  )
}
