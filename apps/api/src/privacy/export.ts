import type { Readable } from 'node:stream'
import { and, asc, eq, getTableColumns, inArray, sql } from 'drizzle-orm'
import type { Member } from '../auth/guard.ts'
import type { SessionInfo } from '../auth/sessions.ts'
import { stillAllowed } from '../auth/still-allowed.ts'
import { companyKey } from '../crypto/secrets.ts'
import { bankAccount, payment, paymentBatch, reading, readingUse } from '../db/accounting-schema.ts'
import { authCompany, authUser, membership, session, ssoIdentity, ssoProvider, totp } from '../db/auth-schema.ts'
import type { Tx } from '../db/client.ts'
import {
  approval,
  category,
  type ExpenseLineRow,
  expense,
  expenseChange,
  mileageWay,
  notice,
  noticePreference,
  personSettings,
  project,
  receipt,
  report,
  reportComment,
  reportStep,
  reportSubmission,
  ruleFinding,
  team,
  vehicle,
} from '../db/expense-schema.ts'
import { auditEvent } from '../db/schema.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { partsOf } from '../expenses/view.ts'
import { receiptArchive } from '../exports/archive.ts'
import { measuredOf } from '../mileage/measured.ts'
import { detailsOf } from '../people/bank-accounts.ts'
import { EXTENSIONS, fileNameOf } from '../receipts/file-name.ts'
import type { SentContent } from '../reports/load.ts'
import type { FullExpense } from '../reports/shapes.ts'
import { requireLeft } from './erase.ts'

const ABOUT =
  'What Reimbear knows of you in this company. Amounts are whole numbers in the smallest unit of their currency, ' +
  'distances are in metres, and those of trips in miles in hundredths of a mile too, and VAT rates are in hundredths ' +
  'of a percent. Other people are not named.'

/** Whose data it is, and in which company. */
type Person = Pick<Member, 'companyId' | 'userId'>

/** Everything that the server knows of the person who asks. */
export async function exportOwnData(
  deps: Deps,
  { companyId, userId }: Member,
  { ssoCompanyId }: SessionInfo,
): Promise<Readable> {
  const person = { companyId, userId }
  return archiveOf(deps, person, await identityOf(deps, person, ssoCompanyId), (tx) =>
    deps.audit.recordEvent(tx, { companyId, actorId: userId, action: 'privacy.exported', targetId: userId }),
  )
}

/**
 * The same of someone who has left, for the administrator to whom they wrote. The account goes on without the company,
 * so this says of it only what the company knew, and lists only the sessions that came from the company.
 */
export async function exportDataOfLeaver(deps: Deps, member: Member, personId: string): Promise<Readable> {
  const { companyId, userId: actorId } = member
  const person = { companyId, userId: personId }
  const { account, ...identity } = await identityOf(deps, person, companyId)
  const { id, name, email, language } = account ?? {}
  return archiveOf(deps, person, { account: { id, name, email, language }, ...identity }, async (tx) => {
    await requireLeft(tx, companyId, personId)
    await deps.audit.recordEvent(tx, { companyId, actorId, action: 'privacy.handed-over', targetId: personId })
    await stillAllowed(tx, member, 'settings.manage')
  })
}

/**
 * A ZIP with `data.json`, and the receipts of the person as they were sent. It holds nothing of anybody else. Where
 * someone else did something with what is theirs, it says what and when, and not who. `record` comes last, and can still
 * refuse.
 */
