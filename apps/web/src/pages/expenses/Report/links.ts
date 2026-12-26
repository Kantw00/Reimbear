import { EXPENSE_PATHS } from '../../../app/expense-paths.ts'
import type { LooseExpense } from './reportData.ts'

export const reportPath = (id: string) => EXPENSE_PATHS.report.replace(':id', id)

/** Where an expense is changed. A trip has a form of its own. */
export const editPath = ({ id, trip }: Pick<LooseExpense, 'id' | 'trip'>) =>
  (trip ? EXPENSE_PATHS.trip : EXPENSE_PATHS.expense).replace(':id', id)

/** The form of a new expense, which proposes this report. */
export const newExpensePath = (reportId: string) => `${EXPENSE_PATHS.newExpense}?report=${reportId}`

/** The same for a new trip. */
export const newTripPath = (reportId: string) => `${EXPENSE_PATHS.mileage}?report=${reportId}`
