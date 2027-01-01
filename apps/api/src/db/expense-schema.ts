import {
  AMOUNT_SUBJECTS,
  LIMIT_UNITS,
  LONG_FLIGHT_KM,
  MEALS,
  POLICY_LEVELS,
  type ReportAction,
  type ReportState,
  type Role,
  TRAIN_CLASSES,
  TRAVEL_CLASSES,
  TRAVELS_BY,
} from '@reimbear/core'
import type { ExpenseKind } from '@reimbear/reading'
import {
  bigint,
  boolean,
  customType,
  date,
  doublePrecision,
  integer,
  jsonb,
  numeric,
  pgSchema,
  primaryKey,
  smallint,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core'
import type { PolicyAnswers } from '../policy/answers.ts'

// The tables of the expense workflow, reached by the role reimbear_app. As in ./schema.ts, these declarations give
// queries their types and nothing else: the constraints, the grants, the policies and the triggers are in ./migrations.
// They are not part of `Schema`, so queries use the query builder and never `db.query`.

const app = pgSchema('app')
const ref = pgSchema('ref')

const REPORT_STATES = [
  'draft',
  'submitted',
  'approved',
  'reviewed',
  'exported',
  'reimbursed',
] as const satisfies readonly ReportState[]
const STEP_ACTIONS = [
  'create',
  'submit',
  'withdraw',
  'approve',
  'refuse',
  'ask-correction',
  'correct',
  'return',
  'review',
  'export',
  'reimburse',
  'reverse',
] as const satisfies readonly (ReportAction | 'create' | 'correct' | 'reverse')[]
const VEHICLE_KINDS = ['car', 'motorcycle', 'moped', 'bicycle'] as const
const LEVELS = ['warn', 'block'] as const

const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' })
const time = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' })
/** A day, written YYYY-MM-DD. */
const day = (name: string) => date(name, { mode: 'string' })
/** A whole number in the smallest unit of a currency. */
const money = (name: string) => bigint(name, { mode: 'number' })
/** Unique within its company only. */
const id = () => uuid('id').notNull().defaultRandom()
const companyId = () => uuid('company_id').notNull()
const createdAt = () => time('created_at').notNull().defaultNow()
const texts = (name: string) => text(name).array().notNull().default([])

/** The people of the company of the transaction, those who left included. */
export const memberView = app
  .view('member', {
    companyId: companyId(),
    userId: uuid('user_id').notNull(),
    memberId: uuid('member_id').notNull(),
    name: text('name').notNull(),
    email: text('email').notNull(),
    locale: text('locale', { enum: ['en', 'fr', 'de', 'it'] }).notNull(),
    roles: text('roles').array().$type<Role[]>().notNull(),
    active: boolean('active').notNull(),
  })
  .existing()

/**
 * What is kept for the accounts: each report, each expense that left its report, each receipt that left its expense, and
 * each file made for the accounting or the bank, until the day `until`. It is `due` once that day has passed.
 */
export const retentionView = app
  .view('retention', {
    companyId: companyId(),
    kind: text('kind', { enum: ['report', 'expense', 'receipt', 'export', 'batch', 'account', 'vehicle'] }).notNull(),
    id: uuid('id').notNull(),
    until: day('until').notNull(),
    due: boolean('due').notNull(),
  })
  .existing()

/** Whoever has left the company and has something that nobody has to keep, with how much of it. */
export const leaverView = app
  .view('leaver', {
    companyId: companyId(),
    userId: uuid('user_id').notNull(),
    name: text('name').notNull(),
    reports: integer('reports').notNull(),
    expenses: integer('expenses').notNull(),
    receipts: integer('receipts').notNull(),
  })
  .existing()

/** The identity role reads all of it but `created_at`, and changes nothing: see `enterTeam`. */
export const team = app.table(
  'team',
  {
    id: id(),
    companyId: companyId(),
    name: text('name').notNull(),
    managerId: uuid('manager_id'),
    /** Whoever joins the company without a team named enters this one. One team at most has it. */
    newcomers: boolean('newcomers').notNull().default(false),
    archivedAt: time('archived_at'),
    createdAt: createdAt(),
  },
  (table) => [primaryKey({ columns: [table.companyId, table.id] })],
)

export const personSettings = app.table(
  'person_settings',
  {
    companyId: companyId(),
    userId: uuid('user_id').notNull(),
    teamId: uuid('team_id'),
    /** Chosen for this person. Without one, the manager of the team counts: see `managerThatCounts`. */
    managerId: uuid('manager_id'),
    substituteId: uuid('substitute_id'),
    substituteFrom: day('substitute_from'),
    substituteUntil: day('substitute_until'),
    readingSeenAt: time('reading_seen_at'),
  },
  (table) => [primaryKey({ columns: [table.companyId, table.userId] })],
)

export const accountingSettings = app.table('accounting_settings', {
  companyId: uuid('company_id').primaryKey(),
  vatRegistered: boolean('vat_registered').notNull().default(true),
  /** Null until the company confirms a period. */
  retentionYears: smallint('retention_years'),
  secondApprovalAbove: money('second_approval_above'),
  secondApproverId: uuid('second_approver_id'),
  employeesAccount: text('employees_account'),
  employeesAccountName: text('employees_account_name'),
  journal: text('journal'),
  journalName: text('journal_name'),
  exportFormat: jsonb('export_format').$type<unknown>(),
  siren: text('siren'),
  updatedAt: time('updated_at').notNull().defaultNow(),
})

/** A VAT rate of the company's own, in hundredths of a percent. */
export const vatRate = app.table(
  'vat_rate',
  {
    id: id(),
    companyId: companyId(),
    rate: integer('rate').notNull(),
    label: text('label').notNull(),
    fromDay: day('from_day').notNull(),
    untilDay: day('until_day'),
    createdAt: createdAt(),
  },
  (table) => [primaryKey({ columns: [table.companyId, table.id] })],
)

/** Written only through `recordSettingChange`. */
export const settingChange = app.table(
  'setting_change',
  {
    id: id(),
    companyId: companyId(),
    actorId: uuid('actor_id').notNull(),
    at: time('at').notNull().defaultNow(),
    area: text('area', {
      enum: [
        'approval',
        'retention',
        'accounts',
        'category',
        'project',
        'rule',
        'vat-rate',
        'mileage-rate',
        'team',
        'manager',
        'substitute',
        'reading',
        'bank-account',
        'maps',
      ],
    }).notNull(),
    targetId: uuid('target_id'),
    before: jsonb('before').$type<unknown>(),
    after: jsonb('after').$type<unknown>(),
  },
  (table) => [primaryKey({ columns: [table.companyId, table.id] })],
)

export const category = app.table(
  'category',
  {
    id: id(),
    companyId: companyId(),
    name: text('name').notNull(),
    /** The kind of expense that a reading gives and that this category stands for. */
    kind: text('kind').$type<ExpenseKind>(),
    account: text('account'),
    accountName: text('account_name'),
    vatAccount: text('vat_account'),
    vatAccountName: text('vat_account_name'),
    vatRecoveryPercent: smallint('vat_recovery_percent').notNull().default(100),
    needsAttendees: boolean('needs_attendees').notNull().default(false),
    position: integer('position').notNull(),
    archivedAt: time('archived_at'),
    createdAt: createdAt(),
  },
  (table) => [primaryKey({ columns: [table.companyId, table.id] })],
)

export const project = app.table(
  'project',
  {
    id: id(),
    companyId: companyId(),
    name: text('name').notNull(),
    code: text('code'),
    archivedAt: time('archived_at'),
    createdAt: createdAt(),
  },
  (table) => [primaryKey({ columns: [table.companyId, table.id] })],
)

export const expenseRule = app.table(
  'expense_rule',
  {
    id: id(),
    companyId: companyId(),
    kind: text('kind', { enum: ['limit', 'receipt-required', 'max-delay', 'duplicate'] }).notNull(),
    categoryId: uuid('category_id'),
    amount: money('amount'),
    days: integer('days'),
    level: text('level', { enum: LEVELS }).notNull(),
    createdAt: createdAt(),
  },
  (table) => [primaryKey({ columns: [table.companyId, table.id] })],
)

/** What exists once in the policy of a company. A rule whose level is null is off. */
export const policy = app.table('policy', {
  companyId: uuid('company_id').primaryKey(),
  /** False while nobody has saved a policy, and the row only counts the changes of the rules of `expenseRule`. */
  isSet: boolean('is_set').notNull().default(true),
  version: integer('version').notNull().default(1),
  changedAt: time('changed_at').notNull().defaultNow(),
  mealsLevel: text('meals_level', { enum: POLICY_LEVELS }),
  guestsLevel: text('guests_level', { enum: POLICY_LEVELS }),
  hotelsLevel: text('hotels_level', { enum: POLICY_LEVELS }),
  hotelBookingLevel: text('hotel_booking_level', { enum: ['inform'] }),
  hotelBookingDays: integer('hotel_booking_days'),
  shortFlightLevel: text('short_flight_level', { enum: ['inform', 'warn'] }),
  shortFlightDays: integer('short_flight_days'),
  shortFlightClass: text('short_flight_class', { enum: TRAVEL_CLASSES }),
  longFlightLevel: text('long_flight_level', { enum: ['inform', 'warn'] }),
  longFlightDays: integer('long_flight_days'),
  longFlightClass: text('long_flight_class', { enum: TRAVEL_CLASSES }),
  longFlightFromKm: integer('long_flight_from_km').notNull().default(LONG_FLIGHT_KM),
  trainLevel: text('train_level', { enum: ['inform'] }),
  trainClass: text('train_class', { enum: TRAIN_CLASSES }),
  city: text('city'),
  cityCountry: text('city_country'),
  cityId: integer('city_id'),
  neverPaid: texts('never_paid'),
  words: text('words'),
  /** This rule and the next two are here when they inform or are off, and in `expenseRule` when they warn or block. */
  receiptLevel: text('receipt_level', { enum: ['inform'] }),
  receiptAbove: money('receipt_above'),
  delayLevel: text('delay_level', { enum: ['inform'] }),
  delayDays: integer('delay_days'),
  duplicateLevel: text('duplicate_level', { enum: ['inform'] }),
})

/** An amount of the policy, for everybody or for a team, or the class of a flight for a team. */
export const policyAmount = app.table(
  'policy_amount',
  {
    id: id(),
    companyId: companyId(),
    subject: text('subject', { enum: [...AMOUNT_SUBJECTS, 'limit', 'short-flight', 'long-flight'] }).notNull(),
    teamId: uuid('team_id'),
    country: text('country'),
    city: text('city'),
    /** The city as `plainMerchant` writes it. */
    cityKey: text('city_key'),
    cityId: integer('city_id'),
    categoryId: uuid('category_id'),
    unit: text('unit', { enum: LIMIT_UNITS }),
    /** Of a limit for everybody only. */
    level: text('level', { enum: POLICY_LEVELS }),
    amount: money('amount'),
    travelClass: text('travel_class', { enum: TRAVEL_CLASSES }),
    createdAt: createdAt(),
  },
  (table) => [primaryKey({ columns: [table.companyId, table.id] })],
)

/** Written only through `nextNumber`. */
export const counter = app.table(
  'counter',
  {
    companyId: companyId(),
    name: text('name', { enum: ['report', 'entry', 'export', 'batch'] }).notNull(),
    value: bigint('value', { mode: 'number' }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.companyId, table.name] })],
)

