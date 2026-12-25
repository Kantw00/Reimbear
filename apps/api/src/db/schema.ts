import { boolean, pgSchema, text, uuid } from 'drizzle-orm/pg-core'

// These declarations give queries their types and nothing else. The SQL files in ./migrations create the tables,
// their grants and their row-level security policies, and each table added here needs a migration that does so.

const app = pgSchema('app')

export const companySettings = app.table('company_settings', {
  companyId: uuid('company_id').primaryKey(),
  country: text('country', { enum: ['CH', 'FR'] }).notNull(),
  currency: text('currency', { enum: ['CHF', 'EUR'] }).notNull(),
  locale: text('locale', { enum: ['en', 'fr', 'de', 'it'] }).notNull(),
  ssoRequired: boolean('sso_required').notNull().default(false),
})
