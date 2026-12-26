import { COUNTRY_CODES, type Country, CURRENCIES, type Currency } from '@reimbear/core'
import { bigint, boolean, jsonb, pgSchema, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core'

// These declarations give queries their types and nothing else. The SQL files in ./migrations create the tables,
// their grants and their row-level security policies, and each table added here needs a migration that does so.

const app = pgSchema('app')

export const companySettings = app.table('company_settings', {
  companyId: uuid('company_id').primaryKey(),
  country: text('country', { enum: COUNTRY_CODES as [Country, ...Country[]] }).notNull(),
  currency: text('currency', { enum: CURRENCIES as [Currency, ...Currency[]] }).notNull(),
  locale: text('locale', { enum: ['en', 'fr', 'de', 'it'] }).notNull(),
  ssoRequired: boolean('sso_required').notNull().default(false),
})

// The table app.company_key is not declared: only `companyKey` reads and writes it, in SQL.

/** One entry of the activity log. Written and checked only through `createAuditLog`. */
export const auditEvent = app.table(
  'audit_event',
  {
    companyId: uuid('company_id').notNull(),
    seq: bigint('seq', { mode: 'number' }).notNull(),
    occurredAt: timestamp('occurred_at', { withTimezone: true, precision: 3, mode: 'date' }).notNull(),
    actorId: uuid('actor_id'),
    action: text('action').notNull(),
    targetId: text('target_id'),
    data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
    prevHash: text('prev_hash').notNull(),
    hash: text('hash').notNull(),
  },
  (table) => [primaryKey({ columns: [table.companyId, table.seq] })],
)
