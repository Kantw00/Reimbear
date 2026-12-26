import { useTranslation } from '../../../i18n/index.ts'
import refusals from '../../../i18n/locales/en/refusals.json' with { type: 'json' }
import reports from '../../../i18n/locales/en/reports.json' with { type: 'json' }
import styles from './Report.module.css'
import type { ReportExpense } from './reportData.ts'
import type { Refused } from './useReportActions.ts'
import { useWords } from './words.ts'

const has = <Texts extends object>(texts: Texts, key: string): key is keyof Texts & string => Object.hasOwn(texts, key)

/** What kept each expense from being sent, in a few words. */
export function RefusedItems({ refused, expenses }: { refused: Refused; expenses: readonly ReportExpense[] }) {
  const { t } = useTranslation()
  const { list, nameOf } = useWords()
  const reasons = new Map<string, Set<string>>()
  const add = (id: string, what: string) => reasons.set(id, (reasons.get(id) ?? new Set()).add(what))
  for (const { id, missing = [], fields = [] } of refused.expenses ?? []) {
    for (const field of missing) {
      add(id, t(has(refusals.missing, field) ? `reports.missing.${field}` : 'reports.missing.other'))
    }
    for (const field of fields) if (has(reports.read, field)) add(id, t(`reports.read.${field}`))
  }
  for (const { expenseId, kind } of refused.findings ?? []) add(expenseId, t(`reports.flags.${kind}`))
  if (reasons.size === 0) return null
  return (
    <ul className={styles.items}>
      {expenses.map((expense) => {
        const what = reasons.get(expense.id)
        if (!what) return null
        return <li key={expense.id}>{t('reports.notSent.item', { name: nameOf(expense), what: list([...what]) })}</li>
      })}
    </ul>
  )
}
