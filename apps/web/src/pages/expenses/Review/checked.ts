import { useState } from 'react'
import { readTab, writeTab } from '../../../api/tab-storage.ts'
import type { Expense } from './reviewData.ts'

const NAME = 'reimbear.review-checked'

/** Sent again after a correction, an expense has to be looked at again. */
const keyOf = ({ id, report }: Expense) => `${id} ${report.submittedAt}`

function stored(): string[] {
  try {
    const value: unknown = JSON.parse(readTab(NAME) ?? '[]')
    return Array.isArray(value) ? value.filter((each) => typeof each === 'string') : []
  } catch {
    return []
  }
}

/**
 * What the accountant has looked at and found right. It is a help for whoever goes through a long table, and lasts as
 * long as the tab: the server knows only of the end of a review.
 */
export function useChecked() {
  const [checked, setChecked] = useState<ReadonlySet<string>>(() => new Set(stored()))
  return {
    isChecked: (expense: Expense) => checked.has(keyOf(expense)),
    check: (expense: Expense) => {
      const next = new Set([...checked, keyOf(expense)])
      setChecked(next)
      writeTab(NAME, JSON.stringify([...next]))
    },
  }
}
