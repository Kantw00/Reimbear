import type accounting from './locales/en/accounting.json'
import type admin from './locales/en/admin.json'
import type approvals from './locales/en/approvals.json'
import type auth from './locales/en/auth.json'
import type common from './locales/en/common.json'
import type configure from './locales/en/configure.json'
import type errors from './locales/en/errors.json'
import type expenses from './locales/en/expenses.json'
import type gallery from './locales/en/gallery.json'
import type notices from './locales/en/notices.json'
import type policy from './locales/en/policy.json'
import type policySettings from './locales/en/policySettings.json'
import type refusals from './locales/en/refusals.json'
import type reports from './locales/en/reports.json'

type Messages = typeof common & {
  accounting: typeof accounting
  admin: typeof admin
  approvals: typeof approvals
  auth: typeof auth
  configure: typeof configure
  errors: typeof errors
  expenses: typeof expenses
  gallery: typeof gallery
  notices: typeof notices
  policy: typeof policy
  policySettings: typeof policySettings
  refusals: typeof refusals
  reports: typeof reports
}

// The English catalogues are the list of keys: a key that they do not hold is a type error.
declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: 'translation'
    resources: { translation: Messages }
  }
}
