import { formatAmount } from '@reimbear/core'
import { classNames } from '../../components/classNames.ts'
import { VisuallyHidden } from '../../components/index.ts'
import { useLocale, useTranslation } from '../../i18n/index.ts'
import styles from './Amount.module.css'

type AmountProps = {
  /** What was paid, in the smallest unit of its currency. An expense that is not finished can lack both. */
  amount: number | null
  currency: string | null
  /** What it is worth in the currency of the company. Null while no rate gives it. */
  companyAmount?: number | null
  companyCurrency?: string
  className?: string | undefined
}

/**
 * An amount with its currency. One that was paid in another currency than that of the company stands beside what the
 * company counts. It keeps to one line, for the lists.
 */
export function Amount({ amount, currency, companyAmount = null, companyCurrency, className }: AmountProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const write = (value: number, of: string) => formatAmount(value, of, locale)
  const paid = amount === null || currency === null ? null : write(amount, currency)
  const counted =
    companyAmount === null || companyCurrency === undefined || companyCurrency === currency
      ? null
      : write(companyAmount, companyCurrency)
  if (paid === null && counted === null) return <span className={styles.none}>{t('expenses.parts.amount.none')}</span>
  return (
    <span className={classNames(styles.amount, className)}>
      <strong>{counted ?? paid}</strong>{' '}
      {counted !== null && paid !== null && (
        <small>
          <VisuallyHidden>{t('expenses.parts.amount.paid')}</VisuallyHidden> {paid}
        </small>
      )}
    </span>
  )
}
