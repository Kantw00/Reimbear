import { formatAmount } from '@reimbear/core'
import { Alert } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import page from './NewExpense.module.css'
import { percentIn } from './percent.ts'
import type { Draft } from './useDraft.ts'

type DroppedProps = { dropped: Draft['dropped']; companyCurrency: string }

/** Says what went without being asked for, when the country, the currency or the amount changed. */
export function Dropped({ dropped, companyCurrency }: DroppedProps) {
  const { t, i18n } = useTranslation()
  const { language } = i18n
  if (dropped === null) return null
  const list = (items: string[]) => new Intl.ListFormat(language).format(items)
  const write = (amount: number) => formatAmount(amount, dropped.currency, language)
  const { lines, taxes, chargedAmount } = dropped
  return (
    <Alert className={page.wide}>
      {lines.length > 0 && (
        <p>
          {t('expenses.form.dropped.vat', {
            lines: list(lines.map(({ vatRate, vat }) => `${percentIn(language, vatRate)} (${write(vat)})`)),
          })}
        </p>
      )}
      {taxes.length > 0 && (
        <p>
          {t('expenses.form.dropped.taxes', {
            taxes: list(taxes.map(({ label, amount }) => `${label} (${write(amount)})`)),
          })}
        </p>
      )}
      {chargedAmount !== null && (
        <p>{t('expenses.form.dropped.charged', { amount: formatAmount(chargedAmount, companyCurrency, language) })}</p>
      )}
    </Alert>
  )
}
