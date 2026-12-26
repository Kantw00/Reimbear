import { createHash, randomUUID } from 'node:crypto'
import { bookLines, minorDigits, type ReportState } from '@reimbear/core'
import { and, eq, sql } from 'drizzle-orm'
import { canonicalJson } from '../../src/audit/canonical-json.ts'
import { membership } from '../../src/db/auth-schema.ts'
import type { Db, Tx } from '../../src/db/client.ts'
import { nextNumber } from '../../src/db/counters.ts'
import {
  approval,
  category,
  expense,
  expenseLine,
  expenseTax,
  type MeasuredTrip,
  mileageTrip,
  mileageWay,
  personSettings,
  report,
  reportStep,
  reportSubmission,
  vehicle,
} from '../../src/db/expense-schema.ts'
import { merchantSha256 } from '../../src/expenses/duplicates.ts'
import { insertMember, insertPerson } from './identity-rows.ts'

// Rows of the expense workflow for tests, written without the product. Each function takes a handle made from
// `superuserUrl`. The triggers apply to it as to every role, so a report goes through its states one by one.

/** Adds a category that has every account, and returns its id. Its name is new each time. */
export async function seedCategory(
  superDb: Db,
  companyId: string,
  input: Partial<typeof category.$inferInsert> = {},
): Promise<string> {
  const id = input.id ?? randomUUID()
  await superDb.insert(category).values({
    id,
    companyId,
    name: `Meals ${id}`,
    account: '5820',
    accountName: 'Travel and meals',
    vatAccount: '1171',
    vatAccountName: 'Recoverable VAT',
    position: 1,
    ...input,
  })
  return id
}

type LineInput = Partial<Omit<typeof expenseLine.$inferInsert, 'id' | 'companyId' | 'expenseId'>>
export type ExpenseInput = Partial<Omit<typeof expense.$inferInsert, 'companyId' | 'ownerId'>> & {
  /** One line at 8.1% that is the whole amount, unless said. */
  lines?: readonly LineInput[]
  taxes?: readonly { label: string; rate: number | null; amount: number }[]
  /** A trip with a new vehicle, of this many metres. */
  tripMetres?: number
}

const WAY = { fromPlace: 'Geneva', toPlace: 'Lausanne' }

/** Adds a complete expense in no report, unless `reportId` names a draft: a lunch of CHF 46.50. Returns its id. */
export async function seedExpense(
  superDb: Db,
  companyId: string,
  ownerId: string,
  input: ExpenseInput = {},
): Promise<string> {
  const { lines, taxes = [], tripMetres, ...columns } = input
  const id = columns.id ?? randomUUID()
  const amount = columns.amount === undefined ? 4650 : columns.amount
  const currency = columns.currency ?? 'CHF'
  await superDb.insert(expense).values({
    kind: 'purchase',
    spentOn: '2026-12-01',
    merchant: 'Café du Port',
    categoryId: columns.categoryId === undefined ? await seedCategory(superDb, companyId) : columns.categoryId,
    country: 'CH',
    companyAmount: amount,
    rate: '1',
    rateSource: 'same',
    merchantSha256: merchantSha256(
      columns.merchant === undefined ? 'Café du Port' : columns.merchant,
      tripMetres === undefined ? null : WAY,
    ),
    ...columns,
    id,
    companyId,
    ownerId,
    amount,
    currency,
    currencyDigits: columns.currencyDigits === undefined ? minorDigits(currency) : columns.currencyDigits,
  })
  // At 8.1%, the VAT is 81 parts of the 1081 that the amount is made of.
  const whole = { vatRate: 810, gross: amount ?? 0, vat: Math.round(((amount ?? 0) * 81) / 1081) }
  for (const [index, line] of (lines ?? [whole]).entries()) {
    await superDb.insert(expenseLine).values({ ...whole, position: index + 1, ...line, companyId, expenseId: id })
  }
  for (const [index, tax] of taxes.entries()) {
    await superDb.insert(expenseTax).values({ ...tax, position: index + 1, companyId, expenseId: id })
  }
  if (tripMetres !== undefined) {
    const vehicleId = await seedVehicle(superDb, companyId, ownerId)
    await superDb.insert(mileageTrip).values({
      expenseId: id,
      companyId,
      ownerId,
      vehicleId,
      ...WAY,
      metres: tripMetres,
      year: 2026,
      ruleSource: 'country',
      ruleFrom: '2026-01-01',
    })
  }
  return id
}

