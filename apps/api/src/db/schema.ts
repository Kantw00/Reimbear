import { type AnyCountry, DISTANCE_UNITS, TAX_MODES, type TimeZone } from '@reimbear/core'
import { bigint, boolean, jsonb, pgSchema, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core'

// These declarations give queries their types and nothing else. The SQL files in ./migrations create the tables,
// their grants and their row-level security policies, and each table added here needs a migration that does so.

const app = pgSchema('app')

export const companySettings = app.table('company_settings', {
  companyId: uuid('company_id').primaryKey(),
  country: text('country').$type<AnyCountry>().notNull(),
  currency: text('currency').notNull(),
  locale: text('locale', { enum: ['en', 'fr', 'de', 'it'] }).notNull(),
  ssoRequired: boolean('sso_required').notNull().default(false),
  /** Null where that of the rules of the country counts. Ask `timeZoneOf`, and never this column alone. */
  timeZone: text('time_zone').$type<TimeZone>(),
  /** Whether it was ever changed. The years of the retention are counted so that nothing is due earlier by it. */
  timeZoneChanged: boolean('time_zone_changed').notNull().default(false),
  distanceUnit: text('distance_unit', { enum: DISTANCE_UNITS }).notNull().default('km'),
  taxMode: text('tax_mode', { enum: TAX_MODES }).notNull().default('rates'),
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
