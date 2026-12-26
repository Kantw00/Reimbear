import type { paths } from '@reimbear/api-types'
import type { ComponentType } from 'react'
import type { EXPENSE_PATHS } from '../../../app/expense-paths.ts'
import type notices from '../../../i18n/locales/en/notices.json'
import { Icon, type IconProps } from '../../../icons/Icon.tsx'
import {
  ApproveIcon,
  BankIcon,
  MileageIcon,
  OfflineIcon,
  PhotoIcon,
  ReceiptIcon,
  RefuseIcon,
  RulesIcon,
  SubmitIcon,
  WaitingIcon,
} from '../../../icons/index.ts'

export type Notice = paths['/api/notices']['get']['responses'][200]['content']['application/json']['notices'][number]
type Kind = Notice['kind']
type Texts = keyof typeof notices.kinds

/** A speech bubble with two lines. */
function CommentIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M4 5h16v11h-9l-4 4v-4H4zM8 9h8M8 12h5" />
    </Icon>
  )
}

/** A page of the expenses, or that of the account of the person. */
export type Page = keyof typeof EXPENSE_PATHS | 'account'

/** The picture of each kind, and the page that it opens for most people: see `pageOf`. */
export const KINDS: Record<Kind, { icon: ComponentType<IconProps>; page: Page }> = {
  'report-submitted': { icon: SubmitIcon, page: 'report' },
  'approval-waiting': { icon: WaitingIcon, page: 'report' },
  // An administrator cannot open what was sent, but can give someone the right to approve it.
  'nobody-can-approve': { icon: WaitingIcon, page: 'people' },
  'report-approved': { icon: ApproveIcon, page: 'report' },
  'report-returned': { icon: RefuseIcon, page: 'report' },
  'report-to-review': { icon: ApproveIcon, page: 'report' },
  'report-corrected': { icon: ReceiptIcon, page: 'report' },
  'report-reversed': { icon: ReceiptIcon, page: 'report' },
  'report-reimbursed': { icon: BankIcon, page: 'report' },
  'comment-added': { icon: CommentIcon, page: 'report' },
  'expense-waiting': { icon: WaitingIcon, page: 'home' },
  'bank-account-to-confirm': { icon: BankIcon, page: 'payments' },
  'bank-account-entered': { icon: BankIcon, page: 'account' },
  'bank-account-changed': { icon: BankIcon, page: 'account' },
  'bank-account-refused': { icon: RefuseIcon, page: 'account' },
  'batch-cancelled': { icon: RefuseIcon, page: 'payments' },
  'approval-rules-changed': { icon: RulesIcon, page: 'rules' },
  'mileage-rate-changed': { icon: MileageIcon, page: 'mileageRates' },
  'reading-key-changed': { icon: PhotoIcon, page: 'reading' },
  'reading-budget': { icon: PhotoIcon, page: 'reading' },
  'reading-stopped': { icon: OfflineIcon, page: 'reading' },
  'maps-key-changed': { icon: MileageIcon, page: 'mileageRates' },
  'maps-stopped': { icon: OfflineIcon, page: 'mileageRates' },
}

/** Those that say whether they are about a report, or about an expense that was sent on its own. */
type Told =
  | 'report-submitted'
  | 'nobody-can-approve'
  | 'report-approved'
  | 'report-to-review'
  | 'report-corrected'
  | 'report-reversed'

/** Why something came back: whoever approves refused it or asked for a correction, or accounting sent it back. */
const RETURNED: Partial<Record<string, 'report-refused' | 'report-to-correct' | 'report-sent-back'>> = {
  refuse: 'report-refused',
  'ask-correction': 'report-to-correct',
  return: 'report-sent-back',
}

/** The title of a notice, which never calls an expense a report. Without the data to tell, it names neither. */
function titleOf(kind: Told | 'report-returned', { single, action = '' }: Notice['data']): Texts {
  const what = kind === 'report-returned' ? RETURNED[action] : kind
  if (what === undefined || single === undefined) return kind
  return `${what}-${single === 'true' ? 'expense' : 'report'}`
}

/** The words of a notice: what happened, then in small type what to do about it, for those that have it. */
export function textsOf({ kind, data }: Pick<Notice, 'kind' | 'data'>): { title: Texts; about?: Texts } {
  switch (kind) {
    case 'report-submitted':
    case 'report-approved':
    case 'report-to-review':
      return { title: titleOf(kind, data) }
    case 'report-returned':
      // Whoever approved it has nothing to correct.
      if (data.approved !== undefined) {
        return { title: 'approved-report-returned', about: 'approved-report-returned-about' }
      }
      return { title: titleOf(kind, data), about: `${kind}-about` }
    case 'nobody-can-approve':
    case 'report-corrected':
    case 'report-reversed':
      return { title: titleOf(kind, data), about: `${kind}-about` }
    case 'bank-account-entered': {
      if (data.replaces === undefined) {
        return { title: data.company === undefined ? kind : `${kind}-company`, about: `${kind}-about` }
      }
      // An administrator is told of the account of someone else.
      const replaced = data.company === undefined ? 'bank-account-replaced' : 'bank-account-replaced-company'
      return { title: replaced, about: `${replaced}-about` }
    }
    case 'bank-account-refused':
      return { title: data.company === undefined ? kind : `${kind}-company`, about: `${kind}-about` }
    case 'bank-account-changed': {
      const title = data.again === undefined ? kind : 'bank-account-used-again'
      return { title, about: `${title}-about` }
    }
    case 'expense-waiting':
    case 'batch-cancelled':
    case 'reading-stopped':
    case 'maps-stopped':
      return { title: kind, about: `${kind}-about` }
    case 'comment-added':
      return { title: data.expenseId === undefined ? kind : 'comment-added-on-expense' }
    case 'report-reimbursed':
      // What was taken back can use up the whole payment.
      if (data.amount === '0') {
        return { title: 'report-reimbursed-settled', about: 'report-reimbursed-settled-about' }
      }
      return { title: data.amount === undefined || data.currency === undefined ? kind : 'report-reimbursed-amount' }
    default:
      return { title: kind }
  }
}
