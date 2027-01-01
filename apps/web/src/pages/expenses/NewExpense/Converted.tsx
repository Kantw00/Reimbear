import { formatAmount, formatPriceIn } from '@reimbear/core'
import { useState } from 'react'
import { AmountField } from '../../../expenses/index.ts'
import { writeRateDay } from '../../../i18n/days.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import styles from './Converted.module.css'
import { asking, type Expense, type Form } from './form.ts'
import page from './NewExpense.module.css'
import type { Change } from './useDraft.ts'

type ConvertedProps = {
  form: Form
  paidIn: string
  expense: Expense | null
  companyCurrency: string
  change: Change
  error: string | undefined
}

/** So many units of a currency that the rate has figures to read: 1 euro, 100 yen, 10,000 rupiah. */
const UNITS = [1, 100, 10_000]

/**
 * What an amount in another currency is worth to the company. The server works it out, by the rate that a public source
 * gives for the day, unless the person says what their card was charged.
 */
export function Converted({ form, paidIn, expense, companyCurrency, change, error }: ConvertedProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const [asksCard, setAsksCard] = useState(form.charged !== null)

  // Until the server has answered for what is typed now, no amount is shown.
  const isCurrent =
    expense !== null &&
    expense.amount === form.amount &&
    expense.currency === form.currency &&
    expense.spentOn === form.spentOn
  const { rate, rateSource, rateDay } = isCurrent ? expense : { rate: null, rateSource: null, rateDay: null }
  const isRated = rateSource === 'ecb' || rateSource === 'ec-monthly' || rateSource === 'typed'
  const amount = form.charged ?? (isCurrent && isRated ? expense.companyAmount : null)
  const isComplete = form.amount !== null && form.spentOn !== null
  const hasNoRate = isCurrent && isComplete && expense.companyAmount === null
  const showsCard = asksCard || hasNoRate || form.charged !== null || error !== undefined

  function rateText(): string {
    if (form.charged !== null) return t('expenses.form.converted.card')
    if (hasNoRate) return t('expenses.form.converted.none', { currency: paidIn })
    if (rate !== null && isRated) {
      const units = UNITS.find((count) => Number(rate) * count >= 0.1) ?? 10_000
      const write = (value: number, currency: string) =>
        formatPriceIn(String(value), currency, locale, { significant: 6 })
      return t(`expenses.form.converted.${rateSource}`, {
        rate: `${write(units, paidIn)} = ${write(Number(rate) * units, companyCurrency)}`,
        day: rateDay && writeRateDay({ source: rateSource, day: rateDay }, locale),
      })
    }
    return t(isComplete ? 'expenses.form.converted.working' : 'expenses.form.converted.later')
  }

  return (
    <div className={`${page.wide} ${styles.converted}`} data-field="companyAmount">
      <div>
        <output aria-label={t('expenses.form.converted.label', { currency: companyCurrency })} className={styles.sum}>
          {amount === null ? `${companyCurrency} …` : formatAmount(amount, companyCurrency, locale)}
        </output>
        <p>{rateText()}</p>
      </div>
      {showsCard ? (
        <div className={styles.card}>
          <AmountField
            label={t('expenses.form.converted.cardLabel', { currency: companyCurrency })}
            hint={hasNoRate ? t('expenses.form.converted.cash') : undefined}
            currency={companyCurrency}
            value={form.charged}
            onChange={(charged) => change(() => ({ charged }))}
            onAsk={(isAsking) => change(asking('companyAmount', 'charged', isAsking))}
            error={error}
          />
          {!hasNoRate && (
            <button
              type="button"
              className={page.textButton}
              onClick={() => {
                setAsksCard(false)
                // With its question, whose message would keep the field here.
                change((now) => ({ charged: null, ...asking('companyAmount', 'charged', false)(now) }))
              }}
            >
              {t('expenses.form.converted.official')}
            </button>
          )}
        </div>
      ) : (
        <button type="button" className={page.textButton} onClick={() => setAsksCard(true)}>
          {t('expenses.form.converted.useCard')}
        </button>
      )}
    </div>
  )
}
