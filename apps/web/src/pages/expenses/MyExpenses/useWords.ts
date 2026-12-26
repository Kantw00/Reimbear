import { useMemo } from 'react'
import { useTranslation } from '../../../i18n/index.ts'
import { nameOf, type OwnExpense } from './items.ts'
import type { Category, Expense, Receipt } from './load.ts'

/** Days are written with the day first, as everywhere in the countries that Reimbear knows. */
const localeOf = (language: string) => (language === 'en' ? 'en-GB' : language)

/** How this page writes the days, the names and the places of what it lists. */
export function useWords(categories: ReadonlyMap<string, Category>, receipts: ReadonlyMap<string, Receipt>) {
  const { t, i18n } = useTranslation()
  return useMemo(() => {
    const locale = localeOf(i18n.language)
    const thisYear = new Date().getFullYear()
    const format = (withYear: boolean, options: Intl.DateTimeFormatOptions) =>
      new Intl.DateTimeFormat(locale, {
        day: 'numeric',
        month: 'long',
        ...(withYear && { year: 'numeric' }),
        ...options,
      })

    /** The days of expenses, `YYYY-MM-DD`: one of them, or from the first to the last. */
    function days(of: readonly (string | null)[]): string | null {
      const known = of.filter((day) => day !== null).sort()
      const [first, last] = [known[0], known.at(-1)]
      if (first === undefined || last === undefined) return null
      const isThisYear = [first, last].every((day) => day.startsWith(String(thisYear)))
      return format(!isThisYear, { timeZone: 'UTC' }).formatRange(new Date(first), new Date(last))
    }

    /** The day of a moment, where the person is. */
    function dayAt(moment: string): string {
      const at = new Date(moment)
      return format(at.getFullYear() !== thisYear, {}).format(at)
    }

    const joined = (day: string | null, what: string | null) =>
      day !== null && what ? t('expenses.home.lines.when', { day, what }) : (day ?? what ?? '')

    return {
      dayAt,
      name({ expense, reading }: Pick<OwnExpense, 'expense' | 'reading'>): string {
        const name = nameOf(expense, reading)
        if (name !== null) return name
        const receipt = expense.receiptId === null ? undefined : receipts.get(expense.receiptId)
        if (!receipt) return t('expenses.home.lines.unnamed')
        const at = new Date(receipt.receivedAt)
        // Of the receipts of today, the time tells which one it is.
        return at.toDateString() === new Date().toDateString()
          ? t('expenses.home.lines.receiptAt', {
              time: new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(at),
            })
          : t('expenses.home.lines.receipt', { day: dayAt(receipt.receivedAt) })
      },
      /** The day of an expense, with its note or its category. */
      placeOf: ({ spentOn, note, categoryId }: Expense) =>
        joined(days([spentOn]), note ?? (categoryId === null ? null : (categories.get(categoryId)?.name ?? null))),
      /** The days of the expenses of a report, or another day when they are not known, and how many they are. */
      span: (expenses: readonly Expense[], otherwise: string, count: number) =>
        joined(days(expenses.map(({ spentOn }) => spentOn)) ?? otherwise, t('expenses.home.lines.count', { count })),
      /** Several things, one after the other. */
      allOf: (names: readonly string[]) => new Intl.ListFormat(locale, { type: 'conjunction' }).format(names),
      /** Any of several people. */
      anyOf: (names: readonly string[]) => new Intl.ListFormat(locale, { type: 'disjunction' }).format(names),
    }
  }, [t, i18n.language, categories, receipts])
}

export type Words = ReturnType<typeof useWords>