export const receipt = app.table(
  'receipt',
  {
    id: id(),
    companyId: companyId(),
    ownerId: uuid('owner_id').notNull(),
    originalName: text('original_name').notNull(),
    mediaType: text('media_type', { enum: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'] }).notNull(),
    byteSize: integer('byte_size').notNull(),
    sha256: bytea('sha256').notNull(),
    objectKey: text('object_key').notNull(),
    receivedAt: time('received_at').notNull().defaultNow(),
    previewState: text('preview_state', { enum: ['pending', 'ready', 'failed'] })
      .notNull()
      .default('pending'),
    previewError: text('preview_error'),
    pageCount: integer('page_count'),
    /** The first submission of a report that holds it. */
    lockedAt: time('locked_at'),
    retainUntil: day('retain_until'),
  },
  (table) => [primaryKey({ columns: [table.companyId, table.id] })],
)

export const receiptPage = app.table(
  'receipt_page',
  {
    companyId: companyId(),
    receiptId: uuid('receipt_id').notNull(),
    page: integer('page').notNull(),
    objectKey: text('object_key').notNull(),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    byteSize: integer('byte_size').notNull(),
  },
  (table) => [primaryKey({ columns: [table.companyId, table.receiptId, table.page] })],
)

/** A file to delete from the store once `removeAfter` has passed. */
export const fileRemoval = app.table(
  'file_removal',
  {
    id: id(),
    companyId: companyId(),
    objectKey: text('object_key').notNull(),
    reason: text('reason', { enum: ['deleted', 'replaced', 'orphan'] }).notNull(),
    removeAfter: time('remove_after').notNull(),
    /** What it takes from the storage of the company until then, 0 where that is not known. */
    byteSize: bigint('byte_size', { mode: 'number' }).notNull().default(0),
  },
  (table) => [primaryKey({ columns: [table.companyId, table.id] })],
)

export const report = app.table(
  'report',
  {
    id: id(),
    companyId: companyId(),
    ownerId: uuid('owner_id').notNull(),
    number: bigint('number', { mode: 'number' }).notNull(),
    title: text('title').notNull(),
    state: text('state', { enum: REPORT_STATES }).notNull().default('draft'),
    round: integer('round').notNull().default(1),
    /** The approval that the report waits for, or the last one it had. */
    level: smallint('level').$type<1 | 2>().notNull().default(1),
    needsSecond: boolean('needs_second').notNull().default(false),
    currency: text('currency').notNull(),
    /** Fixed at submission. */
    total: money('total'),
    submittedAt: time('submitted_at'),
    approvedAt: time('approved_at'),
    reviewedAt: time('reviewed_at'),
    exportedAt: time('exported_at'),
    reimbursedAt: time('reimbursed_at'),
    reversesId: uuid('reverses_id'),
    /** Made for one expense that was sent on its own. */
    single: boolean('single').notNull().default(false),
    bodySha256: bytea('body_sha256'),
    /** When its texts and receipts went, after the legal period. */
    erasedAt: time('erased_at'),
    version: integer('version').notNull().default(1),
    /** Left to the database: the rows of a reversal are accepted only in the transaction that made this time. */
    createdAt: createdAt(),
  },
  (table) => [primaryKey({ columns: [table.companyId, table.id] })],
)

export const reportSubmission = app.table(
  'report_submission',
  {
    companyId: companyId(),
    reportId: uuid('report_id').notNull(),
    round: integer('round').notNull(),
    total: money('total').notNull(),
    content: jsonb('content').$type<unknown>().notNull(),
    sha256: bytea('sha256').notNull(),
    at: time('at').notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.companyId, table.reportId, table.round] })],
)

