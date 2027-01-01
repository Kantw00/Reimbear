import type { EmailTemplate } from '../email.ts'
import { enSingle } from './single/en.ts'

/** The emails of one language. A blank line separates two paragraphs, and `{{name}}` stands for a value. */
export type Templates = Record<EmailTemplate, { subject: string; text: string }>

export const en: Templates = {
  invitation: {
    subject: 'You are invited to join {{companyName}} on Reimbear',
    text: `Hello,

{{inviterName}} has invited you to join {{companyName}} on Reimbear, where the company manages its expenses.

To accept, open this link:

{{link}}

The link is valid for 7 days. If you were not expecting this invitation, you can ignore this email.`,
  },
  'verify-email': {
    subject: 'Confirm your email address',
    text: `Hello,

A Reimbear account was created with this email address. To confirm that the address is yours, open this link:

{{link}}

The link is valid for 24 hours. If you did not create an account, you can ignore this email: the account cannot be used without this confirmation.`,
  },
  'reset-password': {
    subject: 'Reset your Reimbear password',
    text: `Hello,

We received a request to reset the password of your Reimbear account. To choose a new password, open this link:

{{link}}

The link is valid for 1 hour. If you did not make this request, you can ignore this email: your password stays the same.`,
  },
  'password-changed': {
    subject: 'Your Reimbear password was changed',
    text: `Hello,

The password of your Reimbear account was changed. For your security, every device other than the one used for this change has been signed out.

If you made this change, there is nothing to do. If you did not, reset your password from the sign-in page right away and tell an administrator of your company.`,
  },
  'second-factor-changed': {
    subject: 'Your Reimbear second factor was changed',
    text: `Hello,

The second factor of your Reimbear account was set up or reset, or your recovery codes were replaced. If the second factor was reset, you will be asked to set up a new one the next time you sign in.

If you made or requested this change, there is nothing else to do. If you did not, reset your password from the sign-in page right away, then tell an administrator of your company.`,
  },
  'sso-linked': {
    subject: 'You can now sign in through {{companyName}}',
    text: `Hello,

Your Reimbear account is now linked to the single sign-on of {{companyName}}. From now on, you can sign in with your work account.

If you did not sign in with your work account yourself, tell an administrator of {{companyName}} right away.`,
  },
  'sso-stopped': {
    subject: 'You need a password to open {{companyName}}',
    text: `Hello,

{{companyName}} no longer uses the single sign-on that opened Reimbear for you, and your account has no password yet. Everything you saved is still there.

To choose a password, open this page and enter your email address. You receive a link:

{{link}}

Then sign in with your new password. You are asked once to set up a second factor, with an authenticator app on your phone.`,
  },
  'use-company-sign-in': {
    subject: 'Sign in to Reimbear through {{companyName}}',
    text: `Hello,

We received a request for a new password for your Reimbear account. You do not need one: you sign in with your work account, through {{companyName}}.

Open the sign-in page, enter the work email address that you have now and choose your company's single sign-on:

{{link}}

If that does not work, contact an administrator of {{companyName}}. If you did not make this request, you can ignore this email.`,
  },
  'alert-admin-added': {
    subject: 'New administrator in {{companyName}}',
    text: `Hello,

Someone was given the administrator role in {{companyName}} on Reimbear. This person can now manage members, roles and settings.

If this change was planned, there is nothing to do. If it was not, look in the activity log to see who made it, and take the role away in the list of members.`,
  },
  'alert-admin-removed': {
    subject: 'Administrator removed in {{companyName}}',
    text: `Hello,

Someone is no longer an administrator of {{companyName}} on Reimbear: they were removed from the company or lost the role.

If this change was planned, there is nothing to do. If it was not, the administrators can see in the activity log who made it. If you no longer have access yourself, contact one of them.`,
  },
  'alert-sso-changed': {
    subject: 'Single sign-on settings changed in {{companyName}}',
    text: `Hello,

The single sign-on settings of {{companyName}} on Reimbear, or the right to emergency access, were changed. They decide who can sign in, and how.

If this change was planned, there is nothing to do. If it was not, look in the activity log to see who made it, and check the settings right away.`,
  },
  'alert-emergency-access': {
    subject: 'Emergency access used in {{companyName}}',
    text: `Hello,

An administrator of {{companyName}} used emergency access to Reimbear: they signed in with a password and a second factor, although the company requires single sign-on. This access ends after one hour at most.

If you know why, there is nothing to do. If you do not, look in the activity log to see who it was, and contact this person right away.`,
  },
  'alert-repeated-failures': {
    subject: 'Repeated failed sign-ins in {{companyName}}',
    text: `Hello,

Several attempts to sign in to the Reimbear account of a member of {{companyName}} have failed.

Look in the activity log to see whose account it is, and ask this person whether the attempts were theirs. If they were not, this person should change their password right away: someone else may know it.`,
  },

  // The notices. A person can ask for each of them by email, so each has a text.
  'report-submitted': {
    subject: 'A report is waiting for your approval',
    text: `Hello,

{{ownerName}} sent the report “{{title}}” for {{amount}}. It is waiting for your approval.

{{link}}`,
  },
  'approval-waiting': {
    subject: 'A report is still waiting for your approval',
    text: `Hello,

The report “{{title}}” of {{ownerName}}, for {{amount}}, has been waiting for your approval for three working days.

{{link}}`,
  },
  'nobody-can-approve': {
    subject: 'Nobody can approve a report',
    text: `Hello,

{{ownerName}} sent a report, and nobody in your company can approve it. It waits until someone can.

Give someone else than {{ownerName}} the right to approve reports:

{{link}}`,
  },
  'report-approved': {
    subject: 'Your report was approved',
    text: `Hello,

{{actorName}} approved your report “{{title}}” for {{amount}}. Accounting reviews it before it is reimbursed.

{{link}}`,
  },
  'report-returned': {
    subject: 'Your report came back to you',
    text: `Hello,

{{actorName}} sent your report “{{title}}” for {{amount}} back to you. Reason: “{{reason}}”.

Correct the report, then send it again:

{{link}}`,
  },
  'approved-report-returned': {
    subject: 'Something you approved was sent back',
    text: `Hello,

{{actorName}} sent “{{title}}” of {{ownerName}}, for {{amount}}, back to its owner, after you had approved it. Reason: “{{reason}}”.

You do not have to do anything now. Once it is corrected and sent again, it has to be approved again.

{{link}}`,
  },
  'report-to-review': {
    subject: 'A report is ready for review',
    text: `Hello,

The report “{{title}}” of {{ownerName}}, for {{amount}}, was approved. You can review it now.

{{link}}`,
  },
  'report-corrected': {
    subject: 'Accounting changed something in your report',
    text: `Hello,

Accounting changed how your report “{{title}}” for {{amount}} is booked: a category, a project or the {{tax}}. The amount stays the same.

There is nothing to do. Open the report to see what was changed, and by whom:

{{link}}`,
  },
  'report-reversed': {
    subject: 'Your report was reversed',
    text: `Hello,

{{actorName}} reversed your report “{{title}}” for {{amount}} in the accounts. Reason: “{{reason}}”.

The amount is deducted from what the company owes you. If the company still has to reimburse some of these expenses, enter them again in a new report.

{{link}}`,
  },
  'report-reimbursed': {
    subject: 'Your expenses were reimbursed',
    text: `Hello,

Your report “{{title}}” for {{amount}} was marked as reimbursed. Depending on your bank, the money can take a few days to arrive.

{{link}}`,
  },
  ...enSingle,
  'expenses-submitted': {
    subject: '{{count}} expenses are waiting for your approval',
    text: `Hello,

{{actorName}} sent {{count}} expenses. They are waiting for your approval.

{{link}}`,
  },
  'nobody-can-approve-expenses': {
    subject: 'Nobody can approve {{count}} expenses',
    text: `Hello,

{{actorName}} sent {{count}} expenses, and nobody in your company can approve them. They wait until someone can.

Give someone else than {{actorName}} the right to approve expenses:

{{link}}`,
  },
  'reports-reimbursed': {
    subject: 'Your expenses were reimbursed',
    text: `Hello,

Your expenses were marked as reimbursed: {{titles}}. They come to {{amount}} in all, after deducting anything that was reversed. Depending on your bank, the money can take a few days to arrive.

Your bank statement can show their numbers: {{numbers}}.

{{link}}`,
  },
  'reports-settled': {
    subject: 'Your expenses were settled',
    text: `Hello,

Your expenses come to zero in all, after deducting what was reversed: {{titles}}. They are settled. No money is transferred to you.

{{link}}`,
  },
  'comment-added': {
    subject: 'New comment on a report',
    text: `Hello,

{{actorName}} commented on the report “{{title}}”. To read the comment, open the report:

{{link}}`,
  },
  'comment-added-on-expense': {
    subject: 'New comment on an expense',
    text: `Hello,

{{actorName}} commented on one expense of the report “{{title}}”. To read the comment, open the report. It stands beside the expense:

{{link}}`,
  },
  'expense-waiting': {
    subject: 'Some of your expenses are in no report',
    text: `Hello,

At least one of your expenses has been in no report for 30 days. An expense is reimbursed only once you have sent it, on its own or in a report.

{{link}}`,
  },
  'bank-account-to-confirm': {
    subject: 'A bank account is waiting to be confirmed',
    text: `Hello,

{{actorName}} entered a bank account. It is not used until someone else confirms it.

Before you confirm it, ask this person face to face or by phone whether it is correct.

{{link}}`,
  },
  'bank-account-entered': {
    subject: 'A bank account was entered',
    text: `Hello,

{{actorName}} entered a new bank account on Reimbear. It is not used until someone else confirms it.

If you expected this, there is nothing to do. If you did not, tell an administrator of your company right away.

You can see your own bank account here:

{{link}}`,
  },
  'bank-account-changed': {
    subject: 'Your bank account was changed',
    text: `Hello,

{{actorName}} confirmed your new bank account. From now on, your expenses are reimbursed to this account.

If you did not enter it, tell an administrator of your company right away.

You can see your bank account here:

{{link}}`,
  },
  'bank-account-used-again': {
    subject: 'Your earlier bank account is used again',
    text: `Hello,

{{actorName}} said that your earlier bank account is still right, after your new one was refused. From now on, your expenses are reimbursed to this earlier account.

If it is no longer yours, enter your new account again and tell the accounting department right away.

You can see your bank account here:

{{link}}`,
  },
  'bank-account-refused': {
    subject: 'Your bank account was refused',
    text: `Hello,

{{actorName}} refused your new bank account. Your expenses are not reimbursed to this account.

Ask this person why, then enter your bank account again. If you did not enter it, tell an administrator of your company right away.

You can enter your bank account here:

{{link}}`,
  },
  'company-account-refused': {
    subject: 'The bank account of your company was refused',
    text: `Hello,

{{actorName}} refused the new bank account of your company. No payment leaves from this account.

Ask this person why, then enter the account again. If you did not enter it, tell an administrator of your company right away.

You can enter the account here:

{{link}}`,
  },
  'batch-cancelled': {
    subject: 'A payment was cancelled',
    text: `Hello,

{{actorName}} cancelled payment {{batchNumber}} after its file had been downloaded. Reason: “{{reason}}”.

Make sure that nobody sends this file to the bank: its reports can now be paid with another one.

{{link}}`,
  },
  'approval-rules-changed': {
    subject: 'The approval rules were changed',
    text: `Hello,

{{actorName}} changed the rules for approving expenses: the amount above which a second approval is needed, who gives it, or a rule that blocks expenses.

If this change was planned, there is nothing to do. If it was not, check the settings right away:

{{link}}`,
  },
  'mileage-rate-changed': {
    subject: 'A mileage rate was changed',
    text: `Hello,

{{actorName}} set, changed or removed your company’s own mileage rate for a vehicle. This rate decides how much the trips with such a vehicle are reimbursed.

If this change was planned, there is nothing to do. If it was not, check the mileage rates:

{{link}}`,
  },
  'reading-key-changed': {
    subject: 'The key for reading receipts was changed',
    text: `Hello,

{{actorName}} set or replaced the key that Reimbear uses to read receipts. The images of the receipts are sent to the account that this key belongs to.

If this change was planned, there is nothing to do. If it was not, check the key right away:

{{link}}`,
  },
  'reading-budget': {
    subject: 'The budget for reading receipts has reached {{percent}}%',
    text: `Hello,

Your company has used {{percent}}% of this month’s budget for reading receipts. At 100%, receipts are no longer read until next month, and everyone enters their expenses by hand.

You can change the budget in the settings:

{{link}}`,
  },
  'reading-stopped': {
    subject: 'Receipts are no longer read',
    text: `Hello,

The provider that reads your company’s receipts refuses the key, or the credit is used up. Until this is solved, everyone enters their expenses by hand.

Check the key in the settings:

{{link}}`,
  },
  'maps-key-changed': {
    subject: 'The key for measuring distances was changed',
    text: `Hello,

{{actorName}} set or replaced the key that Reimbear uses to measure the distance of trips. The addresses of the trips are looked up with the account that this key belongs to.

If this change was planned, there is nothing to do. If it was not, check the key right away:

{{link}}`,
  },
  'maps-stopped': {
    subject: 'Distances are no longer measured',
    text: `Hello,

The provider that finds addresses and measures the distance of your company’s trips refuses the key. Until this is solved, everyone enters the distance of their trips by hand.

Check the key in the settings:

{{link}}`,
  },
}
