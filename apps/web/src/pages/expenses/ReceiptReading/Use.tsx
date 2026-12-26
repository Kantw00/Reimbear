import { formatNumber } from '@reimbear/core'
import { Table } from '../../../components/index.ts'
import type { Month } from '../../../expenses/reading/readingRoutes.ts'
import { writeDay } from '../../../i18n/days.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { dollarsIn, PRICES_READ_ON } from './price.ts'
import styles from './ReceiptReading.module.css'

type UseProps = { months: readonly Month[]; provider: string; isOwn: boolean }

/** What was read each month and, for a company that pays for its own key, about what it cost. */
export function Use({ months, provider, isOwn }: UseProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const write = (value: number) => formatNumber(value, locale)
  const named = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' })
  const title = t('configure.reading.use.title')
  return (
    <section className={styles.section} aria-labelledby="reading-use">
      <h2 id="reading-use">{title}</h2>
      {months.length === 0 ? (
        <p className={styles.quiet}>{t('configure.reading.use.none')}</p>
      ) : (
        <>
          <Table
            caption={title}
            hideCaption
            className={styles.months}
            rows={months.toSorted((one, other) => other.month.localeCompare(one.month))}
            rowKey={({ month }) => month}
            columns={[
              {
                id: 'month',
                header: t('configure.reading.use.month'),
                cell: ({ month }) => named.format(new Date(month)),
              },
              { id: 'read', header: t('configure.reading.use.read'), align: 'end', cell: ({ read }) => write(read) },
              {
                id: 'failed',
                header: t('configure.reading.use.failed'),
                align: 'end',
                cell: ({ failed }) => write(failed),
              },
              {
                id: 'tokens',
                header: t('configure.reading.use.tokens'),
                align: 'end',
                cell: ({ inputTokens, outputTokens }) => write(inputTokens + outputTokens),
              },
              ...(isOwn
                ? [
                    {
                      id: 'cost',
                      header: t('configure.reading.use.cost'),
                      align: 'end' as const,
                      cell: ({ estimatedDollars }: Month) => dollarsIn(locale, Number(estimatedDollars)),
                    },
                  ]
                : []),
            ]}
          />
          {isOwn && (
            <p className={styles.quiet}>
              {t('configure.reading.use.note', { provider, day: writeDay(PRICES_READ_ON, locale) })}
            </p>
          )}
        </>
      )}
    </section>
  )
}