export const approval = app.table(
  'approval',
  {
    id: id(),
    companyId: companyId(),
    reportId: uuid('report_id').notNull(),
    round: integer('round').notNull(),
    level: smallint('level').$type<1 | 2>().notNull(),
    actorId: uuid('actor_id').notNull(),
    /** The absent person whom the actor replaced. */
    actingForId: uuid('acting_for_id'),
    decision: text('decision', { enum: ['approved', 'refused', 'correction'] }).notNull(),
    reason: text('reason'),
    decidedAt: time('decided_at').notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.companyId, table.id] })],
)

export const reportStep = app.table(
  'report_step',
  {
    id: id(),
    companyId: companyId(),
    reportId: uuid('report_id').notNull(),
    round: integer('round').notNull(),
    action: text('action', { enum: STEP_ACTIONS }).notNull(),
    fromState: text('from_state', { enum: REPORT_STATES }),
    toState: text('to_state', { enum: REPORT_STATES }).notNull(),
    actorId: uuid('actor_id'),
    reason: text('reason'),
    at: time('at').notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.companyId, table.id] })],
)

export const reportComment = app.table(
  'report_comment',
  {
    id: id(),
    companyId: companyId(),
    reportId: uuid('report_id').notNull(),
    expenseId: uuid('expense_id'),
    authorId: uuid('author_id').notNull(),
    body: text('body').notNull(),
    createdAt: createdAt(),
  },
  (table) => [primaryKey({ columns: [table.companyId, table.id] })],
)

