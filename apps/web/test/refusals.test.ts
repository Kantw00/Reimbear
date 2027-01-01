import { expect, test } from 'vitest'
import type { BatchProblemCode } from '../../../packages/payments/src/batch.ts'
import type { Language } from '../src/i18n/index.ts'
import { type Catalogue, catalogueOf } from './catalogues.ts'

const LANGUAGES: Language[] = ['en', 'fr', 'de', 'it']

/**
 * The refusals of people, settings, receipts, expenses, mileage, reports, approval, review, export, payment, look and
 * privacy.
 */
const REFUSALS = [
  ...['MANAGER_NOT_ALLOWED', 'SUBSTITUTE_NOT_ALLOWED', 'APPROVER_NOT_ALLOWED', 'NAME_TAKEN', 'TEAM_NOT_EMPTY'],
  ...['PROOF_NEEDED', 'INVALID_CREDENTIALS', 'IBAN_INVALID', 'QR_IBAN', 'OWN_BANK_ACCOUNT', 'ALREADY_DECIDED'],
  ...['IBAN_NEEDED', 'BANK_CODE_INVALID', 'BRANCH_CODE_INVALID', 'ACCOUNT_NUMBER_INVALID', 'BANK_NAME_INVALID'],
  'ACCOUNT_TYPE_INVALID',
  ...['NEWER_ACCOUNT_WAITS', 'ACCOUNT_STOPPED'],
  ...['RETENTION_TOO_SHORT', 'RULE_EXISTS', 'RATE_EXISTS', 'ID_ALREADY_USED', 'CHANGED_MEANWHILE'],
  ...['UNKNOWN_TEAM', 'UNKNOWN_PERSON', 'UNKNOWN_COUNTRY', 'UNKNOWN_CITY', 'UNKNOWN_CURRENCY'],
  ...['UNKNOWN_CATEGORY', 'UNKNOWN_PROJECT'],
  ...['UNKNOWN_RECEIPT', 'UNKNOWN_REPORT', 'UNKNOWN_EXPENSE', 'UNKNOWN_VEHICLE', 'UNKNOWN_IMAGE'],
  ...['PERSON_STILL_ACTIVE'],
  ...['BODY_TOO_LARGE', 'HEIC_NOT_SUPPORTED', 'UNSUPPORTED_MEDIA_TYPE', 'FILE_EMPTY', 'TOO_MANY_LOOSE_RECEIPTS'],
  ...['TOO_MANY_UNSENT_EXPENSES', 'TOO_MANY_NEW_EXPENSES', 'LIMIT_REACHED', 'COMMENTS_FULL'],
  ...['RATE_LIMITED', 'STORAGE_FULL', 'COMPANY_STORAGE_FULL', 'RECEIPT_LOCKED'],
  ...['LINES_DO_NOT_ADD_UP', 'TAXES_TOO_HIGH', 'TAXES_IN_WRONG_PLACE', 'DATE_IN_FUTURE', 'RATE_UNKNOWN'],
  ...['MILEAGE_OPTION_UNKNOWN', 'MILEAGE_RATE_MISSING', 'RATE_IN_THE_PAST'],
  ...['EXPENSE_IN_REPORT', 'REPORT_FULL', 'REPORT_NOT_DRAFT', 'REPORT_WAS_SUBMITTED', 'REPORT_IS_SINGLE'],
  ...['REPORT_EMPTY', 'EXPENSES_INCOMPLETE', 'UNCONFIRMED_FIELDS', 'RULE_BLOCKS'],
  ...['NOT_YOURS_TO_APPROVE', 'OPEN_IT_FIRST', 'REASON_REQUIRED'],
  ...['REPORT_NOT_APPROVED', 'ACCOUNT_MISSING', 'ACCOUNT_INVALID', 'VAT_ACCOUNT_MISSING'],
  ...['ALREADY_REVERSED', 'NOT_REVIEWED', 'IS_A_REVERSAL'],
  ...['ALREADY_EXPORTED', 'TOO_MANY', 'ACCOUNTING_SETTINGS_MISSING', 'FEC_ACCOUNT_INVALID', 'FEC_ONLY_IN_FRANCE'],
  ...['FEC_ONLY_IN_EUROS', 'SIREN_MISSING', 'CLOSING_DATE_MISSING'],
  ...['ALREADY_IN_A_BATCH', 'BATCH_REFUSED', 'REVERSAL_LEFT_OUT', 'COMPANY_ACCOUNT_MISSING', 'BATCH_CLOSED'],
  ...['COMPANY_ACCOUNT_HELD'],
  ...[
    'FILE_WAS_DOWNLOADED',
    'NOTICE_NOT_OPTIONAL',
    'IMAGE_REFUSED',
    'PREVIEW_UNAVAILABLE',
    'KEY_REFUSED',
    'NO_CREDIT',
    'PROVIDER_DOWN',
  ],
  ...['MAPS_OFF', 'MAPS_DOWN', 'MAPS_LIMIT', 'MAPS_KEY_REFUSED', 'MAPS_KEY_MISSING', 'MAPS_KEY_OF_INSTALLATION'],
  ...['UNKNOWN_PLACE', 'UNKNOWN_WAY', 'NO_WAY'],
  ...['LIMIT_TWICE', 'RULE_INCOMPLETE', 'PLACE_EXISTS', 'PLACE_TWICE', 'EXCEPTION_EXISTS', 'UNKNOWN_LIMIT'],
  ...['AMOUNT_INVALID', 'PLACE_INVALID'],
  ...['FORBIDDEN', 'NOT_FOUND', 'INVALID_REQUEST'],
]

