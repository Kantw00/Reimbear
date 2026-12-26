import { formatAmount, isCurrencyCode, parseAmount } from '@reimbear/core'
import { useMemo } from 'react'
import { useTranslation } from '../../../i18n/index.ts'
import type { ChangedField, SentExpense, Waiting } from './reports.ts'

/** How this screen writes days, amounts, countries and numbers of things, in the language of the interface. */
export function useWriting() {
  const { t, i18n } = useTranslation()
  const { language } = i18n
  return useMemo(() => {
    // The day comes before the month in every country where a company can keep its accounts.
    const locale = language === 'en' ? 'en-GB' : language
    const money = (amount: number, currency: string) => formatAmount(amount, currency, language)
    const percent = (hundredths: number) =>
      new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 2 }).format(hundredths / 10_000)
    /** A rate of exchange, which the server writes as `0.9512`, with every decimal that it has. */
    const exchange = (rate: string) =>
      new Intl.NumberFormat(language, { maximumFractionDigits: 10 }).format(rate as Intl.StringNumericLiteral)
    const tax = (rate: string | null, amount: string) => (rate === null ? amount : `${rate}: ${amount}`)

    /** A day such as `2026-03-09`, which is the same everywhere, or a moment, on the calendar of the person. */
    function day(at: string): string {
      const date = new Date(at)
      const zone = at.length === 10 ? { timeZone: 'UTC' } : {}
      const year = date.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' as const }
      return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', ...year, ...zone }).format(date)
    }

    function country(code: string): string {
      return new Intl.DisplayNames(locale, { type: 'region', fallback: 'code' }).of(code) ?? code
    }

    /** An amount that the server wrote as `46.50`. */
    function decimal(text: string, currency: string | null): string {
      const amount = currency !== null && isCurrencyCode(currency) ? parseAmount(text, currency) : null
      return amount === null || currency === null ? text : money(amount, currency)
    }

    /** What was read, as it stands beside what was sent. `currency` is the one that was read. */
    function read({ field, read }: ChangedField, currency: string | null): string | null {
      if (read === null) return null
      if (field === 'spentOn' && /^\d{4}-\d{2}-\d{2}$/.test(read)) return day(read)
      if (field === 'country' && /^[A-Z]{2}$/.test(read)) return country(read)
      if (field === 'amount') return decimal(read, currency)
      if (field !== 'taxes') return read
      if (read === '') return t('approvals.expense.none')
      // The tax at each rate: `2.6% 0.26, 8.1% 3.48`.
      return read
        .split(', ')
        .map((part) => {
          const { rate, amount } = /^(?:(?<rate>[\d.]+)% )?(?<amount>[\d.]+)$/.exec(part)?.groups ?? {}
          if (amount === undefined) return part
          return tax(rate === undefined ? null : percent(Math.round(Number(rate) * 100)), decimal(amount, currency))
        })
        .join(', ')
    }

    /** "2 reports and 1 expense" */
    function countOf(chosen: readonly Pick<Waiting, 'single'>[]): string {
      const expenses = chosen.filter(({ single }) => single).length
      const reports = chosen.length - expenses
      const parts = [
        ...(reports > 0 ? [t('approvals.count.reports', { count: reports })] : []),
        ...(expenses > 0 ? [t('approvals.count.expenses', { count: expenses })] : []),
      ]
      return new Intl.ListFormat(locale, { type: 'conjunction' }).format(parts)
    }

    return { money, percent, exchange, tax, day, country, read, countOf }
  }, [t, language])
}

/** What an expense is called: its merchant, with its name in Latin letters, or its trip. */
export function nameOf({ merchant, merchantLatin, trip }: SentExpense): string {
  if (trip !== null) return `${trip.from} – ${trip.to}`
  if (merchant === null) return merchantLatin ?? ''
  return merchantLatin === null || merchantLatin === merchant ? merchant : `${merchant} (${merchantLatin})`
}