async function archiveOf(
  deps: Deps,
  person: Person,
  identity: object,
  record: (tx: Tx) => Promise<unknown>,
): Promise<Readable> {
  const { companyId, userId } = person
  const { key, business, receipts } = await withCompany(deps.db, companyId, async (tx) => {
    const key = await companyKey(tx, deps.config.secretKey, companyId)
    const receipts = await tx
      .select()
      .from(receipt)
      .where(and(eq(receipt.companyId, companyId), eq(receipt.ownerId, userId)))
      .orderBy(asc(receipt.receivedAt), asc(receipt.id))
    const business = {
      settings: await settingsOf(tx, person),
      bankAccounts: await accountsOf(tx, person, key),
      ...(await expensesOf(tx, person)),
      receipts: await receiptsOf(tx, person, receipts),
      ...(await othersOf(tx, person)),
    }
    await record(tx)
    return { key, business, receipts }
  })
  const data = JSON.stringify({ about: ABOUT, madeAt: new Date(), ...identity, ...business }, null, 2)
  return receiptArchive(
    deps.files,
    key,
    receipts.map((row) => ({ ...row, name: fileOf(row) })),
    [{ name: 'data.json', content: Buffer.from(data, 'utf8') }],
  )
}

const fileOf = ({ id, mediaType }: typeof receipt.$inferSelect) => `receipts/${id}.${EXTENSIONS[mediaType]}`

/**
 * The account, what the person is in the company, and their sessions: with `ssoCompanyId`, only those that came from the
 * provider of that company.
 */
async function identityOf({ authDb }: Deps, { companyId, userId }: Person, ssoCompanyId: string | null) {
  return withCompany(authDb, companyId, async (tx) => {
    const [account] = await tx
      .select({
        id: authUser.id,
        name: authUser.name,
        email: authUser.email,
        language: authUser.locale,
        emailVerifiedAt: authUser.emailVerifiedAt,
        passwordChangedAt: authUser.passwordChangedAt,
        secondFactorSince: totp.confirmedAt,
        createdAt: authUser.createdAt,
      })
      .from(authUser)
      .leftJoin(totp, eq(totp.userId, authUser.id))
      .where(eq(authUser.id, userId))
    const { roles, emergencyAccess, origin, createdAt: joinedAt, removedAt } = membership
    const [ofCompany] = await tx
      .select({ company: authCompany.name, roles, emergencyAccess, origin, joinedAt, removedAt })
      .from(membership)
      .innerJoin(authCompany, eq(authCompany.id, membership.companyId))
      .where(and(eq(membership.companyId, companyId), eq(membership.userId, userId)))
    const singleSignOn = await tx
      .select({
        provider: ssoProvider.name,
        subject: ssoIdentity.subject,
        createdAt: ssoIdentity.createdAt,
        lastSignInAt: ssoIdentity.lastSignInAt,
      })
      .from(ssoIdentity)
      .innerJoin(ssoProvider, eq(ssoProvider.id, ssoIdentity.providerId))
      .where(and(eq(ssoIdentity.userId, userId), eq(ssoProvider.companyId, companyId)))
    const { id, method, createdAt, lastSeenAt, revokedAt: endedAt } = session
    const sessions = await tx
      .select({ id, method, createdAt, lastSeenAt, endedAt })
      .from(session)
      .where(
        and(eq(session.userId, userId), ssoCompanyId === null ? undefined : eq(session.ssoCompanyId, ssoCompanyId)),
      )
      .orderBy(asc(createdAt))
    return { account, membership: ofCompany, singleSignOn, sessions }
  })
}

async function settingsOf(tx: Tx, { companyId, userId }: Person) {
  const [found] = await tx
    .select({
      team: team.name,
      hasManager: sql<boolean>`${personSettings.managerId} is not null`,
      absentFrom: personSettings.substituteFrom,
      absentUntil: personSettings.substituteUntil,
      readingSeenAt: personSettings.readingSeenAt,
    })
    .from(personSettings)
    .leftJoin(team, and(eq(team.companyId, personSettings.companyId), eq(team.id, personSettings.teamId)))
    .where(and(eq(personSettings.companyId, companyId), eq(personSettings.userId, userId)))
  const emails = await tx
    .select({ kind: noticePreference.kind, email: noticePreference.email })
    .from(noticePreference)
    .where(and(eq(noticePreference.companyId, companyId), eq(noticePreference.userId, userId)))
  return { ...found, noticesByEmail: emails }
}

