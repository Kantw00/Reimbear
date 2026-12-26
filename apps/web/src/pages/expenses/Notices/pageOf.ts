import { can, type Role } from '@reimbear/core'
import { generatePath } from 'react-router'
import { EXPENSE_NEEDS, EXPENSE_PATHS } from '../../../app/expense-paths.ts'
import { PATHS } from '../../../app/paths.ts'
import { KINDS, type Notice, type Page } from './kinds.tsx'

type Opened = Pick<Notice, 'kind' | 'reportId' | 'data'>

/** The page that a notice opens for a person with these roles, or null when what it is about has no page for them. */
export function pageOf(notice: Opened, roles: readonly Role[]): string | null {
  const page = nameOf(notice, roles)
  if (page === 'account') return PATHS.account
  const needs = EXPENSE_NEEDS[page]
  if (needs.length > 0 && !needs.some((permission) => can(roles, permission))) return null
  if (page === 'report' && notice.reportId !== null) return generatePath(EXPENSE_PATHS.report, { id: notice.reportId })
  return notice.kind === 'bank-account-to-confirm' && page === 'people'
    ? `${EXPENSE_PATHS.people}#accounts`
    : EXPENSE_PATHS[page]
}

function nameOf({ kind, reportId, data }: Opened, roles: readonly Role[]): Page {
  // Without an accountant, administrators confirm the accounts. They have no page for the payments.
  if (kind === 'bank-account-to-confirm' && !can(roles, 'payment.prepare')) return 'people'
  // The account of the company, or of a colleague, is with the payments. Whoever else can decide on it is told so apart.
  if (kind.startsWith('bank-account-') && (data.company ?? data.replaces) !== undefined) return 'payments'
  // Who gives the second approval is chosen beside the teams, which an accountant cannot open.
  if (kind === 'approval-rules-changed' && can(roles, 'member.manage')) return 'people'
  const { page } = KINDS[kind]
  // One payment for several reports is about none in particular.
  return page === 'report' && reportId === null ? 'home' : page
}
