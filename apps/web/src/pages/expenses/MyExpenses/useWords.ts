import { useMemo } from 'react'
import { writeDay, writeDays } from '../../../i18n/days.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { nameOf, type OwnExpense } from './items.ts'
import type { Category, Expense, Receipt } from './load.ts'

/** The year of a day is left out while it is this one. */
const UNLESS_THIS_YEAR = { year: 'unless-this-one' } as const

/** How this page writes the days, the names and the places of what it lists. */
export function useWords(categories: ReadonlyMap<string, Category>, receipts: ReadonlyMap<string, Receipt>) {
  const { t } = useTranslation()
  const locale = useLocale()
  return useMemo(() => {
    /** The days of expenses, `YYYY-MM-DD`: one of them, or from the first to the last. */
    function days(of: readonly (string | null)[]): string | null {
      const known = of.filter((day) => day !== null).sort()
      const [first, last] = [known[0], known.at(-1)]
      return first === undefined || last === undefined ? null : writeDays(first, last, locale, UNLESS_THIS_YEAR)
    }

    /** The day of a moment, where the person is. */
    const dayAt = (moment: string) => writeDay(moment, locale, UNLESS_THIS_YEAR)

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
  }, [t, locale, categories, receipts])
}

export type Words = ReturnType<typeof useWords>