/** Each account by the end of its number, which is a secret, and the bank that holds it. An IBAN says its bank itself. */
async function accountsOf(tx: Tx, { companyId, userId }: Person, key: Buffer) {
  const rows = await tx
    .select()
    .from(bankAccount)
    .where(and(eq(bankAccount.companyId, companyId), eq(bankAccount.ownerId, userId)))
    .orderBy(asc(bankAccount.createdAt))
  return rows.map((row) => {
    const { state, ibanEnd, createdAt: enteredAt, decidedAt, heldAt } = row
    const details = row.detailsEncrypted === '' ? null : detailsOf(key, row)
    const { accountNumber: _, ...bank } = details?.national ?? {}
    const holder = { name: details?.name, address: details?.address, ...(details?.national && { bank }) }
    return { state, ibanEnd, ...holder, enteredAt, decidedAt, heldAt }
  })
}

/** The names that the company gave to what an expense was for, by id. */
async function namesOf(tx: Tx, companyId: string): Promise<(id: string | null) => string | null> {
  const names = new Map<string, string>()
  for (const table of [category, project]) {
    const rows = await tx.select({ id: table.id, name: table.name }).from(table).where(eq(table.companyId, companyId))
    for (const { id, name } of rows) names.set(id, name)
  }
  return (id) => (id === null ? null : (names.get(id) ?? null))
}

/** The accounts of a line are the business of the accounting, which does not show them to the person either. */
const lineOf = ({ vatRate, gross, vat }: Pick<ExpenseLineRow, 'vatRate' | 'gross' | 'vat'>) => ({ vatRate, gross, vat })

type SentRow = FullExpense['row'] | SentContent['expenses'][number]['row']

/** An expense as it is now, or as it was sent. */
function expenseOf(
  { row, lines, taxes, trip }: Pick<FullExpense, 'lines' | 'taxes' | 'trip'> & { row: SentRow },
  nameOf: (id: string | null) => string | null,
) {
  const { companyId: _, ownerId: _owner, categoryId, projectId, ...own } = row
  return {
    ...own,
    category: nameOf(categoryId),
    project: nameOf(projectId),
    lines: lines.map(lineOf),
    taxes: taxes.map(({ label, rate, amount }) => ({ label, rate, amount })),
    trip: trip && {
      vehicleId: trip.vehicleId,
      from: trip.fromPlace,
      to: trip.toPlace,
      metres: trip.metres,
      hundredthsOfMile: trip.hundredthsOfMile ?? null,
      metresBefore: trip.metresBefore,
      measured: measuredOf(trip),
    },
  }
}

/** The reports of the person with what happened to them, and every expense, sent or not. */
async function expensesOf(tx: Tx, { companyId, userId }: Person) {
  const nameOf = await namesOf(tx, companyId)
  const rows = await tx
    .select()
    .from(expense)
    .where(and(eq(expense.companyId, companyId), eq(expense.ownerId, userId)))
    .orderBy(asc(expense.createdAt), asc(expense.id))
  const own = new Set(rows.map(({ id }) => id))
  const findings = await tx
    .select(getTableColumns(ruleFinding))
    .from(ruleFinding)
    .innerJoin(expense, and(eq(expense.companyId, ruleFinding.companyId), eq(expense.id, ruleFinding.expenseId)))
    .where(and(eq(expense.companyId, companyId), eq(expense.ownerId, userId)))
    .orderBy(asc(ruleFinding.round), asc(ruleFinding.id))
  const findingsOf = Map.groupBy(findings, ({ expenseId }) => expenseId)
  const changes = await tx
    .select(getTableColumns(expenseChange))
    .from(expenseChange)
    .innerJoin(expense, and(eq(expense.companyId, expenseChange.companyId), eq(expense.id, expenseChange.expenseId)))
    .where(and(eq(expense.companyId, companyId), eq(expense.ownerId, userId)))
    .orderBy(asc(expenseChange.at))
  const changesOf = Map.groupBy(changes, ({ expenseId }) => expenseId)
  // Written by the review, and emptied by the erasure.
  const booked = (value: unknown) => {
    const {
      categoryId = null,
      projectId = null,
      lines = [],
    } = value as Partial<{
      categoryId: string | null
      projectId: string | null
      lines: Parameters<typeof lineOf>[0][]
    }>
    return { category: nameOf(categoryId), project: nameOf(projectId), lines: lines.map(lineOf) }
  }

  const parts = rows.length === 0 ? [] : await partsOf(tx, companyId, rows)
  const expenses = parts.map((full) => ({
    ...expenseOf(full, nameOf),
    findings: (findingsOf.get(full.row.id) ?? []).map(
      ({ reportId, round, kind, level, rule, detail, explanation, otherExpenseId: other }) => ({
        ...{ reportId, round, kind, level, rule, detail, explanation },
        // That the expense of someone else looks like this one is told, and not which.
        otherExpenseId: other !== null && own.has(other) ? other : null,
      }),
    ),
    corrections: (changesOf.get(full.row.id) ?? []).map(({ reportId, round, at, before, after }) => ({
      ...{ reportId, round, at, before: booked(before), after: booked(after) },
    })),
  }))
  return { reports: await reportsOf(tx, { companyId, userId }, nameOf), expenses }
}

