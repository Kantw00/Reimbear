import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import openapi from '../../../packages/api-types/openapi.json' with { type: 'json' }

// The web and the mobile app read the reason of a refusal from the document of the API, and have words for each. The
// table is written by hand: a code that is renamed, or that a route no longer declares, fails here.

const EXPENSE = [
  ...['LINES_DO_NOT_ADD_UP', 'TAXES_TOO_HIGH', 'TAXES_IN_WRONG_PLACE', 'DATE_IN_FUTURE', 'UNKNOWN_COUNTRY'],
  'UNKNOWN_CITY',
  ...['UNKNOWN_CURRENCY', 'UNKNOWN_CATEGORY', 'UNKNOWN_PROJECT', 'UNKNOWN_RECEIPT', 'UNKNOWN_REPORT'],
]
const UNSENT = ['EXPENSES_INCOMPLETE', 'UNCONFIRMED_FIELDS', 'RULE_BLOCKS']
const MAPS_KEY = ['MAPS_KEY_REFUSED', 'MAPS_DOWN', 'MAPS_LIMIT', 'MAPS_KEY_OF_INSTALLATION']
const BANK_ACCOUNT = [
  ...['PROOF_NEEDED', 'INVALID_CREDENTIALS', 'IBAN_INVALID', 'QR_IBAN', 'IBAN_NEEDED', 'BANK_CODE_INVALID'],
  ...['BRANCH_CODE_INVALID', 'ACCOUNT_NUMBER_INVALID', 'ACCOUNT_TYPE_INVALID', 'BANK_NAME_INVALID'],
]
const KEY = ['KEY_REFUSED', 'NO_CREDIT', 'PROVIDER_DOWN']

