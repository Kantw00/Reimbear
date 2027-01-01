import type { Permission } from '@reimbear/core'

/** The addresses of the expense part. Emails and notices hold some of them, so they do not change lightly. */
export const EXPENSE_PATHS = {
  home: '/',
  newExpense: '/expenses/new',
  expense: '/expenses/:id',
  mileage: '/mileage/new',
  /** A trip that is not sent, by the id of its expense. */
  trip: '/mileage/:id',
  policy: '/policy',
  report: '/reports/:id',
  approvals: '/approvals',
  review: '/review',
  exports: '/exports',
  payments: '/payments',
  categories: '/settings/categories',
  /** The expense policy as it is written. It had only the rules for every expense when it got this address. */
  rules: '/settings/rules',
  policyPlaces: '/settings/rules/hotels',
  policyPaste: '/settings/rules/hotels/paste',
  policyOfficial: '/settings/rules/hotels/official',
  policyTeams: '/settings/rules/teams',
  accounting: '/settings/accounting',
  mileageRates: '/settings/mileage',
  people: '/settings/people',
  reading: '/settings/reading',
  look: '/settings/look',
  notices: '/notices',
} as const

/**
 * What opens each page: any one of these permissions. The server decides what the page then shows and changes. A report
 * is open to every member, because only the server knows whose it is.
 */
export const EXPENSE_NEEDS = {
  home: ['expense.create'],
  newExpense: ['expense.create'],
  expense: ['expense.create'],
  mileage: ['expense.create'],
  trip: ['expense.create'],
  policy: ['expense.create'],
  report: [],
  approvals: ['report.approve'],
  review: ['report.review'],
  exports: ['export.create'],
  payments: ['payment.prepare'],
  categories: ['settings.manage', 'report.review'],
  rules: ['settings.manage', 'report.review'],
  policyPlaces: ['settings.manage', 'report.review'],
  policyPaste: ['settings.manage'],
  policyOfficial: ['settings.manage'],
  policyTeams: ['settings.manage', 'report.review'],
  accounting: ['settings.manage', 'report.review'],
  // Administrators, accountants and managers.
  mileageRates: ['mileage-rate.manage'],
  people: ['member.manage'],
  // Accountants see what is read and what it costs, and change nothing there.
  reading: ['settings.manage', 'audit.read'],
  look: ['settings.manage'],
  // Each person's own.
  notices: [],
} as const satisfies Record<keyof typeof EXPENSE_PATHS, readonly Permission[]>
