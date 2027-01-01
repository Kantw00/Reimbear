import {
  type CheckedExpense,
  checkExpense,
  type ExpenseRule,
  isCountry,
  keepsTaxesAsPrinted,
  todayIn,
  vatFits,
} from '@reimbear/core'
import { isKnownRate } from '@reimbear/countries'
import type { ReadFacts } from '@reimbear/reading'
import { and, eq, inArray } from 'drizzle-orm'
import type { Tx } from '../db/client.ts'
import { category, type ExpenseRow, expense } from '../db/expense-schema.ts'
import type { Deps } from '../deps.ts'
import { mapsSettingsOf, mapsStateOf } from '../maps/settings.ts'
import { distanceFindings } from '../mileage/measured.ts'
import type { PolicyAnswers } from '../policy/answers.ts'
import { judgeByPolicy, type Occasion } from '../policy/judge.ts'
import { readingFindings } from '../reading/flags.ts'
import { readingSettingsOf, stateOf } from '../reading/service.ts'
import type { AccountingSettings, ExpenseFlag, Finding, FullExpense } from '../reports/shapes.ts'
import { accountingOf, companyRules, vatRatesFor } from '../settings/service.ts'
import { checkedOf, hashesOf, possibleDuplicates } from './duplicates.ts'
import { judgeOwnRate } from './money.ts'

/**
 * In France, above EUR 150 without VAT, only the seller may write who the customer is. Up to there, a restaurant can
 * leave the customer to fill it in. Tax authorities, BOI-TVA-DECLA-30-20-20-20, paragraph 140, read on 2026-12-26:
 * https://bofip.impots.gouv.fr/bofip/142-PGP.html/identifiant=BOI-TVA-DECLA-30-20-20-20-20190925
 */
const FRENCH_INVOICE_WITHOUT_NAME = 150_00

/**
 * The names of the fields that an expense still needs before it can be submitted. `companyAmount` is missing without a
 * rate, and when the amount converts to zero: the person then types what they were charged. Whether attendees are needed
 * is in the category: see `categoriesWithAttendees`. An expense that was written down as printed before the company had
 * rates still needs its lines: `settings` say so.
 */
export function missingOf(
  { row, lines, taxes, trip }: FullExpense,
  needsAttendees = false,
  settings?: Pick<AccountingSettings, 'country' | 'taxMode'>,
): string[] {
  if (row.kind === 'reversal') return []
  const { spentOn, merchant, categoryId, country, currency, amount, companyAmount, attendees } = row
  const isPrinted = settings !== undefined && taxes.length > 0 && !keepsTaxesAsPrinted(country, settings)
  const isConvertible = spentOn !== null && currency !== null && amount !== null
  const needs: Record<string, boolean> = {
    spentOn: spentOn === null,
    merchant: merchant === null && !trip,
    categoryId: categoryId === null,
    // It decides between VAT and foreign taxes.
    country: country === null,
    currency: currency === null,
    amount: amount === null,
    companyAmount: companyAmount === null && isConvertible,
    lines: (lines.length === 0 || isPrinted) && amount !== null && country !== null,
    attendees: needsAttendees && attendees.length === 0,
  }
  return Object.keys(needs).filter((field) => needs[field])
}

/** Which of these categories ask who took part. */
export async function categoriesWithAttendees(tx: Tx, companyId: string): Promise<Set<string>> {
  const rows = await tx
    .select({ id: category.id })
    .from(category)
    .where(and(eq(category.companyId, companyId), eq(category.needsAttendees, true)))
  return new Set(rows.map(({ id }) => id))
}

/**
 * What is found in an expense, and what the policy says of it beside that. `policy` is null where none applies, and
 * `usedFacts` are the facts by which a rule that warns or blocks goes.
 */
export type Judged = { findings: Finding[]; policy: PolicyAnswers | null; usedFacts: readonly (keyof ReadFacts)[] }

