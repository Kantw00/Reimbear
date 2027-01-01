import { formatAmount } from '@reimbear/core'
import { Alert } from '../../../components/index.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { writePercent } from '../../../i18n/percent.ts'
import page from './NewExpense.module.css'
import type { Draft } from './useDraft.ts'

type DroppedProps = { dropped: Draft['dropped']; companyCurrency: string }

/** Says what went without being asked for, when the country, the currency or the amount changed, or the company its way. */
export function Dropped({ dropped, companyCurrency }: DroppedProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  if (dropped === null) return null
  const list = (items: string[]) => new Intl.ListFormat(locale).format(items)
  const write = (amount: number) => formatAmount(amount, dropped.currency, locale)
  const { lines, taxes, chargedAmount, isElsewhere } = dropped
  return (
    <Alert className={page.wide}>
      {lines.length > 0 && (
        <p>
          {t('expenses.form.dropped.vat', {
            lines: list(lines.map(({ vatRate, vat }) => `${writePercent(vatRate, locale)} (${write(vat)})`)),
          })}
        </p>
      )}
      {taxes.length > 0 && (
        <p>
          {t(`expenses.form.dropped.${isElsewhere ? 'taxes' : 'byRate'}`, {
            taxes: list(taxes.map(({ label, amount }) => `${label} (${write(amount)})`)),
          })}
        </p>
      )}
      {chargedAmount !== null && (
        <p>{t('expenses.form.dropped.charged', { amount: formatAmount(chargedAmount, companyCurrency, locale) })}</p>
      )}
    </Alert>
  )
}