/** Adds a car, and returns its id. */
export async function seedVehicle(superDb: Db, companyId: string, ownerId: string): Promise<string> {
  const id = randomUUID()
  await superDb
    .insert(vehicle)
    .values({ id, companyId, ownerId, name: 'My car', registration: 'GE 123456', kind: 'car' })
  return id
}

/** What a trip keeps of the way of `seedWay`. */
export const MEASURED: MeasuredTrip = {
  bothWays: false,
  metres: 63_400,
  provider: 'Geoapify',
  measuredAt: '2026-12-26T10:00:00.000Z',
}

/** Adds a way from Geneva to Lausanne by car, which a provider measured, and returns its id. */
export async function seedWay(
  superDb: Db,
  companyId: string,
  ownerId: string,
  input: Partial<typeof mileageWay.$inferInsert> = {},
): Promise<string> {
  const id = randomUUID()
  await superDb.insert(mileageWay).values({
    ...{ id, companyId, ownerId, vehicleKind: 'car' },
    ...{ fromPlace: 'Geneva', fromLat: 46.20222, fromLon: 6.14569 },
    ...{ toPlace: 'Lausanne', toLat: 46.5196, toLon: 6.63227 },
    ...{ metres: MEASURED.metres, minutes: 48, hasFerry: false, hasToll: false, provider: MEASURED.provider },
    ...input,
  })
  return id
}

/** Lets the distance of a trip that nobody sent yet come from a way, whose places it takes. */
export async function putOnWay(superDb: Db, expenseId: string, wayId: string): Promise<void> {
  const [way] = await superDb.select().from(mileageWay).where(eq(mileageWay.id, wayId))
  if (!way) throw new Error('The way was not found')
  const { fromPlace, toPlace, metres } = way
  await superDb
    .update(mileageTrip)
    .set({ wayId, measured: { ...MEASURED, metres }, fromPlace, toPlace })
    .where(eq(mileageTrip.expenseId, expenseId))
}

/** Gives a person a manager, new unless `managerId` names a member, and returns the manager's id. */
export async function seedManager(
  superDb: Db,
  companyId: string,
  personId: string,
  managerId?: string,
): Promise<string> {
  const chosen = managerId ?? (await addApprover(superDb, companyId))
  await superDb
    .insert(personSettings)
    .values({ companyId, userId: personId, managerId: chosen })
    .onConflictDoUpdate({
      target: [personSettings.companyId, personSettings.userId],
      set: { managerId: chosen },
    })
  return chosen
}

async function addApprover(superDb: Db, companyId: string): Promise<string> {
  const { id } = await insertPerson(superDb, 'Mia')
  await insertMember(superDb, companyId, id, ['manager'])
  return id
}

/** Two people of the company who can approve and are not the owner, added only if they are missing. */
async function approversFor(superDb: Db, companyId: string, ownerId: string): Promise<[string, string]> {
  const canApprove = sql`'manager' = any (${membership.roles}) and ${membership.removedAt} is null`
  const people = await superDb
    .select({ id: membership.userId })
    .from(membership)
    .where(and(eq(membership.companyId, companyId), sql`${membership.userId} <> ${ownerId}`, canApprove))
    .orderBy(membership.createdAt)
    .limit(2)
  const [first, second] = people
  return [first?.id ?? (await addApprover(superDb, companyId)), second?.id ?? (await addApprover(superDb, companyId))]
}

const PATH: readonly ReportState[] = ['draft', 'submitted', 'approved', 'reviewed', 'exported', 'reimbursed']

export type SeededReport = { id: string; number: number; expenseIds: string[]; approverIds: [string, string] }

/**
 * Adds a report with these expenses and takes it through every state in order, up to `state`, with what each state
 * needs: the submission, one approval or two, and the booked lines. Someone else than the owner did each step.
 * `single` makes it the report of one expense that is sent on its own, with this title.
 */
