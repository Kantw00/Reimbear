import type { ComponentType } from 'react'
import type { RouteObject } from 'react-router'
import { Accounting } from '../pages/expenses/Accounting/Accounting.tsx'
import { Approvals } from '../pages/expenses/Approvals/Approvals.tsx'
import { Categories } from '../pages/expenses/Categories/Categories.tsx'
import { Exports } from '../pages/expenses/Exports/Exports.tsx'
import { Look } from '../pages/expenses/Look/Look.tsx'
import { Mileage } from '../pages/expenses/Mileage/Mileage.tsx'
import { MileageRates } from '../pages/expenses/MileageRates/MileageRates.tsx'
import { MyExpenses } from '../pages/expenses/MyExpenses/MyExpenses.tsx'
import { NewExpense } from '../pages/expenses/NewExpense/NewExpense.tsx'
import { Notices } from '../pages/expenses/Notices/Notices.tsx'
import { Payments } from '../pages/expenses/Payments/Payments.tsx'
import { People } from '../pages/expenses/People/People.tsx'
import { Policy } from '../pages/expenses/Policy/Policy.tsx'
import { HotelPlaces } from '../pages/expenses/PolicySettings/HotelPlaces.tsx'
import { OfficialNights } from '../pages/expenses/PolicySettings/OfficialNights.tsx'
import { PastePlaces } from '../pages/expenses/PolicySettings/PastePlaces.tsx'
import { TeamExceptions } from '../pages/expenses/PolicySettings/TeamExceptions.tsx'
import { ReceiptReading } from '../pages/expenses/ReceiptReading/ReceiptReading.tsx'
import { Report } from '../pages/expenses/Report/Report.tsx'
import { Review } from '../pages/expenses/Review/Review.tsx'
import { Rules } from '../pages/expenses/Rules/Rules.tsx'
import { Allowed } from './Allowed.tsx'
import { EXPENSE_NEEDS, EXPENSE_PATHS } from './expense-paths.ts'

const PAGES = {
  home: MyExpenses,
  newExpense: NewExpense,
  expense: NewExpense,
  mileage: Mileage,
  trip: Mileage,
  policy: Policy,
  report: Report,
  approvals: Approvals,
  review: Review,
  exports: Exports,
  payments: Payments,
  categories: Categories,
  rules: Rules,
  policyPlaces: HotelPlaces,
  policyPaste: PastePlaces,
  policyOfficial: OfficialNights,
  policyTeams: TeamExceptions,
  accounting: Accounting,
  mileageRates: MileageRates,
  people: People,
  reading: ReceiptReading,
  look: Look,
  notices: Notices,
} satisfies Record<keyof typeof EXPENSE_PATHS, ComponentType>

/** The pages of the expense part, each closed to those whose roles do not open it. They belong inside the frame. */
export const expenseRoutes: RouteObject[] = (Object.keys(PAGES) as (keyof typeof PAGES)[]).map((name) => {
  const Page = PAGES[name]
  return {
    path: EXPENSE_PATHS[name],
    element: (
      <Allowed needs={EXPENSE_NEEDS[name]}>
        <Page />
      </Allowed>
    ),
  }
})
