import type { paths } from '@reimbear/api-types'
import type { Permission } from '@reimbear/core'
import type notices from '../../../i18n/locales/en/notices.json'

export type NoticePreference =
  paths['/api/notice-preferences']['get']['responses'][200]['content']['application/json']['preferences'][number]

type Texts = keyof typeof notices.emails.kinds

export type NoticeEmail = {
  kind: NoticePreference['kind']
  /** Its words: what the notice is about, and in small type a detail, or why it is always sent. */
  label: Texts
  detail?: Texts
  /** Who gets such a notice: whoever has any one of these. */
  needs: readonly Permission[]
}

const OWN: readonly Permission[] = ['expense.create']
const APPROVER: readonly Permission[] = ['report.approve']
const ACCOUNTANT: readonly Permission[] = ['report.review', 'payment.prepare']
const ADMINISTRATOR: readonly Permission[] = ['settings.manage']

/** The notices of which a person chooses whether they also come as emails, by what the person does. */
const GROUPS: readonly { title: 'administration' | 'accounting' | 'approve' | 'own'; emails: NoticeEmail[] }[] = [
  {
    title: 'administration',
    emails: [
      { kind: 'reading-budget', label: 'reading-budget', detail: 'reading-budget-hint', needs: ADMINISTRATOR },
      // Without an accountant who can, administrators confirm the accounts.
      { kind: 'bank-account-to-confirm', label: 'bank-account-to-confirm', needs: ADMINISTRATOR },
      { kind: 'mileage-rate-changed', label: 'mileage-rate-changed', needs: ADMINISTRATOR },
    ],
  },
  {
    title: 'accounting',
    emails: [
      { kind: 'report-to-review', label: 'report-to-review', needs: ACCOUNTANT },
      { kind: 'bank-account-to-confirm', label: 'bank-account-to-confirm', needs: ACCOUNTANT },
      { kind: 'mileage-rate-changed', label: 'mileage-rate-changed', needs: ACCOUNTANT },
    ],
  },
  {
    title: 'approve',
    emails: [
      { kind: 'report-submitted', label: 'report-submitted', needs: APPROVER },
      { kind: 'approval-waiting', label: 'approval-waiting', detail: 'approval-waiting-hint', needs: APPROVER },
    ],
  },
  {
    title: 'own',
    emails: [
      { kind: 'report-approved', label: 'report-approved', needs: OWN },
      { kind: 'report-returned', label: 'report-returned', detail: 'report-returned-hint', needs: OWN },
      { kind: 'report-corrected', label: 'report-corrected', detail: 'report-corrected-hint', needs: OWN },
      { kind: 'report-reimbursed', label: 'report-reimbursed', needs: OWN },
      { kind: 'report-reversed', label: 'report-reversed', detail: 'report-reversed-hint', needs: OWN },
      { kind: 'comment-added', label: 'comment-added', needs: OWN },
      { kind: 'expense-waiting', label: 'expense-waiting', detail: 'expense-waiting-hint', needs: OWN },
    ],
  },
]

/** The groups of whoever may do what `isMine` says. A choice that two of them hold stands in the first one only. */
export function groupsFor(isMine: (email: NoticeEmail) => boolean) {
  const taken = new Set<NoticeEmail['kind']>()
  return GROUPS.map(({ title, emails }) => {
    const own = emails.filter((email) => isMine(email) && !taken.has(email.kind))
    for (const { kind } of own) taken.add(kind)
    return { title, emails: own }
  }).filter(({ emails }) => emails.length > 0)
}

/** Those that protect the company or the person, with the reason why nobody turns them off. */
export const ALWAYS: readonly NoticeEmail[] = [
  // It stands for the account that is confirmed or refused too.
  { kind: 'bank-account-entered', label: 'bank-account-entered', detail: 'bank-account-entered-reason', needs: OWN },
  {
    kind: 'bank-account-entered',
    label: 'bank-account-replaced',
    detail: 'bank-account-replaced-reason',
    needs: ADMINISTRATOR,
  },
  {
    kind: 'nobody-can-approve',
    label: 'nobody-can-approve',
    detail: 'nobody-can-approve-reason',
    needs: ADMINISTRATOR,
  },
  {
    kind: 'approval-rules-changed',
    label: 'approval-rules-changed',
    detail: 'approval-rules-changed-reason',
    needs: [...ADMINISTRATOR, ...ACCOUNTANT],
  },
  {
    kind: 'batch-cancelled',
    label: 'batch-cancelled',
    detail: 'batch-cancelled-reason',
    needs: [...ADMINISTRATOR, ...ACCOUNTANT],
  },
  {
    kind: 'reading-key-changed',
    label: 'reading-key-changed',
    detail: 'reading-key-changed-reason',
    needs: ADMINISTRATOR,
  },
  { kind: 'reading-stopped', label: 'reading-stopped', detail: 'reading-stopped-reason', needs: ADMINISTRATOR },
  { kind: 'maps-key-changed', label: 'maps-key-changed', detail: 'maps-key-changed-reason', needs: ADMINISTRATOR },
  { kind: 'maps-stopped', label: 'maps-stopped', detail: 'maps-stopped-reason', needs: ADMINISTRATOR },
]