export const expense = app.table(
  'expense',
  {
    id: id(),
    companyId: companyId(),
    ownerId: uuid('owner_id').notNull(),
    /** Null while the expense waits with its owner. */
    reportId: uuid('report_id'),
    kind: text('kind', { enum: ['purchase', 'mileage', 'reversal'] }).notNull(),
    spentOn: day('spent_on'),
    datePrinted: text('date_printed'),
    merchant: text('merchant'),
    merchantLatin: text('merchant_latin'),
    /** Of what `merchantSha256` of ../expenses/duplicates.ts compares. */
    merchantSha256: bytea('merchant_sha256'),
    note: text('note'),
    categoryId: uuid('category_id'),
    projectId: uuid('project_id'),
    country: text('country'),
    currency: text('currency'),
    amount: money('amount'),
    currencyDigits: smallint('currency_digits'),
    tip: money('tip'),
    /** The amount in the currency of the company. */
    companyAmount: money('company_amount'),
    rate: text('rate'),
    rateSource: text('rate_source', { enum: ['same', 'ecb', 'ec-monthly', 'card', 'typed'] }),
    rateDay: day('rate_day'),
    receiptId: uuid('receipt_id'),
    /** Written by the database, like the next one. */
    receiptSha256: bytea('receipt_sha256'),
    /** Of the person, the day, the amount, the currency and the merchant. */
    purchaseSha256: bytea('purchase_sha256'),
    readingId: uuid('reading_id'),
    confirmedFields: texts('confirmed_fields'),
    attendees: texts('attendees'),
    // What the policy asks for, null as long as nobody said it: see `ExpenseFacts`.
    meal: text('meal', { enum: MEALS }),
    people: smallint('people'),
    nights: smallint('nights'),
    city: text('city'),
    cityId: integer('city_id'),
    travelsBy: text('travels_by', { enum: TRAVELS_BY }),
    fromCity: text('from_city'),
    fromCityId: integer('from_city_id'),
    toCity: text('to_city'),
    toCityId: integer('to_city_id'),
    bookedOn: day('booked_on'),
    departsOn: day('departs_on'),
    distanceKm: integer('distance_km'),
    /** What the policy said when it was last sent. See ../policy/answers.ts. */
    policyAnswers: jsonb('policy_answers').$type<PolicyAnswers>(),
    reversesId: uuid('reverses_id'),
    /** The first submission. */
    lockedAt: time('locked_at'),
    /** When its owner took it away after that. */
    withdrawnAt: time('withdrawn_at'),
    version: integer('version').notNull().default(1),
    createdAt: createdAt(),
    updatedAt: time('updated_at').notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.companyId, table.id] })],
)

