import { can, type Role } from '@reimbear/core'

/**
 * Whether a notice also comes as an email: always, or as the person chose. For whoever has not chosen, `on` sends it
 * and `off` does not.
 */
type EmailRule = 'always' | 'on' | 'off'

/** The page that the email of a kind leads to: that of its report, or one path of the web app. */
type Page = 'report' | `/${string}`

/**
 * Every kind of notice. Each has an email of the same name, because a person can ask for those that are off. Some have
 * others besides: see `emailOf`.
 */
export const NOTICE_KINDS = {
  'report-submitted': { email: 'on', page: 'report' },
  'approval-waiting': { email: 'on', page: 'report' },
  // It goes to the administrators, who cannot open the report: what they can do is give someone the right to approve.
  'nobody-can-approve': { email: 'always', page: '/settings/people' },
  'report-approved': { email: 'on', page: 'report' },
  'report-returned': { email: 'on', page: 'report' },
  'report-to-review': { email: 'off', page: 'report' },
  // What is reimbursed stays the same, so the notice in the app is enough unless the person asks for more.
  'report-corrected': { email: 'off', page: 'report' },
  'report-reversed': { email: 'on', page: 'report' },
  'report-reimbursed': { email: 'on', page: 'report' },
  'comment-added': { email: 'on', page: 'report' },
  'expense-waiting': { email: 'on', page: '/' },
  'bank-account-to-confirm': { email: 'off', page: '/payments' },
  'bank-account-entered': { email: 'always', page: '/account' },
  'bank-account-changed': { email: 'always', page: '/account' },
  'bank-account-refused': { email: 'always', page: '/account' },
  'batch-cancelled': { email: 'always', page: '/payments' },
  'approval-rules-changed': { email: 'always', page: '/settings/accounting' },
  'mileage-rate-changed': { email: 'on', page: '/settings/mileage' },
  'reading-key-changed': { email: 'always', page: '/settings/reading' },
  'reading-budget': { email: 'on', page: '/settings/reading' },
  'reading-stopped': { email: 'always', page: '/settings/reading' },
  'maps-key-changed': { email: 'always', page: '/settings/mileage' },
  'maps-stopped': { email: 'always', page: '/settings/mileage' },
} as const satisfies Record<string, { email: EmailRule; page: Page }>

export type NoticeKind = keyof typeof NOTICE_KINDS

export const NOTICE_KIND_NAMES = Object.keys(NOTICE_KINDS) as NoticeKind[]

/** What is about a report, and has other words when the report is one expense that was sent on its own. */
const ABOUT_REPORTS = [
  'report-submitted',
  'approval-waiting',
  'nobody-can-approve',
  'report-approved',
  'report-returned',
  'report-to-review',
  'report-corrected',
  'report-reversed',
  'report-reimbursed',
  'comment-added',
] as const satisfies readonly NoticeKind[]
type AboutReport = (typeof ABOUT_REPORTS)[number]

/** The emails about an expense that was sent on its own. */
export type SingleEmail = `${AboutReport}-single`

/** The emails of a notice, beside the one that has the name of its kind. */
export type OtherEmail =
  | SingleEmail
  | 'expenses-submitted'
  | 'nobody-can-approve-expenses'
  | 'approved-report-returned'
  | 'comment-added-on-expense'
  | 'reports-reimbursed'
  | 'reports-settled'
  | 'bank-account-used-again'
  | 'company-account-refused'

/**
 * The email of a notice. Whoever approved what is returned has nothing to correct. An expense that was sent on its own is
 * not called a report. A comment about one expense of a report says so. So does a payment for several reports, and one
 * that comes to zero promises no money. An older bank account that is used again is no new one, and the account of the
 * company is not that of whoever entered it. One for several expenses that were sent together has their `count`.
 */
export function emailOf(kind: NoticeKind, data: Record<string, string>): NoticeKind | OtherEmail {
  if (data.count !== undefined) {
    if (kind === 'report-submitted') return 'expenses-submitted'
    if (kind === 'nobody-can-approve') return 'nobody-can-approve-expenses'
  }
  if (kind === 'report-returned' && data.approved !== undefined) return 'approved-report-returned'
  const aboutReport = ABOUT_REPORTS.find((each) => each === kind)
  if (aboutReport && data.single === 'true') return `${aboutReport}-single`
  if (kind === 'bank-account-changed' && data.again !== undefined) return 'bank-account-used-again'
  if (kind === 'comment-added' && data.expenseId !== undefined) return 'comment-added-on-expense'
  if (kind === 'report-reimbursed' && data.numbers !== undefined) {
    return data.amount === '0' ? 'reports-settled' : 'reports-reimbursed'
  }
  if (kind === 'bank-account-refused' && data.company !== undefined) return 'company-account-refused'
  return kind
}

/**
 * The page that the email of a notice leads a reader with these roles to. The payments are closed to an administrator
 * who does not prepare them: they confirm bank accounts beside the teams, and read in the activity log who cancelled a
 * payment or changed an account. Whoever entered the account of the company and prepares no payments any more has nothing
 * to do about it.
 */
export function pageOf(kind: NoticeKind, data: Record<string, string>, roles: readonly Role[]): Page {
  // Several reports have no page of their own.
  if (data.numbers !== undefined) return '/'
  if (data.count !== undefined && kind === 'report-submitted') return '/approvals'
  const page = pageOfKind(kind, data, roles)
  if (page !== '/payments' || can(roles, 'payment.prepare')) return page
  if (kind === 'bank-account-to-confirm') return '/settings/people#accounts'
  const isRecorded = kind === 'batch-cancelled' || data.replaces !== undefined
  return isRecorded && can(roles, 'audit.read') ? '/activity' : '/'
}

function pageOfKind(kind: NoticeKind, data: Record<string, string>, roles: readonly Role[]): Page {
  // The account of the company, or of a colleague, is with the payments, and not with that of the reader.
  if (kind.startsWith('bank-account-') && (data.company ?? data.replaces) !== undefined) return '/payments'
  // Who gives the second approval is chosen beside the teams, which an accountant cannot open.
  if (kind === 'approval-rules-changed' && can(roles, 'member.manage')) return '/settings/people'
  return NOTICE_KINDS[kind].page
}

/** Whether a notice of this kind is sent to someone who chose `choice`, or nothing. */
export function isEmailed(kind: NoticeKind, choice: boolean | null | undefined): boolean {
  const { email } = NOTICE_KINDS[kind]
  return email === 'always' || (choice ?? email === 'on')
}
