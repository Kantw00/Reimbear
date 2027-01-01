import {
  bigint,
  boolean,
  customType,
  date,
  integer,
  jsonb,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core'

// The tables of the accounting exports, the payments, the look and the reading of receipts, reached by the role
// reimbear_app. As in ./schema.ts, these declarations give queries their types and nothing else: the constraints, the
// grants, the policies and the triggers are in ./migrations. They are not part of `Schema`, so queries use the query
// builder and never `db.query`.

const app = pgSchema('app')

const PROVIDERS = ['anthropic'] as const

const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' })
const time = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' })
/** A day, written YYYY-MM-DD. */
const day = (name: string) => date(name, { mode: 'string' })
/** A whole number that can pass what an integer holds: an amount, a number of a series, tokens. */
const whole = (name: string) => bigint(name, { mode: 'number' })
const id = () => uuid('id').notNull().defaultRandom()
const companyId = () => uuid('company_id').notNull()
const createdAt = () => time('created_at').notNull().defaultNow()

export const bankAccount = app.table(
  'bank_account',
  {
    id: id(),
    companyId: companyId(),
    /** Null for the account of the company itself. */
    ownerId: uuid('owner_id'),
    /**
     * The name, the IBAN or the numbers of the country, and the address, under the key of the company with the context
     * `bank_account:<id>`. Empty once they were erased.
     */
    detailsEncrypted: text('details_encrypted').notNull(),
    /** The end of the IBAN, or of the number of an account without one: one to four characters. */
    ibanEnd: text('iban_end').notNull(),
    state: text('state', { enum: ['pending', 'confirmed', 'replaced', 'refused'] })
      .notNull()
      .default('pending'),
    enteredBy: uuid('entered_by').notNull(),
    /** Who confirmed or refused it. */
    decidedBy: uuid('decided_by'),
    decidedAt: time('decided_at'),
    /** Since when a confirmed account is not paid, because a newer one was refused. */
    heldAt: time('held_at'),
    createdAt: createdAt(),
  },
  (table) => [primaryKey({ columns: [table.companyId, table.id] })],
)

/** An export of accounting entries: the table `export`, whose name is a keyword here. */
export const accountingExport = app.table(
  'export',
  {
    id: id(),
    companyId: companyId(),
    number: whole('number').notNull(),
    /** The entries as they were written, or empty once they were erased. */
    entriesEncrypted: bytea('entries_encrypted').notNull(),
    entryCount: integer('entry_count').notNull(),
    firstEntry: whole('first_entry').notNull(),
    lastEntry: whole('last_entry').notNull(),
    total: whole('total').notNull(),
    bodySha256: bytea('body_sha256').notNull(),
    createdBy: uuid('created_by').notNull(),
    createdAt: createdAt(),
    /** The day of the export for the company. Null for one that was made before a company could change its zone. */
    validatedOn: day('validated_on'),
  },
  (table) => [primaryKey({ columns: [table.companyId, table.id] })],
)

/** Its key is what makes an expense be exported once. */
export const exportItem = app.table(
  'export_item',
  {
    companyId: companyId(),
    expenseId: uuid('expense_id').notNull(),
    exportId: uuid('export_id').notNull(),
    entryNumber: whole('entry_number').notNull(),
  },
  (table) => [primaryKey({ columns: [table.companyId, table.expenseId] })],
)

export const paymentBatch = app.table(
  'payment_batch',
  {
    id: id(),
    companyId: companyId(),
    number: whole('number').notNull(),
    state: text('state', { enum: ['prepared', 'reimbursed', 'cancelled'] })
      .notNull()
      .default('prepared'),
    currency: text('currency').notNull(),
    executeOn: day('execute_on').notNull(),
    /** The account that pays. Null when everybody is paid another way, and the company has none to pay from. */
    accountId: uuid('account_id'),
    /** With both, the file is a ZIP that holds the one for the bank and the list. */
    fileKind: text('file_kind', { enum: ['pain.001', 'csv', 'pain.001+csv'] }).notNull(),
    /** Whether numbers in the list have an apostrophe in front, for a spreadsheet. */
    hasApostrophes: boolean('has_apostrophes').notNull().default(false),
    /** Empty once it was erased. */
    fileEncrypted: bytea('file_encrypted').notNull(),
    fileSha256: bytea('file_sha256').notNull(),
    bodySha256: bytea('body_sha256').notNull(),
    createdBy: uuid('created_by').notNull(),
    createdAt: createdAt(),
    /** Who marked it as reimbursed or cancelled it. */
    closedBy: uuid('closed_by'),
    closedAt: time('closed_at'),
    cancelReason: text('cancel_reason'),
    /** Whoever cancelled it said that the bank did not execute its file. */
    notExecutedConfirmed: boolean('not_executed_confirmed').notNull().default(false),
    firstDownloadedAt: time('first_downloaded_at'),
    downloadedBy: uuid('downloaded_by'),
  },
  (table) => [primaryKey({ columns: [table.companyId, table.id] })],
)

/** What one person gets in a batch. */
export const payment = app.table(
  'payment',
  {
    id: id(),
    companyId: companyId(),
    batchId: uuid('batch_id').notNull(),
    personId: uuid('person_id').notNull(),
    /** Null when no transfer is made. */
    accountId: uuid('account_id'),
    amount: whole('amount').notNull(),
    /** Paid another way: in the batch, not in its file. */
    byHand: boolean('by_hand').notNull().default(false),
    /** In a batch with both kinds of file: paid from the list, and not by the file for the bank. */
    inList: boolean('in_list').notNull().default(false),
  },
  (table) => [primaryKey({ columns: [table.companyId, table.id] })],
)

/** One report of a payment. */
export const paymentItem = app.table(
  'payment_item',
  {
    id: id(),
    companyId: companyId(),
    paymentId: uuid('payment_id').notNull(),
    reportId: uuid('report_id').notNull(),
    personId: uuid('person_id').notNull(),
    /** Negative for a reversal. */
    amount: whole('amount').notNull(),
    /** When its batch was cancelled: the report can be paid again. */
    releasedAt: time('released_at'),
  },
  (table) => [primaryKey({ columns: [table.companyId, table.id] })],
)

export const companyLook = app.table('company_look', {
  companyId: uuid('company_id').primaryKey(),
  draft: jsonb('draft').$type<unknown>(),
  published: jsonb('published').$type<unknown>(),
  publishedAt: time('published_at'),
  publishedBy: uuid('published_by'),
  /** 0 until something is published. */
  version: integer('version').notNull().default(0),
})

export const lookAsset = app.table(
  'look_asset',
  {
    id: id(),
    companyId: companyId(),
    kind: text('kind', { enum: ['logo-light', 'logo-dark', 'icon', 'welcome'] }).notNull(),
    objectKey: text('object_key').notNull(),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    sha256: bytea('sha256').notNull(),
    byteSize: integer('byte_size').notNull(),
    createdAt: createdAt(),
  },
  (table) => [primaryKey({ columns: [table.companyId, table.id] })],
)

export const readingSettings = app.table('reading_settings', {
  companyId: uuid('company_id').primaryKey(),
  provider: text('provider', { enum: PROVIDERS }).notNull().default('anthropic'),
  /** Under the key of the company, with the context `reading_settings.key`. */
  keyEncrypted: text('key_encrypted'),
  keyEnd: text('key_end'),
  state: text('state', { enum: ['off', 'untested', 'working', 'refused', 'no-credit'] })
    .notNull()
    .default('off'),
  monthlyTokenLimit: whole('monthly_token_limit').notNull().default(10_000_000),
  dailyPerPerson: integer('daily_per_person').notNull().default(50),
  setBy: uuid('set_by'),
  setAt: time('set_at'),
  testedAt: time('tested_at'),
})

/** One time that a receipt is read, with what was proposed. */
export const reading = app.table(
  'reading',
  {
    id: id(),
    companyId: companyId(),
    receiptId: uuid('receipt_id').notNull(),
    state: text('state', { enum: ['waiting', 'running', 'done', 'failed'] })
      .notNull()
      .default('waiting'),
    reason: text('reason'),
    attempts: integer('attempts').notNull().default(0),
    provider: text('provider', { enum: PROVIDERS }).notNull(),
    fields: jsonb('fields').$type<unknown>(),
    createdAt: createdAt(),
    finishedAt: time('finished_at'),
  },
  (table) => [primaryKey({ columns: [table.companyId, table.id] })],
)

/** The tokens that a reading reserved and spent. It outlives the reading, which goes with its receipt. */
export const readingUse = app.table(
  'reading_use',
  {
    companyId: companyId(),
    readingId: uuid('reading_id').notNull(),
    personId: uuid('person_id').notNull(),
    at: time('at').notNull().defaultNow(),
    /** For one request. */
    reservedTokens: integer('reserved_tokens').notNull(),
    /** Reserved for the requests before that got no complete answer. The provider may have billed them. */
    unansweredTokens: integer('unanswered_tokens').notNull().default(0),
    /** Null until the provider says it. */
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
  },
  (table) => [primaryKey({ columns: [table.companyId, table.readingId] })],
)

export type BankAccountRow = typeof bankAccount.$inferSelect
export type ExportRow = typeof accountingExport.$inferSelect
export type PaymentBatchRow = typeof paymentBatch.$inferSelect
export type PaymentRow = typeof payment.$inferSelect
export type PaymentItemRow = typeof paymentItem.$inferSelect
export type ReadingRow = typeof reading.$inferSelect