/** The refusals that belong to each route, beside those of the guard. */
const REFUSALS: Record<string, readonly string[]> = {
  'PATCH /people/{userId}': ['MANAGER_NOT_ALLOWED', 'UNKNOWN_TEAM'],
  'POST /teams': ['NAME_TAKEN', 'MANAGER_NOT_ALLOWED', 'LIMIT_REACHED'],
  'PATCH /teams/{id}': ['NAME_TAKEN', 'TEAM_NOT_EMPTY', 'MANAGER_NOT_ALLOWED'],
  'PUT /teams/{id}/members': ['UNKNOWN_PERSON'],
  'PUT /people/me/substitute': ['SUBSTITUTE_NOT_ALLOWED'],
  'PUT /bank-account': BANK_ACCOUNT,
  'PUT /company-account': BANK_ACCOUNT,
  'POST /bank-accounts/{id}/confirm': [
    ...['FORBIDDEN', 'PROOF_NEEDED', 'INVALID_CREDENTIALS', 'OWN_BANK_ACCOUNT', 'ALREADY_DECIDED'],
  ],
  'POST /bank-accounts/{id}/refuse': ['FORBIDDEN', 'OWN_BANK_ACCOUNT', 'ALREADY_DECIDED'],
  'PATCH /accounting-settings': ['APPROVER_NOT_ALLOWED', 'RETENTION_TOO_SHORT', 'RATES_IN_USE'],
  'POST /categories': ['NAME_TAKEN', 'LIMIT_REACHED'],
  'PATCH /categories/{id}': ['NAME_TAKEN'],
  'POST /projects': ['NAME_TAKEN', 'LIMIT_REACHED'],
  'PATCH /projects/{id}': ['NAME_TAKEN'],
  'POST /rules': ['RULE_EXISTS'],
  'POST /vat-rates': ['RATE_EXISTS'],
  'POST /receipts': [
    ...['BODY_TOO_LARGE', 'HEIC_NOT_SUPPORTED', 'UNSUPPORTED_MEDIA_TYPE', 'ID_ALREADY_USED', 'FILE_EMPTY'],
    ...['TOO_MANY_LOOSE_RECEIPTS', 'RATE_LIMITED', 'STORAGE_FULL', 'COMPANY_STORAGE_FULL'],
  ],
  'DELETE /receipts/{id}': ['RECEIPT_LOCKED'],
  'POST /expenses': [...EXPENSE, 'TOO_MANY_UNSENT_EXPENSES', 'TOO_MANY_NEW_EXPENSES'],
  'PATCH /expenses/{id}': ['REPORT_NOT_DRAFT', 'CHANGED_MEANWHILE', ...EXPENSE],
  'DELETE /expenses/{id}': ['REPORT_NOT_DRAFT'],
  'GET /exchange-rates': ['RATE_UNKNOWN'],
  'POST /vehicles': ['MILEAGE_OPTION_UNKNOWN', 'LIMIT_REACHED'],
  'PATCH /vehicles/{id}': ['MILEAGE_OPTION_UNKNOWN'],
  'POST /mileage/estimate': ['MILEAGE_RATE_MISSING'],
  'POST /mileage': ['UNKNOWN_VEHICLE', 'UNKNOWN_WAY', 'TOO_MANY_UNSENT_EXPENSES', 'TOO_MANY_NEW_EXPENSES'],
  'PATCH /mileage/{expenseId}': ['UNKNOWN_VEHICLE', 'UNKNOWN_WAY'],
  'PUT /mileage/rates': ['RATE_IN_THE_PAST', 'MILEAGE_RATE_MISSING', 'CHANGED_MEANWHILE'],
  'DELETE /mileage/rates/{id}': ['RATE_IN_THE_PAST', 'CHANGED_MEANWHILE'],
  'PATCH /rules/{id}': ['CHANGED_MEANWHILE'],
  'DELETE /rules/{id}': ['CHANGED_MEANWHILE'],
  'PUT /policy': [
    ...['CHANGED_MEANWHILE', 'UNKNOWN_CATEGORY', 'UNKNOWN_COUNTRY', 'LIMIT_TWICE', 'RULE_INCOMPLETE'],
    ...['AMOUNT_INVALID', 'PLACE_INVALID', 'PLACE_TWICE'],
  ],
  'POST /policy/places': ['PLACE_EXISTS', 'LIMIT_REACHED', 'UNKNOWN_COUNTRY'],
  'PUT /policy/places': [
    ...['CHANGED_MEANWHILE', 'PLACE_TWICE', 'LIMIT_REACHED', 'UNKNOWN_COUNTRY', 'AMOUNT_INVALID', 'PLACE_INVALID'],
  ],
  'PATCH /policy/places/{id}': ['CHANGED_MEANWHILE'],
  'DELETE /policy/places/{id}': ['CHANGED_MEANWHILE'],
  'POST /policy/exceptions': [
    ...['EXCEPTION_EXISTS', 'LIMIT_REACHED', 'UNKNOWN_TEAM', 'UNKNOWN_COUNTRY', 'UNKNOWN_CATEGORY', 'UNKNOWN_LIMIT'],
  ],
  'PATCH /policy/exceptions/{id}': ['CHANGED_MEANWHILE'],
  'DELETE /policy/exceptions/{id}': ['CHANGED_MEANWHILE'],
  'POST /reports': ['EXPENSE_IN_REPORT', 'UNKNOWN_EXPENSE', 'REPORT_FULL'],
  'PATCH /reports/{id}': ['REPORT_NOT_DRAFT', 'REPORT_IS_SINGLE', 'UNKNOWN_EXPENSE', 'REPORT_FULL'],
  'DELETE /reports/{id}': ['REPORT_NOT_DRAFT', 'REPORT_WAS_SUBMITTED', 'REPORT_IS_SINGLE'],
  'POST /reports/{id}/submit': ['REPORT_NOT_DRAFT', 'REPORT_EMPTY', 'RATE_LIMITED', ...UNSENT],
  'POST /expenses/submit': ['EXPENSE_IN_REPORT', 'CHANGED_MEANWHILE', 'UNKNOWN_EXPENSE', 'RATE_LIMITED', ...UNSENT],
  'POST /reports/{id}/withdraw': ['ALREADY_DECIDED', 'RATE_LIMITED'],
  'POST /reports/{id}/comments': ['COMMENTS_CLOSED', 'COMMENTS_FULL', 'ID_ALREADY_USED', 'RATE_LIMITED'],
  'POST /approvals/approve': ['NOT_YOURS_TO_APPROVE', 'CHANGED_MEANWHILE', 'ALREADY_DECIDED', 'OPEN_IT_FIRST'],
  'POST /approvals/{id}/approve': ['ALREADY_DECIDED', 'CHANGED_MEANWHILE'],
  'POST /approvals/{id}/refuse': ['ALREADY_DECIDED', 'CHANGED_MEANWHILE', 'REASON_REQUIRED'],
  'POST /approvals/{id}/ask-correction': ['ALREADY_DECIDED', 'CHANGED_MEANWHILE', 'REASON_REQUIRED'],
  'PATCH /review/expenses/{id}': ['REPORT_NOT_APPROVED', 'LINES_DO_NOT_ADD_UP'],
  'POST /review/complete': [
    ...['ACCOUNT_MISSING', 'ACCOUNT_INVALID', 'VAT_ACCOUNT_MISSING', 'CHANGED_MEANWHILE', 'REPORT_NOT_APPROVED'],
  ],
  'POST /review/{id}/reverse': ['ALREADY_REVERSED', 'NOT_REVIEWED', 'IS_A_REVERSAL'],
  'POST /exports': [
    ...['ALREADY_EXPORTED', 'NOT_REVIEWED', 'TOO_MANY', 'ACCOUNTING_SETTINGS_MISSING', 'FEC_ACCOUNT_INVALID'],
  ],
  'GET /exports/{id}/file': [
    'FEC_ONLY_IN_FRANCE',
    'FEC_ONLY_IN_EUROS',
    'FEC_ACCOUNT_INVALID',
    'SIREN_MISSING',
    'CLOSING_DATE_MISSING',
  ],
  'POST /payments': [
    ...['ALREADY_IN_A_BATCH', 'BATCH_REFUSED', 'REVERSAL_LEFT_OUT', 'COMPANY_ACCOUNT_MISSING', 'COMPANY_ACCOUNT_HELD'],
    'TOO_MANY',
  ],
  'POST /payments/{id}/reimbursed': ['BATCH_CLOSED'],
  'POST /payments/{id}/cancel': ['BATCH_CLOSED', 'FILE_WAS_DOWNLOADED'],
  'PATCH /notice-preferences': ['NOTICE_NOT_OPTIONAL'],
  'POST /look/assets': [
    ...['UNSUPPORTED_MEDIA_TYPE', 'IMAGE_REFUSED', 'PREVIEW_UNAVAILABLE', 'COMPANY_STORAGE_FULL', 'RATE_LIMITED'],
  ],
  'PUT /reading/key': KEY,
  'POST /reading/test': KEY,
  'PUT /maps/key': MAPS_KEY,
  'POST /maps/test': ['MAPS_KEY_MISSING', ...MAPS_KEY],
  'POST /mileage/places': ['MAPS_OFF', 'MAPS_LIMIT', 'MAPS_DOWN', 'RATE_LIMITED'],
  'POST /mileage/ways': ['MAPS_OFF', 'MAPS_LIMIT', 'MAPS_DOWN', 'RATE_LIMITED', 'UNKNOWN_PLACE', 'NO_WAY'],
}

