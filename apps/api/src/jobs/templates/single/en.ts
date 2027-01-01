import type { SingleEmail } from '../../../notices/kinds.ts'

/** The emails about an expense that was sent on its own, in one language. None of them calls it a report. */
export type SingleTemplates = Record<SingleEmail, { subject: string; text: string }>

export const enSingle: SingleTemplates = {
  'report-submitted-single': {
    subject: 'An expense is waiting for your approval',
    text: `Hello,

{{ownerName}} sent the expense “{{title}}” for {{amount}}. It is waiting for your approval.

{{link}}`,
  },
  'approval-waiting-single': {
    subject: 'An expense is still waiting for your approval',
    text: `Hello,

The expense “{{title}}” of {{ownerName}}, for {{amount}}, has been waiting for your approval for three working days.

{{link}}`,
  },
  'nobody-can-approve-single': {
    subject: 'Nobody can approve an expense',
    text: `Hello,

{{ownerName}} sent an expense, and nobody in your company can approve it. It waits until someone can.

Give someone else than {{ownerName}} the right to approve expenses:

{{link}}`,
  },
  'report-approved-single': {
    subject: 'Your expense was approved',
    text: `Hello,

{{actorName}} approved your expense “{{title}}” for {{amount}}. Accounting reviews it before it is reimbursed.

{{link}}`,
  },
  'report-returned-single': {
    subject: 'Your expense came back to you',
    text: `Hello,

{{actorName}} sent your expense “{{title}}” for {{amount}} back to you. Reason: “{{reason}}”.

Correct the expense, then send it again:

{{link}}`,
  },
  'report-to-review-single': {
    subject: 'An expense is ready for review',
    text: `Hello,

The expense “{{title}}” of {{ownerName}}, for {{amount}}, was approved. You can review it now.

{{link}}`,
  },
  'report-corrected-single': {
    subject: 'Accounting changed something in your expense',
    text: `Hello,

Accounting changed how your expense “{{title}}” for {{amount}} is booked: the category, the project or the {{tax}}. The amount stays the same.

There is nothing to do. Open the expense to see what was changed, and by whom:

{{link}}`,
  },
  'report-reversed-single': {
    subject: 'Your expense was reversed',
    text: `Hello,

{{actorName}} reversed your expense “{{title}}” for {{amount}} in the accounts. Reason: “{{reason}}”.

The amount is deducted from what the company owes you. If the company still has to reimburse this expense, enter it again.

{{link}}`,
  },
  'report-reimbursed-single': {
    subject: 'Your expense was reimbursed',
    text: `Hello,

Your expense “{{title}}” for {{amount}} was marked as reimbursed. Depending on your bank, the money can take a few days to arrive.

{{link}}`,
  },
  'comment-added-single': {
    subject: 'New comment on an expense',
    text: `Hello,

{{actorName}} commented on the expense “{{title}}”. To read the comment, open the expense:

{{link}}`,
  },
}
