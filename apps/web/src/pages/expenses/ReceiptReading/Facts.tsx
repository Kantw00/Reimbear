import { useTranslation } from '../../../i18n/index.ts'
import { DOLLARS_FOR_A_THOUSAND, dayIn, dollarsIn, PRICES_READ_ON } from './price.ts'
import styles from './ReceiptReading.module.css'

type FactsProps = {
  provider: string
  /** The company pays the provider with a key of its own. */
  isOwn: boolean
  hasKey: boolean
}

/** What an administrator asks before they add the key. */
export function Facts({ provider, isOwn, hasKey }: FactsProps) {
  const { t, i18n } = useTranslation()
  const { language } = i18n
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
                price: dollarsIn(language, DOLLARS_FOR_A_THOUSAND),
                receipts: new Intl.NumberFormat(language).format(1000),
                day: dayIn(language, PRICES_READ_ON),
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