/** Every value that a property named `code` can have in this part of the document. */
function codesIn(schema: unknown, name?: string): string[] {
  if (typeof schema !== 'object' || schema === null) return []
  const own = name === 'code' && 'enum' in schema ? (schema.enum as (string | null)[]) : []
  return [
    ...own.filter((code) => code !== null),
    ...Object.entries(schema).flatMap(([key, value]) => codesIn(value, key)),
  ]
}

const paths = openapi.paths as Record<string, Record<string, { responses?: unknown }>>

test.each(Object.entries(REFUSALS))('%s declares its refusals', (route, codes) => {
  const [method = '', path = ''] = route.split(' ')
  const declared = codesIn(paths[`/api${path}`]?.[method.toLowerCase()]?.responses)
  expect(codes.filter((code) => !declared.includes(code))).toEqual([])
})

test('every code that the server refuses with is in the document', () => {
  const folder = join(import.meta.dirname, '../src')
  const files = readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.ts'))
  const thrown = files.flatMap((file) =>
    [...readFileSync(join(folder, file), 'utf8').matchAll(/new ApiError\(\s*\d+,\s*'([A-Z_]+)'/g)].map(
      ([, code]) => code,
    ),
  )
  expect(thrown.length).toBeGreaterThan(100)
  const declared = new Set(codesIn(openapi))
  expect([...new Set(thrown)].filter((code) => code !== undefined && !declared.has(code))).toEqual([])
})