/**
 * What the rules of the company, its policy and the flags say of these expenses of one person, by the id of the
 * expense. Those of a trip that concern its place in the year come from `fixMileage`, at its submission. The expenses
 * are those that `tx` reads, unchanged.
 *
 * With `sending`, it locks what the person spends where a sum is limited: no other submission of theirs goes on then
 * before `tx` ends.
 *
 * At most ten duplicates of an expense are given, those that were sent in another report first. Each names the other
 * expense, whoever has it. Use `hideOthers` before the answer reaches someone who may not know of it, the owner included.
 */
export async function judge(
  tx: Tx,
  deps: Deps,
  companyId: string,
  expenses: readonly FullExpense[],
  occasion: Occasion,
): Promise<Map<string, Judged>> {
  const judged = expenses.filter(({ row }) => row.kind !== 'reversal')
  if (judged.length === 0) return new Map()
  const settings = await accountingOf(tx, deps, companyId)
  const byPolicy = await judgeByPolicy(tx, settings, judged, occasion)
  // A policy has the same limits, and knows the amount that a team has in place of one.
  const rules = (await companyRules(tx)).flatMap(({ rule }) => (byPolicy && rule.kind === 'limit' ? [] : rule))
  const hashes = await hashesOf(tx, companyId, judged)
  const duplicates = await possibleDuplicates(tx, companyId, judged)
  const submittedOn = todayIn(settings.timeZone, new Date())
  // Also while a key that the company gave does not work: whoever approves expects to be told what nobody read.
  const areReceiptsRead = stateOf(deps, await readingSettingsOf(tx, companyId)) !== 'off'
  const areTripsMeasured = mapsStateOf(deps, await mapsSettingsOf(tx, companyId)) === 'working'

  const all = new Map<string, Judged>()
  for (const full of judged) {
    const hash = full.row.receiptId === null ? null : (hashes.get(full.row.receiptId) ?? null)
    const others = duplicates.get(full.row.id) ?? []
    const said = byPolicy?.get(full.row.id)
    const broken = blockingFirst([
      ...brokenRules(full, hash, rules, { companyCurrency: settings.currency, submittedOn, others }),
      ...(said?.findings ?? []),
    ])
    const usedFacts = said?.usedFacts ?? []
    const add = (flags: Finding[]) =>
      all.set(full.row.id, { findings: [...broken, ...flags], policy: said?.answers ?? null, usedFacts })
    if (full.trip) {
      add(distanceFindings(full.trip, areTripsMeasured))
      continue
    }
    const flags = await flagsOf(tx, settings, full)
    const byRate = settings.taxMode === 'printed' ? null : settings.country
    add([...flags, ...readingFindings(full, byRate, areReceiptsRead, usedFacts)])
  }
  return all
}

const blockingFirst = (findings: readonly Finding[]): Finding[] => [
  ...findings.filter(({ level }) => level === 'block'),
  ...findings.filter(({ level }) => level === 'warn'),
]

/** The same findings for one person: another expense keeps its id only when it is theirs. */
export async function hideOthers(
  tx: Tx,
  { companyId, userId }: { companyId: string; userId: string },
  findings: ReadonlyMap<string, readonly Finding[]>,
): Promise<Map<string, Finding[]>> {
  const named = [...findings.values()].flat().flatMap(({ otherExpenseId: id }) => (id === null ? [] : [id]))
  const rows =
    named.length === 0
      ? []
      : await tx
          .select({ id: expense.id })
          .from(expense)
          .where(and(eq(expense.companyId, companyId), inArray(expense.id, named), eq(expense.ownerId, userId)))
  const own = new Set(rows.map(({ id }) => id))
  const hide = (finding: Finding): Finding =>
    finding.otherExpenseId === null || own.has(finding.otherExpenseId) ? finding : { ...finding, otherExpenseId: null }
  return new Map([...findings].map(([id, list]) => [id, list.map(hide)]))
}

type RuleContext = { companyCurrency: string; submittedOn: string; others: readonly CheckedExpense[] }

