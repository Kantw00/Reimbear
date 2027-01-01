import { type AnyCountry, isCountry } from '@reimbear/core'
import { and, asc, eq, gte, inArray, lte, sql } from 'drizzle-orm'
import { expense, expenseTax, report } from '../db/expense-schema.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { accountingOf } from '../settings/service.ts'

/**
 * The taxes that were kept as printed, as a claim for their refund lists them: those paid in other countries, and those at
 * home when the company keeps them so. They are added up by country, currency, label and rate, over the days of the
 * expenses. Only what was reviewed counts: until then, a report can still go back.
 */
export async function foreignTaxes(deps: Deps, companyId: string, { from, to }: { from?: string; to?: string }) {
  return withCompany(deps.db, companyId, async (tx) => {
    const { country: home } = await accountingOf(tx, deps, companyId)
    const { country, currency, currencyDigits } = expense
    const { label, rate } = expenseTax
    const rows = await tx
      .select({
        country,
        currency,
        currencyDigits,
        label,
        rate,
        amount: sql`sum(${expenseTax.amount})`.mapWith(Number),
        expenses: sql`count(distinct ${expense.id})`.mapWith(Number),
      })
      .from(expenseTax)
      .innerJoin(expense, and(eq(expense.companyId, expenseTax.companyId), eq(expense.id, expenseTax.expenseId)))
      .innerJoin(report, and(eq(report.companyId, expense.companyId), eq(report.id, expense.reportId)))
      .where(
        and(
          eq(expenseTax.companyId, companyId),
          inArray(report.state, ['reviewed', 'exported', 'reimbursed']),
          from === undefined ? undefined : gte(expense.spentOn, from),
          to === undefined ? undefined : lte(expense.spentOn, to),
        ),
      )
      .groupBy(country, currency, currencyDigits, label, rate)
      .orderBy(asc(country), asc(currency), asc(currencyDigits), asc(label), asc(rate))
    return { taxes: rows.map((row) => ({ ...row, inUnion: isRefundedInUnion(home, row.country) })) }
  })
}

/**
 * Whether a company claims the VAT of a country through the tax office of its own: both are then member states. Directive
 * 2008/9/EC, articles 2 and 3: https://eur-lex.europa.eu/eli/dir/2008/9/oj
 */
function isRefundedInUnion(home: AnyCountry, country: string | null): boolean {
  return isMemberState(home) && isMemberState(country) && country !== home
}

/** Of the countries that we have rules for, only Switzerland is not one. No other country is. */
function isMemberState(country: string | null): boolean {
  return isCountry(country) && country !== 'CH'
}