export const expenseLine = app.table(
  'expense_line',
  {
    id: id(),
    companyId: companyId(),
    expenseId: uuid('expense_id').notNull(),
    position: integer('position').notNull(),
    vatRate: integer('vat_rate').notNull(),
    gross: money('gross').notNull(),
    vat: money('vat').notNull(),
    account: text('account'),
    vatAccount: text('vat_account'),
    recoveryPercent: smallint('recovery_percent'),
    bookedGross: money('booked_gross'),
    bookedVat: money('booked_vat'),
    bookedRecoverable: money('booked_recoverable'),
    bookedPercent: smallint('booked_percent'),
    bookedAccount: text('booked_account'),
    bookedAccountName: text('booked_account_name'),
    bookedVatAccount: text('booked_vat_account'),
    bookedVatAccountName: text('booked_vat_account_name'),
  },
  (table) => [primaryKey({ columns: [table.companyId, table.id] })],
)

export const expenseTax = app.table(
  'expense_tax',
  {
    id: id(),
    companyId: companyId(),
    expenseId: uuid('expense_id').notNull(),
    position: integer('position').notNull(),
    label: text('label').notNull(),
    rate: integer('rate'),
    amount: money('amount').notNull(),
  },
  (table) => [primaryKey({ columns: [table.companyId, table.id] })],
)

