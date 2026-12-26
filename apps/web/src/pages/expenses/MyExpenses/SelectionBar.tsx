import { formatAmount } from '@reimbear/core'
import { type ReactNode, useRef } from 'react'
import { useCoveredEdge } from '../../../components/useCoveredEdge.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import type { OwnExpense } from './items.ts'
import styles from './MyExpenses.module.css'
import type { Words } from './useWords.ts'

type SelectionBarProps = {
  chosen: readonly OwnExpense[]
  /** Those of them that cannot be sent, where sending is offered. */
  cannot?: readonly OwnExpense[]
  currency: string
  words: Words
  /** What can be done with them. */
  children: ReactNode
}

/** What the ticked expenses come to, and what can be done with them. */
export function SelectionBar({ chosen, cannot = [], currency, words, children }: SelectionBarProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const bar = useRef<HTMLDivElement>(null)
  useCoveredEdge('bar', bar)
  const sum = chosen.reduce((total, { expense }) => total + (expense.companyAmount ?? 0), 0)
  // What is not complete can have no amount yet.
  const isKnown = chosen.every(({ expense }) => expense.companyAmount !== null)
  return (
    <div ref={bar} className={styles.bar}>
      <div role="status">
        <p className={styles.chosen}>
          {t('expenses.home.lines.count', { count: chosen.length })}
          {isKnown && (
            <>
              , <strong>{formatAmount(sum, currency, locale)}</strong>
            </>
          )}
        </p>
        {cannot.map((own) => (
          <p key={own.expense.id} className={styles.cannot}>
            {t('expenses.home.selection.cannot', { name: words.name(own) })}
          </p>
        ))}
      </div>
      <div className={styles.barActions}>{children}</div>
    </div>
  )
}