async function reportsOf(tx: Tx, { companyId, userId }: Person, nameOf: (id: string | null) => string | null) {
  const isOwn = and(eq(report.companyId, companyId), eq(report.ownerId, userId))
  const reports = await tx.select().from(report).where(isOwn).orderBy(asc(report.number))
  const ofOwn = <T extends typeof approval | typeof reportStep | typeof reportSubmission>(table: T) =>
    and(eq(table.companyId, companyId), inArray(table.reportId, tx.select({ id: report.id }).from(report).where(isOwn)))
  const approvals = await tx.select().from(approval).where(ofOwn(approval)).orderBy(asc(approval.decidedAt))
  const steps = await tx.select().from(reportStep).where(ofOwn(reportStep)).orderBy(asc(reportStep.at))
  const submissions = await tx
    .select()
    .from(reportSubmission)
    .where(ofOwn(reportSubmission))
    .orderBy(asc(reportSubmission.round))
  return reports.map(({ companyId: _, ownerId: _owner, bodySha256: _body, ...row }) => {
    const ofReport = ({ reportId }: { reportId: string }) => reportId === row.id
    return {
      ...row,
      decisions: approvals
        .filter(ofReport)
        .map(({ round, level, decision, reason, decidedAt }) => ({ round, level, decision, reason, decidedAt })),
      steps: steps.filter(ofReport).map(({ round, action, fromState, toState, reason, at, actorId }) => ({
        ...{ round, action, from: fromState, to: toState, reason, at },
        byYou: actorId === userId,
      })),
      submissions: submissions.filter(ofReport).map(({ round, total, at, sha256, content }) => {
        const { title, expenses } = content as SentContent
        return {
          ...{ round, total, at, sha256: sha256.toString('hex'), title },
          expenses: expenses.map((sent) => ({ ...expenseOf(sent, nameOf), receiptSha256: sent.receiptSha256 })),
        }
      }),
    }
  })
}

async function receiptsOf(tx: Tx, { companyId, userId }: Person, rows: (typeof receipt.$inferSelect)[]) {
  const readings = await tx
    .select(getTableColumns(reading))
    .from(reading)
    .innerJoin(receipt, and(eq(receipt.companyId, reading.companyId), eq(receipt.id, reading.receiptId)))
    .where(and(eq(receipt.companyId, companyId), eq(receipt.ownerId, userId)))
    .orderBy(asc(reading.createdAt))
  const readingsOf = Map.groupBy(readings, ({ receiptId }) => receiptId)
  return rows.map((row) => ({
    id: row.id,
    name: fileNameOf(row.originalName, row.mediaType),
    file: fileOf(row),
    mediaType: row.mediaType,
    byteSize: row.byteSize,
    sha256: row.sha256.toString('hex'),
    receivedAt: row.receivedAt,
    firstSubmittedAt: row.lockedAt,
    keptUntil: row.retainUntil,
    readings: (readingsOf.get(row.id) ?? []).map(({ provider, state, reason, fields, createdAt, finishedAt }) => ({
      ...{ provider, state, reason, fields, createdAt, finishedAt },
    })),
  }))
}