export const ruleFinding = app.table(
  'rule_finding',
  {
    id: id(),
    companyId: companyId(),
    expenseId: uuid('expense_id').notNull(),
    /** Written by the database: the report that held the expense then. */
    reportId: uuid('report_id'),
    round: integer('round').notNull(),
    kind: text('kind', {
      enum: [
        'limit',
        'receipt-required',
        'max-delay',
        'duplicate',
        'charged-far-from-rate',
        'rate-not-verified',
        'vat-differs',
        'unusual-rate',
        'rates-unknown',
        'differs-from-reading',
        'doubted-by-reading',
        'invoice-needs-company-name',
        'new-vehicle',
        'vehicle-changed',
        'mileage-limit',
        'rate-set-by-driver',
        'typed-by-hand',
        'mileage-year-set-right',
        'distance-changed',
        'distance-not-measured',
        'policy-amount',
        'policy-booking',
      ],
    }).notNull(),
    level: text('level', { enum: LEVELS }).notNull(),
    rule: jsonb('rule').$type<unknown>(),
    detail: jsonb('detail').$type<unknown>(),
    otherExpenseId: uuid('other_expense_id'),
    explanation: text('explanation'),
  },
  (table) => [primaryKey({ columns: [table.companyId, table.id] })],
)

export const expenseChange = app.table(
  'expense_change',
  {
    id: id(),
    companyId: companyId(),
    expenseId: uuid('expense_id').notNull(),
    /** The report that held the expense then. */
    reportId: uuid('report_id').notNull(),
    round: integer('round').notNull(),
    actorId: uuid('actor_id').notNull(),
    at: time('at').notNull().defaultNow(),
    before: jsonb('before').$type<unknown>().notNull(),
    after: jsonb('after').$type<unknown>().notNull(),
  },
  (table) => [primaryKey({ columns: [table.companyId, table.id] })],
)

export const vehicle = app.table(
  'vehicle',
  {
    id: id(),
    companyId: companyId(),
    ownerId: uuid('owner_id').notNull(),
    name: text('name').notNull(),
    registration: text('registration').notNull(),
    kind: text('kind', { enum: VEHICLE_KINDS }).notNull(),
    optionId: text('option_id'),
    electric: boolean('electric').notNull().default(false),
    archivedAt: time('archived_at'),
    createdAt: createdAt(),
  },
  (table) => [primaryKey({ columns: [table.companyId, table.id] })],
)

export const mileageTrip = app.table(
  'mileage_trip',
  {
    companyId: companyId(),
    expenseId: uuid('expense_id').notNull(),
    ownerId: uuid('owner_id').notNull(),
    vehicleId: uuid('vehicle_id').notNull(),
    fromPlace: text('from_place').notNull(),
    toPlace: text('to_place').notNull(),
    metres: integer('metres').notNull(),
    /** The miles as they were typed, for a trip in miles. The metres are then rounded. */
    hundredthsOfMile: integer('hundredths_of_mile'),
    year: smallint('year').notNull(),
    metresBefore: bigint('metres_before', { mode: 'number' }),
    rule: jsonb('rule').$type<unknown>(),
    ruleSource: text('rule_source', { enum: ['country', 'company'] }).notNull(),
    ruleFrom: day('rule_from').notNull(),
    wayId: uuid('way_id'),
    measured: jsonb('measured').$type<MeasuredTrip>(),
    /** The distance was typed although a service could have measured it. */
    measurable: boolean('measurable').notNull().default(false),
  },
  (table) => [primaryKey({ columns: [table.companyId, table.expenseId] })],
)

/** What was measured of the way of a trip, there and back with `bothWays`. `measuredAt` is an ISO 8601 text. */
export type MeasuredTrip = { bothWays: boolean; metres: number; provider: string; measuredAt: string }