/** Each rule is checked by itself, so that a finding holds the rule that it comes from. */
function brokenRules(
  full: FullExpense,
  receiptHash: string | null,
  rules: readonly ExpenseRule[],
  context: RuleContext,
): Finding[] {
  const checked = checkedOf(full, receiptHash)
  return rules
    .filter((rule) => canBeChecked(rule, full))
    .flatMap((rule) =>
      checkExpense(checked, [rule], context).map(
        ({ kind, level, otherId }): Finding => ({
          kind,
          level,
          rule,
          otherExpenseId: otherId ?? null,
          explanation: null,
        }),
      ),
    )
}

function canBeChecked({ kind }: ExpenseRule, { row, trip }: FullExpense): boolean {
  if (kind === 'max-delay') return row.spentOn !== null
  // A trip in one's own vehicle gives no receipt.
  return kind !== 'receipt-required' || !trip
}

const flagged = (kind: ExpenseFlag): Finding => ({
  kind,
  level: 'warn',
  rule: null,
  otherExpenseId: null,
  explanation: null,
})

async function flagsOf(tx: Tx, settings: AccountingSettings, full: FullExpense): Promise<Finding[]> {
  const ownRate = await judgeOwnRate(tx, { row: full.row, companyCurrency: settings.currency })
  const ofRate = ownRate && {
    ...flagged(ownRate.kind),
    ...('official' in ownRate && { detail: { fields: [], official: ownRate.official } }),
  }
  return [...(ofRate ? [ofRate] : []), ...(await vatFlags(tx, settings, full)).map(flagged)]
}

/**
 * Whether the VAT of each line agrees with its rate. A tip carries none, and has no line of its own: it may be in one of
 * the lines, whose VAT is then that of the rest.
 */
function isVatRight(lines: FullExpense['lines'], tip: number): boolean {
  const [wrong, ...others] = lines.filter(({ gross, vat, vatRate }) => !vatFits(gross, vat, vatRate))
  if (!wrong) return true
  return tip > 0 && others.length === 0 && vatFits(wrong.gross - tip, wrong.vat, wrong.vatRate)
}

/**
 * VAT is looked at where it is written down by rate: in the company's own country, unless the company keeps its taxes as
 * printed. Where we have no rules, the rates are those that the company entered, and they are unknown only for a day
 * that has none.
 */
async function vatFlags(
  tx: Tx,
  settings: AccountingSettings,
  { row, lines, taxes }: FullExpense,
): Promise<ExpenseFlag[]> {
  if (row.country === null || keepsTaxesAsPrinted(row.country, settings)) return []
  if (lines.length === 0 || taxes.length > 0) return []
  const flags: ExpenseFlag[] = []
  if (!isVatRight(lines, row.tip ?? 0)) flags.push('vat-differs')
  const day = row.spentOn
  if (day !== null) {
    const { country, own } = await vatRatesFor(tx, settings, day)
    const isKnown = isCountry(settings.country) ? country !== null : own.length > 0
    if (!isKnown) flags.push('rates-unknown')
    else {
      const isUsual = (rate: number) =>
        own.some((other) => other.rate === rate) ||
        // Zero always can be printed: every country exempts some purchases.
        (country === null ? rate === 0 : isKnownRate(settings.country, day, rate))
      if (!lines.every(({ vatRate }) => isUsual(vatRate))) flags.push('unusual-rate')
    }
  }
  const isInEuros = settings.currency === 'EUR'
  if (settings.country === 'FR' && isInEuros && needsCompanyName(row, lines)) flags.push('invoice-needs-company-name')
  return flags
}

function needsCompanyName({ amount, companyAmount }: ExpenseRow, lines: FullExpense['lines']): boolean {
  if (amount === null || companyAmount === null) return false
  const net = amount - lines.reduce((sum, { vat }) => sum + vat, 0)
  // The net amount in the currency of the company, without rounding.
  return BigInt(net) * BigInt(companyAmount) > BigInt(FRENCH_INVOICE_WITHOUT_NAME) * BigInt(amount)
}