export async function seedReport(
  superDb: Db,
  companyId: string,
  ownerId: string,
  input: { state: ReportState; expenses: readonly ExpenseInput[]; needsSecond?: boolean; single?: { title: string } },
): Promise<SeededReport> {
  const { state, expenses, needsSecond = false, single } = input
  const id = randomUUID()
  const approverIds = await approversFor(superDb, companyId, ownerId)
  const number = await superDb.transaction(async (tx) => {
    const next = await nextNumber(tx, companyId, 'report')
    const title = single?.title ?? `Report ${next}`
    await tx
      .insert(report)
      .values({ id, companyId, ownerId, number: next, title, currency: 'CHF', single: single !== undefined })
    return next
  })
  const step = (action: (typeof reportStep.$inferInsert)['action'], from: ReportState | null, to: ReportState) =>
    superDb.insert(reportStep).values({
      companyId,
      reportId: id,
      round: 1,
      action,
      fromState: from,
      toState: to,
      actorId: from === null || from === 'draft' ? ownerId : approverIds[0],
    })
  await step('create', null, 'draft')
  const expenseIds: string[] = []
  for (const each of expenses) {
    expenseIds.push(await seedExpense(superDb, companyId, ownerId, { ...each, reportId: id }))
  }

  const reaches = (wanted: ReportState) => PATH.indexOf(state) >= PATH.indexOf(wanted)
  const moveTo = (changes: Partial<typeof report.$inferInsert>) =>
    superDb.update(report).set(changes).where(eq(report.id, id))
  if (reaches('submitted')) {
    const [sum] = await superDb
      .select({ total: sql<number>`coalesce(sum(${expense.companyAmount}), 0)`.mapWith(Number) })
      .from(expense)
      .where(eq(expense.reportId, id))
    const total = sum?.total ?? 0
    await superDb.update(expense).set({ lockedAt: new Date() }).where(eq(expense.reportId, id))
    await superDb.transaction((tx) => seedSubmission(tx, { companyId, reportId: id, round: 1, total }))
    await moveTo({ state: 'submitted', total, needsSecond, submittedAt: new Date() })
    await step('submit', 'draft', 'submitted')
  }
  if (reaches('approved')) {
    await seedApproval(superDb, { companyId, reportId: id, level: 1, actorId: approverIds[0] })
    if (needsSecond) {
      await moveTo({ level: 2 })
      await step('approve', 'submitted', 'submitted')
      await seedApproval(superDb, { companyId, reportId: id, level: 2, actorId: approverIds[1] })
    }
    await moveTo({ state: 'approved', approvedAt: new Date() })
    await step('approve', 'submitted', 'approved')
  }
  if (reaches('reviewed')) {
    await seedBooking(superDb, id)
    await moveTo({ state: 'reviewed', reviewedAt: new Date() })
    await step('review', 'approved', 'reviewed')
  }
  if (reaches('exported')) {
    await moveTo({ state: 'exported', exportedAt: new Date() })
    await step('export', 'reviewed', 'exported')
  }
  if (reaches('reimbursed')) {
    await moveTo({ state: 'reimbursed', reimbursedAt: new Date() })
    await step('reimburse', 'exported', 'reimbursed')
  }
  return { id, number, expenseIds, approverIds }
}

/** Keeps what a report sent in a round. The content is short, and its SHA-256 is right. */
export async function seedSubmission(
  db: Db | Tx,
  input: { companyId: string; reportId: string; round: number; total: number },
): Promise<void> {
  const content = { expenses: [] }
  const sha256 = createHash('sha256').update(canonicalJson(content), 'utf8').digest()
  await db.insert(reportSubmission).values({ ...input, content, sha256 })
}

/** Adds an approval of the first round, unless said. */
export async function seedApproval(
  db: Db | Tx,
  input: { companyId: string; reportId: string; level: 1 | 2; actorId: string } & Partial<typeof approval.$inferInsert>,
): Promise<void> {
  await db.insert(approval).values({ round: 1, decision: 'approved', ...input })
}

/** Books the lines of a report in the company's currency, with VAT that is recovered in full. */
async function seedBooking(superDb: Db, reportId: string): Promise<void> {
  for (const { id, amount, companyAmount } of await superDb
    .select()
    .from(expense)
    .where(eq(expense.reportId, reportId))) {
    const lines = await superDb.select().from(expenseLine).where(eq(expenseLine.expenseId, id))
    const booked = bookLines({
      amount: amount ?? 0,
      companyAmount: companyAmount ?? 0,
      lines: lines.map(({ gross, vat }) => ({ gross, vat, recoveryPercent: 100 })),
    })
    for (const [index, line] of lines.entries()) {
      await superDb
        .update(expenseLine)
        .set({
          bookedGross: booked[index]?.gross ?? null,
          bookedVat: booked[index]?.vat ?? null,
          bookedRecoverable: booked[index]?.recoverable ?? null,
          bookedPercent: 100,
          bookedAccount: '5820',
          bookedAccountName: 'Travel and meals',
          bookedVatAccount: '1171',
          bookedVatAccountName: 'Recoverable VAT',
        })
        .where(eq(expenseLine.id, line.id))
    }
  }
}