/** A way as it was measured, between two places that the provider had found, for one person. */
export const mileageWay = app.table(
  'mileage_way',
  {
    id: id(),
    companyId: companyId(),
    ownerId: uuid('owner_id').notNull(),
    vehicleKind: text('vehicle_kind', { enum: VEHICLE_KINDS }).notNull(),
    fromPlace: text('from_place').notNull(),
    fromLat: doublePrecision('from_lat').notNull(),
    fromLon: doublePrecision('from_lon').notNull(),
    toPlace: text('to_place').notNull(),
    toLat: doublePrecision('to_lat').notNull(),
    toLon: doublePrecision('to_lon').notNull(),
    /** One way, in whole hundreds. */
    metres: integer('metres').notNull(),
    minutes: integer('minutes').notNull(),
    hasFerry: boolean('has_ferry').notNull(),
    hasToll: boolean('has_toll').notNull(),
    provider: text('provider').notNull(),
    measuredAt: time('measured_at').notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.companyId, table.id] })],
)

/** The key that addresses are found and ways measured with. */
export const mapsSettings = app.table('maps_settings', {
  companyId: uuid('company_id').primaryKey(),
  /** Under the key of the company, with the context `maps_settings.key`. */
  keyEncrypted: text('key_encrypted'),
  keyEnd: text('key_end'),
  state: text('state', { enum: ['off', 'untested', 'working', 'refused'] })
    .notNull()
    .default('off'),
  setBy: uuid('set_by'),
  setAt: time('set_at'),
  testedAt: time('tested_at'),
})

/** How much a company asked the provider on a day of its country. */
export const mapsUse = app.table(
  'maps_use',
  { companyId: companyId(), day: day('day').notNull(), requests: integer('requests').notNull() },
  (table) => [primaryKey({ columns: [table.companyId, table.day] })],
)

export const mileageRate = app.table(
  'mileage_rate',
  {
    id: id(),
    companyId: companyId(),
    vehicleKind: text('vehicle_kind', { enum: VEHICLE_KINDS }).notNull(),
    fromDay: day('from_day').notNull(),
    /** Null where the company goes back to the official rate from this day on. */
    perKm: text('per_km'),
    perMile: text('per_mile'),
    createdAt: createdAt(),
  },
  (table) => [primaryKey({ columns: [table.companyId, table.id] })],
)

export const notice = app.table(
  'notice',
  {
    id: id(),
    companyId: companyId(),
    userId: uuid('user_id').notNull(),
    kind: text('kind').notNull(),
    reportId: uuid('report_id'),
    data: jsonb('data').$type<Record<string, string>>().notNull().default({}),
    createdAt: createdAt(),
    readAt: time('read_at'),
  },
  (table) => [primaryKey({ columns: [table.companyId, table.id] })],
)

export const noticePreference = app.table(
  'notice_preference',
  {
    companyId: companyId(),
    userId: uuid('user_id').notNull(),
    kind: text('kind').notNull(),
    email: boolean('email').notNull(),
  },
  (table) => [primaryKey({ columns: [table.companyId, table.userId, table.kind] })],
)

/** What one euro is worth, as published. It belongs to no company. */
export const exchangeRate = ref.table(
  'exchange_rate',
  {
    source: text('source', { enum: ['ecb', 'ec-monthly'] }).notNull(),
    day: day('day').notNull(),
    currency: text('currency').notNull(),
    perEuro: numeric('per_euro', { precision: 20, scale: 10 }).notNull(),
    fetchedAt: time('fetched_at').notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.source, table.day, table.currency] })],
)

export type ReceiptRow = typeof receipt.$inferSelect
export type ReportRow = typeof report.$inferSelect
export type ReportStepRow = typeof reportStep.$inferSelect
export type ReportCommentRow = typeof reportComment.$inferSelect
export type ApprovalRow = typeof approval.$inferSelect
/** Without what only finds duplicates. */
export type ExpenseRow = Omit<typeof expense.$inferSelect, 'merchantSha256' | 'receiptSha256' | 'purchaseSha256'>
export type ExpenseLineRow = typeof expenseLine.$inferSelect
export type ExpenseTaxRow = typeof expenseTax.$inferSelect
export type MileageTripRow = typeof mileageTrip.$inferSelect
