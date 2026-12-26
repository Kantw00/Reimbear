import type { Country } from '@reimbear/core'
import type { ExpenseKind } from '@reimbear/reading'
import { eq } from 'drizzle-orm'
import type { Tx } from '../db/client.ts'
import { accountingSettings, category, expenseRule } from '../db/expense-schema.ts'
import { companySettings } from '../db/schema.ts'
import type { Locale } from '../jobs/email.ts'
import { de } from './starter/de.ts'
import { en } from './starter/en.ts'
import { fr } from './starter/fr.ts'
import { it } from './starter/it.ts'

/** The categories that a company starts with, in their order, and the kind of expense that each stands for. */
const CATEGORIES = [
  { key: 'meals', kind: 'meal' },
  { key: 'hotel', kind: 'hotel' },
  { key: 'trainAndFlight', kind: 'train' },
  { key: 'taxiAndPublicTransport', kind: 'taxi' },
  { key: 'fuel', kind: 'fuel' },
  { key: 'parkingAndTolls', kind: 'parking' },
  { key: 'mileage', kind: null },
  { key: 'officeSupplies', kind: 'office' },
  { key: 'softwareAndPhone', kind: 'software' },
  { key: 'training', kind: 'training' },
  { key: 'other', kind: null },
] as const satisfies readonly { key: string; kind: ExpenseKind | null }[]

type StarterKey = (typeof CATEGORIES)[number]['key']
export type StarterNames = Readonly<Record<StarterKey, string>>

const NAMES: Readonly<Record<Locale, StarterNames>> = { en, fr, de, it }

/**
 * Where the VAT of an expense is not recovered: France, for the lodging of the staff and the transport of persons. No
 * accountant has checked it, nor that everything else is recovered in full. The company's own accountant decides.
 */
const WITHOUT_RECOVERY: Partial<Record<Country, readonly StarterKey[]>> = {
  FR: ['hotel', 'trainAndFlight', 'taxiAndPublicTransport'],
}

/** All of them warn, and none blocks. */
const RULES = [
  { kind: 'duplicate' },
  { kind: 'receipt-required', amount: 0 },
  { kind: 'max-delay', days: 90 },
] as const satisfies readonly Partial<typeof expenseRule.$inferInsert>[]

export type StoredSettings = typeof accountingSettings.$inferSelect
export type CompanySettings = Pick<typeof companySettings.$inferSelect, 'companyId' | 'country' | 'currency' | 'locale'>

/** What the company of `tx` said when it was made. */
export async function companyOf(tx: Tx, companyId?: string): Promise<CompanySettings> {
  const { companyId: id, country, currency, locale } = companySettings
  const [company] = await tx
    .select({ companyId: id, country, currency, locale })
    .from(companySettings)
    .where(companyId === undefined ? undefined : eq(id, companyId))
  if (!company) throw new Error('The settings of the company were not found')
  return company
}

/**
 * The accounting settings of a company, which are made at their first use with its first categories and rules. Requests
 * at the same moment make them once: the row of the settings is unique, and whoever comes second waits for the first.
 */
export async function settingsOf(tx: Tx, company: CompanySettings): Promise<StoredSettings> {
  const { companyId } = company
  const read = () => tx.select().from(accountingSettings).where(eq(accountingSettings.companyId, companyId))
  const [stored] = await read()
  if (stored) return stored
  const [made] = await tx.insert(accountingSettings).values({ companyId }).onConflictDoNothing().returning()
  if (made) {
    await addStarters(tx, company)
    return made
  }
  const [other] = await read()
  if (!other) throw new Error('The accounting settings were not made')
  return other
}

async function addStarters(tx: Tx, { companyId, country, locale }: CompanySettings): Promise<void> {
  const names = NAMES[locale]
  const withoutRecovery = WITHOUT_RECOVERY[country] ?? []
  const categories = CATEGORIES.map(({ key, kind }, index) => ({
    companyId,
    name: names[key],
    kind,
    position: index + 1,
    vatRecoveryPercent: withoutRecovery.includes(key) ? 0 : 100,
  }))
  await tx.insert(category).values(categories).onConflictDoNothing()
  const rules = RULES.map((rule) => ({ companyId, level: 'warn' as const, ...rule }))
  await tx.insert(expenseRule).values(rules).onConflictDoNothing()
}
