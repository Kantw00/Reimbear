import type { ExpenseRule, VatRates } from '@reimbear/core'
import { RatesUnknown, retentionYears, vatRatesOn } from '@reimbear/countries'
import type { ExpenseKind } from '@reimbear/reading'
import { and, asc, eq, gte, inArray, isNull, lte, or } from 'drizzle-orm'
import type { Tx } from '../db/client.ts'
import { accountingSettings, category, expenseRule, vatRate } from '../db/expense-schema.ts'
import type { Deps } from '../deps.ts'
import type { AccountingSettings } from '../reports/shapes.ts'
import { type CompanySettings, companyOf, type StoredSettings, settingsOf } from './starter.ts'

/** The accounting settings of the company of `tx`, with what goes for every company of its country. */
export async function accountingOf(tx: Tx, _deps: Deps, companyId: string): Promise<AccountingSettings> {
  const company = await companyOf(tx, companyId)
  return inForce(await settingsOf(tx, company), company)
}

/**
 * The same, which nobody can change until `tx` ends. Whoever sends or reviews gives receipts their last day by the period
 * read here, and a new period gives every receipt that was sent its own: without the lock, each could miss the other.
 * Take it before anything is recorded in the activity log, which a change of the settings takes after this row.
 */
export async function heldAccountingOf(tx: Tx, companyId: string): Promise<AccountingSettings> {
  // They are made at their first use.
  await settingsOf(tx, await companyOf(tx, companyId))
  const [stored] = await tx
    .select()
    .from(accountingSettings)
    .where(eq(accountingSettings.companyId, companyId))
    .for('share')
  if (!stored) throw new Error('The accounting settings were not found')
  // Read again: how taxes are written down changes under the same lock, and this one may have waited for it.
  return inForce(stored, await companyOf(tx, companyId))
}

/** The settings with the period that is kept, chosen by the company or else that of its country. */
export function inForce(stored: StoredSettings, company: CompanySettings): AccountingSettings {
  return { ...stored, ...company, retentionYears: stored.retentionYears ?? retentionYears(company.country) }
}

/** The spending rules of the company of `tx`, from the oldest, each with its id. */
export async function companyRules(tx: Tx): Promise<{ id: string; rule: ExpenseRule }[]> {
  const company = await companyOf(tx)
  await settingsOf(tx, company)
  const rows = await tx
    .select()
    .from(expenseRule)
    .where(eq(expenseRule.companyId, company.companyId))
    .orderBy(asc(expenseRule.createdAt), asc(expenseRule.id))
  return rows.map((row) => ({ id: row.id, rule: ruleOf(row, company.currency) }))
}

function ruleOf(row: typeof expenseRule.$inferSelect, currency: string): ExpenseRule {
  const { kind, level, categoryId, amount, days } = row
  if (kind === 'duplicate') return { kind, level }
  if (kind === 'max-delay' && days !== null) return { kind, days, level }
  if (kind === 'receipt-required' && amount !== null) return { kind, above: amount, currency, level }
  if (kind === 'limit' && amount !== null && categoryId !== null) {
    return { kind, category: categoryId, max: amount, currency, level }
  }
  throw new Error('A rule lacks what its kind needs')
}

/** The VAT rates that a receipt of a day can show: those of the country, null when they are not known, and its own. */
export async function vatRatesFor(
  tx: Tx,
  settings: AccountingSettings,
  day: string,
): Promise<{ country: VatRates | null; own: { rate: number; label: string }[] }> {
  const own = await tx
    .select({ rate: vatRate.rate, label: vatRate.label })
    .from(vatRate)
    .where(
      and(
        eq(vatRate.companyId, settings.companyId),
        lte(vatRate.fromDay, day),
        or(isNull(vatRate.untilDay), gte(vatRate.untilDay, day)),
      ),
    )
    .orderBy(asc(vatRate.rate))
  return { country: countryRates(settings, day), own }
}

function countryRates({ country }: AccountingSettings, day: string): VatRates | null {
  try {
    return vatRatesOn(country, day)
  } catch (error) {
    if (error instanceof RatesUnknown) return null
    throw error
  }
}

/** The kind whose category is taken when a company has none for the kind itself. */
const NEAREST_KIND: Partial<Record<ExpenseKind, ExpenseKind>> = {
  flight: 'train',
  'public-transport': 'taxi',
  'car-rental': 'taxi',
  toll: 'parking',
  phone: 'software',
  entertainment: 'meal',
}

/**
 * The category that a company uses for a kind of expense, or else for the nearest kind. Null when it has neither: the
 * person then chooses. Of several, it is the first in the order of the company.
 */
export async function categoryOfKind(
  tx: Tx,
  companyId: string,
  kind: ExpenseKind,
): Promise<{ id: string; kind: string | null } | null> {
  await settingsOf(tx, await companyOf(tx, companyId))
  const nearest = NEAREST_KIND[kind]
  const rows = await tx
    .select({ id: category.id, kind: category.kind })
    .from(category)
    .where(
      and(
        eq(category.companyId, companyId),
        inArray(category.kind, nearest === undefined ? [kind] : [kind, nearest]),
        isNull(category.archivedAt),
      ),
    )
    .orderBy(asc(category.position), asc(category.createdAt), asc(category.id))
  return rows.find((row) => row.kind === kind) ?? rows[0] ?? null
}
