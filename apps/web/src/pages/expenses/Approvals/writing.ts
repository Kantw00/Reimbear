import {
  type DistanceUnit,
  formatAmount,
  formatDistance,
  formatPriceIn,
  isCurrencyCode,
  parsePlainAmount,
} from '@reimbear/core'
import { useMemo } from 'react'
import { merchantOf } from '../../../expenses/index.ts'
import { writeDay, writeRateDay } from '../../../i18n/days.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { writePercent } from '../../../i18n/percent.ts'
import type { ChangedField, SentExpense, Waiting } from './reports.ts'

/** How this screen writes days, amounts, countries and numbers of things, as the locale of the company does. */
export function useWriting() {
  const { t } = useTranslation()
  const locale = useLocale()
  return useMemo(() => {
    const money = (amount: number, currency: string) => formatAmount(amount, currency, locale)
    const percent = (hundredths: number) => writePercent(hundredths, locale)
    /**
     * A rate of exchange, which the server writes as `0.9512`, with every decimal that it has: what one unit of the
     * other currency is worth in that of the company.
     */
    const exchange = (rate: string, currency: string) => formatPriceIn(rate, currency, locale, { least: 0, most: 10 })
    const tax = (rate: string | null, amount: string) => (rate === null ? amount : `${rate}: ${amount}`)

    /** A day such as `2026-03-09`, which is the same everywhere, or a moment, on the calendar of the person. */
    const day = (at: string) => writeDay(at, locale, { year: 'unless-this-one' })

    /** What an official rate counts for: a day, or a month for one of the European Commission. */
    const rateDay = (source: string | null, day: string) =>
      writeRateDay({ source, day }, locale, { year: 'unless-this-one' })

    function country(code: string): string {
      return new Intl.DisplayNames(locale, { type: 'region', fallback: 'code' }).of(code) ?? code
    }

    /** An amount that the server wrote as `46.50`. */
    function decimal(text: string, currency: string | null): string {
      const amount = currency !== null && isCurrencyCode(currency) ? parsePlainAmount(text, currency) : null
      return amount === null || currency === null ? text : money(amount, currency)
    }

    /**
     * What was read or measured, as it stands beside what was sent. `currency` is the one that was read, and `unit` that
     * of the trip.
     */
    function read({ field, read }: ChangedField, currency: string | null, unit: DistanceUnit): string | null {
      if (read === null) return null
      if (field === 'spentOn' && /^\d{4}-\d{2}-\d{2}$/.test(read)) return day(read)
      if (field === 'country' && /^[A-Z]{2}$/.test(read)) return country(read)
      if (field === 'amount') return decimal(read, currency)
      if (field === 'distance') return formatDistance({ metres: Number(read) }, unit, locale)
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

    return { money, percent, exchange, tax, day, rateDay, country, read, countOf }
  }, [t, locale])
}

/** What an expense is called: its merchant, with its name in Latin letters, or its trip. */
export function nameOf(expense: SentExpense): string {
  const { trip } = expense
  return trip === null ? (merchantOf(expense) ?? '') : `${trip.from} – ${trip.to}`
}