/** What does not belong to an expense, and what the person did with the expenses of others: what, and never whose. */
async function othersOf(tx: Tx, { companyId, userId }: Person) {
  const vehicles = await tx
    .select()
    .from(vehicle)
    .where(and(eq(vehicle.companyId, companyId), eq(vehicle.ownerId, userId)))
    .orderBy(asc(vehicle.createdAt))
  const ways = await tx
    .select()
    .from(mileageWay)
    .where(and(eq(mileageWay.companyId, companyId), eq(mileageWay.ownerId, userId)))
    .orderBy(asc(mileageWay.measuredAt))
  const onReport = <T extends typeof approval | typeof reportComment | typeof notice>(table: T) =>
    and(eq(report.companyId, table.companyId), eq(report.id, table.reportId))
  const ownReport = sql<string | null>`case when ${report.ownerId} = ${userId} then ${report.id} end`
  const comments = await tx
    .select({
      reportId: ownReport,
      reportNumber: report.number,
      expenseId: sql<string | null>`case when ${report.ownerId} = ${userId} then ${reportComment.expenseId} end`,
      body: reportComment.body,
      createdAt: reportComment.createdAt,
    })
    .from(reportComment)
    .innerJoin(report, onReport(reportComment))
    .where(and(eq(reportComment.companyId, companyId), eq(reportComment.authorId, userId)))
    .orderBy(asc(reportComment.createdAt))
  const { round, level, decision, reason, decidedAt } = approval
  const decisions = await tx
    .select({
      ...{ reportNumber: report.number, round, level, decision, reason, decidedAt },
      asSubstitute: sql<boolean>`${approval.actingForId} is not null`,
    })
    .from(approval)
    .innerJoin(report, onReport(approval))
    .where(and(eq(approval.companyId, companyId), eq(approval.actorId, userId)))
    .orderBy(asc(decidedAt))
  const notices = await tx
    .select({ kind: notice.kind, reportId: ownReport, createdAt: notice.createdAt, readAt: notice.readAt })
    .from(notice)
    .leftJoin(report, onReport(notice))
    .where(and(eq(notice.companyId, companyId), eq(notice.userId, userId)))
    .orderBy(asc(notice.createdAt))
  const { state, currency, executeOn } = paymentBatch
  const payments = await tx
    .select({ amount: payment.amount, currency, byHand: payment.byHand, state, executeOn })
    .from(payment)
    .innerJoin(paymentBatch, and(eq(paymentBatch.companyId, payment.companyId), eq(paymentBatch.id, payment.batchId)))
    .where(and(eq(payment.companyId, companyId), eq(payment.personId, userId)))
    .orderBy(asc(paymentBatch.number))
  const { at, inputTokens, outputTokens } = readingUse
  const readingUses = await tx
    .select({ at, inputTokens, outputTokens })
    .from(readingUse)
    .where(and(eq(readingUse.companyId, companyId), eq(readingUse.personId, userId)))
    .orderBy(asc(at))
  // The target of an event can be someone else.
  const activity = await tx
    .select({ at: auditEvent.occurredAt, action: auditEvent.action })
    .from(auditEvent)
    .where(and(eq(auditEvent.companyId, companyId), eq(auditEvent.actorId, userId)))
    .orderBy(asc(auditEvent.seq))
  return {
    vehicles: vehicles.map(({ companyId: _, ownerId: _owner, ...row }) => row),
    measuredWays: ways.map(({ companyId: _, ownerId: _owner, ...row }) => row),
    ...{ comments, decisions, notices, payments, readingUses, activity },
  }
}