/** Why a person cannot be paid, beside the problems of the payment file. */
const PERSON_PROBLEMS = [
  'NO_ACCOUNT',
  'ACCOUNT_NOT_CONFIRMED',
  'ACCOUNT_HELD',
  'NOT_PAYABLE_IN_FILE',
  'PAYMENT_NEGATIVE',
]

/** The type makes sure that no problem of the payment file is forgotten here. */
const FILE_PROBLEMS: Record<BatchProblemCode, true> = {
  'empty-batch': true,
  'too-many-payments': true,
  'invalid-batch-id': true,
  'invalid-creation-date': true,
  'invalid-execution-date': true,
  'invalid-payment-id': true,
  'duplicate-payment-id': true,
  'invalid-amount': true,
  'amount-too-high': true,
  'other-currency': true,
  'name-missing': true,
  'invalid-iban': true,
  'qr-iban': true,
  'iban-outside-scheme': true,
  'invalid-account': true,
  'town-missing': true,
  'invalid-country': true,
  'post-code-too-long': true,
  'building-number-too-long': true,
  'debtor-name-missing': true,
  'debtor-invalid-iban': true,
  'debtor-qr-iban': true,
  'debtor-iban-outside-scheme': true,
  'debtor-invalid-account': true,
  'debtor-town-missing': true,
  'debtor-invalid-country': true,
  'debtor-post-code-too-long': true,
  'debtor-building-number-too-long': true,
}

/** What an expense can still need before it is submitted. */
const MISSING = [
  ...'spentOn merchant categoryId country currency amount companyAmount lines attendees'.split(' '),
  // What a rule of the policy that blocks has to know.
  ...['city', 'nights', 'meal', 'people'],
]

const RULES = ['limit', 'receipt-required', 'max-delay', 'duplicate']

const FLAGS = [
  ...['charged-far-from-rate', 'rate-not-verified', 'vat-differs', 'unusual-rate', 'rates-unknown'],
  ...['differs-from-reading', 'doubted-by-reading', 'typed-by-hand', 'invoice-needs-company-name'],
  ...['new-vehicle', 'vehicle-changed', 'mileage-limit', 'rate-set-by-driver', 'mileage-year-set-right'],
  ...['distance-changed', 'distance-not-measured', 'policy-amount', 'policy-booking'],
]

function group(language: Language, name: string): Catalogue {
  return catalogueOf(language)[name] as Catalogue
}

test.each(LANGUAGES)('every refusal and every problem of a payment has a message (%s)', (language) => {
  const messages = { ...group(language, 'errors'), ...group(language, 'refusals') }
  const codes = [...REFUSALS, ...PERSON_PROBLEMS, ...Object.keys(FILE_PROBLEMS)]
  expect(codes.filter((code) => typeof messages[code] !== 'string')).toEqual([])
})

test.each(LANGUAGES)('every missing part, every rule and every flag has a message (%s)', (language) => {
  const { missing, findings } = group(language, 'refusals')
  expect(Object.keys(missing as Catalogue).sort()).toEqual([...MISSING].sort())
  expect(Object.keys(findings as Catalogue).sort()).toEqual([...RULES, ...FLAGS].sort())
})

test('a code has its general message in one catalogue only', () => {
  // The other one would never be shown.
  const errors = group('en', 'errors')
  expect(Object.keys(group('en', 'refusals')).filter((code) => Object.hasOwn(errors, code))).toEqual([])
})

test('a refusal says what happened and what to do next', () => {
  for (const language of LANGUAGES) {
    const { places, missing, findings, ...codes } = group(language, 'refusals')
    const groups = [codes, missing, findings, ...Object.values(places as Catalogue)] as Catalogue[]
    const short = groups.flatMap(Object.entries).filter(([, text]) => !/[.?] \p{Lu}.*[.?]$/u.test(text))
    expect(short, language).toEqual([])
  }
})

test('a refusal that can be about an expense sent on its own does not call it a report', () => {
  const messages = group('en', 'refusals')
  const shared = ['REPORT_NOT_DRAFT', 'REPORT_NOT_APPROVED', 'NOT_REVIEWED', 'ALREADY_DECIDED', 'NOT_YOURS_TO_APPROVE']
  const sent = ['EXPENSES_INCOMPLETE', 'UNCONFIRMED_FIELDS', 'RULE_BLOCKS', 'OPEN_IT_FIRST', 'ALREADY_REVERSED']
  for (const code of [...shared, ...sent]) expect(messages[code], code).not.toMatch(/report/i)
})

test('the German refusals are in Swiss spelling', () => {
  expect(JSON.stringify(group('de', 'refusals'))).not.toContain('ß')
})
