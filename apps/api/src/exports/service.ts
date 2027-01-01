import { createHash } from 'node:crypto'
import type { Readable } from 'node:stream'
import { type AnyCountry, TIME_ZONES, todayIn } from '@reimbear/core'
import {
  buildCsv,
  buildFec,
  CSV_FORMATS,
  type CsvFormat,
  type Entry,
  entriesOf,
  fecFileName,
  isFrenchAccount,
  type ReviewedExpense,
} from '@reimbear/exports'
import { and, asc, count, desc, eq, inArray, sql } from 'drizzle-orm'
import { canonicalJson } from '../audit/canonical-json.ts'
import type { Member } from '../auth/guard.ts'
import { stillAllowed } from '../auth/still-allowed.ts'
import { cursorTime, decodeCursor, encodeCursor } from '../business/cursor.ts'
import { type Created, createOnce, notFound } from '../business/ids.ts'
import { companyKey } from '../crypto/secrets.ts'
import { accountingExport, type ExportRow, exportItem } from '../db/accounting-schema.ts'
import type { Tx } from '../db/client.ts'
import { nextNumber } from '../db/counters.ts'
import { expense, memberView, type ReportRow, receipt, report } from '../db/expense-schema.ts'
import { lockReports } from '../db/locks.ts'
import { canonicalUuid } from '../db/uuid.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { ApiError } from '../errors.ts'
import { openBytes, sealBytes } from '../files/cipher.ts'
import { EXTENSIONS } from '../receipts/file-name.ts'
import { moveReport } from '../reports/engine.ts'
import { bookedLines } from '../reports/load.ts'
import type { AccountingSettings, BookedExpense } from '../reports/shapes.ts'
import { accountingOf } from '../settings/service.ts'
import { companyOf } from '../settings/starter.ts'
import { receiptArchive } from './archive.ts'

const MAX_REPORTS = 1_000
const MAX_EXPENSES = 5_000

type Numbers = Pick<ExportRow, 'number' | 'firstEntry' | 'lastEntry'>

/**
 * Turns the expenses of reviewed reports into numbered entries, once: all of it in one transaction, or nothing. The
 * same request sent again gets the numbers of the first.
 */
export async function createExport(
  deps: Deps,
  member: Member,
  input: { id: string; reportIds: readonly string[] },
): Promise<{ created: Created; numbers: Numbers }> {
  const { companyId, userId } = member
  const id = canonicalUuid(input.id, 'The export id')
  // In one order, so that the same reports make the same request.
  const reportIds = input.reportIds.map((each) => canonicalUuid(each, 'The report id')).sort()
  if (new Set(reportIds).size !== reportIds.length) throw new ApiError(400, 'INVALID_REQUEST')
  const bodySha256 = createHash('sha256').update(canonicalJson({ reportIds }), 'utf8').digest()

  const result = await withCompany(deps.db, companyId, async (tx) => {
    const created = await createOnce(tx, { table: accountingExport, id, ownerId: userId, bodySha256 }, (tx) =>
      writeExport(tx, deps, member, { id, reportIds, bodySha256 }),
    )
    const { number, firstEntry, lastEntry } = await exportRow(tx, companyId, id)
    return { created, numbers: { number, firstEntry, lastEntry } }
  })
  deps.outbox.dispatchSoon()
  return result
}

async function writeExport(
  tx: Tx,
  deps: Deps,
  member: Member,
  { id, reportIds, bodySha256 }: { id: string; reportIds: readonly string[]; bodySha256: Buffer },
): Promise<void> {
  const { companyId, userId } = member
  if (reportIds.length > MAX_REPORTS) throw new ApiError(422, 'TOO_MANY')
  const reports = await lockReports(tx, reportIds)
  await stillAllowed(tx, member, 'export.create')
  requireReviewed(reports, reportIds, userId)
  const settings = await accountingOf(tx, deps, companyId)
  const names = requiredNames(settings)
  if ((await countExpenses(tx, companyId, reportIds)) > MAX_EXPENSES) throw new ApiError(422, 'TOO_MANY')
  const booked = await bookedLines(tx, reportIds)
  // What is exported stays as it is: an account that a FEC cannot name has to be refused before.
  if (settings.country === 'FR') requireFrenchAccounts([...bookedAccounts(booked), names.employeesAccount])

  const firstEntry = await nextNumber(tx, companyId, 'entry', booked.length)
  const number = await nextNumber(tx, companyId, 'export')
  const entries = numberedEntries(booked, settings, names, firstEntry)
  const key = await companyKey(tx, deps.config.secretKey, companyId)
  await tx.insert(accountingExport).values({
    id,
    companyId,
    number,
    entriesEncrypted: sealBytes(key, Buffer.from(JSON.stringify(entries), 'utf8'), contextOf(id)),
    entryCount: entries.length,
    firstEntry,
    lastEntry: firstEntry + entries.length - 1,
    total: booked.flatMap(({ lines }) => lines).reduce((sum, { gross }) => sum + gross, 0),
    bodySha256,
    createdBy: userId,
    validatedOn: validationDay(entries, todayIn(settings.timeZone, new Date())),
  })
  const items = await tx
    .insert(exportItem)
    .values(
      entries.map((entry) => ({ companyId, expenseId: entry.expenseId, exportId: id, entryNumber: entry.number })),
    )
    .onConflictDoNothing({ target: [exportItem.companyId, exportItem.expenseId] })
    .returning({ expenseId: exportItem.expenseId })
  if (items.length < entries.length) throw new ApiError(409, 'ALREADY_EXPORTED')

  // Each move reads the right again once the log is free.
  for (const { id: reportId } of reports) {
    await moveReport(tx, deps, { companyId, reportId, action: 'export', by: { as: 'exporter', userId } })
  }
  await deps.audit.recordEvent(tx, {
    companyId,
    actorId: userId,
    action: 'export.created',
    targetId: id,
    data: { number, firstEntry, lastEntry: firstEntry + entries.length - 1 },
  })
}

/**
 * The day on which the entries of an export are validated: this one, and never one before an entry, which a FEC cannot
 * hold. Another time zone can have been chosen while the export was being made.
 */
function validationDay(entries: readonly Entry[], today: string): string {
  return [today, ...entries.map(({ date }) => date)].sort().at(-1) ?? today
}

function requireReviewed(reports: readonly ReportRow[], asked: readonly string[], userId: string): void {
  // A draft is known to its owner alone.
  const known = reports.filter(({ state, ownerId }) => state !== 'draft' || ownerId === userId)
  if (known.length < asked.length) throw new ApiError(422, 'UNKNOWN_REPORT')
  if (known.some(({ state }) => state === 'exported' || state === 'reimbursed')) {
    throw new ApiError(409, 'ALREADY_EXPORTED')
  }
  if (known.some(({ state }) => state !== 'reviewed')) throw new ApiError(422, 'NOT_REVIEWED')
}

type EntryNames = Record<'employeesAccount' | 'employeesAccountName' | 'journal' | 'journalName', string>

/** The settings that every entry needs, and that a company starts without. */
function requiredNames(settings: AccountingSettings): EntryNames {
  const { employeesAccount, employeesAccountName, journal, journalName } = settings
  if (!employeesAccount || !employeesAccountName || !journal || !journalName) {
    throw new ApiError(422, 'ACCOUNTING_SETTINGS_MISSING')
  }
  return { employeesAccount, employeesAccountName, journal, journalName }
}

async function countExpenses(tx: Tx, companyId: string, reportIds: readonly string[]): Promise<number> {
  const [found] = await tx
    .select({ count: count() })
    .from(expense)
    .where(and(eq(expense.companyId, companyId), inArray(expense.reportId, [...reportIds])))
  return found?.count ?? 0
}

/** The accounts that the entries of the expenses will name, besides the one of the employees. */
function bookedAccounts(booked: readonly BookedExpense[]): string[] {
  return booked
    .flatMap(({ lines, project }) => lines.flatMap((line) => bookingLines(line, project)))
    .flatMap(({ account, vatAccount }) => (vatAccount === null ? [account] : [account, vatAccount]))
}

/** The settings take any account, and a FEC does not. */
function requireFrenchAccounts(accounts: readonly string[]): void {
  const foreign = [...new Set(accounts)].filter((account) => !isFrenchAccount(account))
  if (foreign.length > 0) throw new ApiError(422, 'FEC_ACCOUNT_INVALID', { accounts: foreign })
}

/** The entries of the expenses. An entry with a receipt refers to it by its own number, its name in the archive. */
function numberedEntries(
  booked: readonly BookedExpense[],
  { currency }: AccountingSettings,
  names: EntryNames,
  firstNumber: number,
): Entry[] {
  const { employeesAccount, employeesAccountName, journal, journalName } = names
  const expenses = booked.map(
    (each): ReviewedExpense => ({
      id: each.expenseId,
      reportId: each.reportId,
      date: each.spentOn,
      reviewedOn: each.reviewedOn,
      employee: { id: each.ownerId, name: each.ownerName, account: employeesAccount },
      text: each.text,
      receiptRef: null,
      lines: each.lines.flatMap((line) => bookingLines(line, each.project)),
      original: each.original,
    }),
  )
  const withReceipt = new Set(booked.filter(({ receiptId }) => receiptId !== null).map(({ expenseId }) => expenseId))
  return entriesOf(expenses, { journal, journalName, firstNumber, employeesAccountName, currency }).map((entry) => ({
    ...entry,
    receiptRef: withReceipt.has(entry.expenseId) ? String(entry.number) : null,
  }))
}

/** A booked line as `entriesOf` takes it. Of a VAT that is recovered in part, the rest is a second line of the cost. */
export function bookingLines(
  line: BookedExpense['lines'][number],
  project: string | null,
): ReviewedExpense['lines'][number][] {
  const { account, accountName, vatRate, gross, vat, recoverable, vatAccount, vatAccountName } = line
  const cost = { account, accountName, vatRate, project }
  const noAccount = { vatAccount: null, vatAccountName: null }
  if (recoverable === 0) return [{ ...cost, net: gross - vat, vat, ...noAccount }]
  // Every line of an entry names its account, and the settings take one without a name.
  const own = { vatAccount, vatAccountName: vatAccountName ?? vatAccount }
  const recovered = { ...cost, net: gross - vat, vat: recoverable, ...own }
  return recoverable === vat ? [recovered] : [recovered, { ...cost, net: 0, vat: vat - recoverable, ...noAccount }]
}

const contextOf = (exportId: string) => `export:${exportId}`

async function exportRow(tx: Tx, companyId: string, id: string): Promise<ExportRow> {
  const [row] = await tx
    .select()
    .from(accountingExport)
    .where(and(eq(accountingExport.companyId, companyId), eq(accountingExport.id, id)))
  if (!row) throw notFound()
  return row
}

/** The exports of a company, from the latest. */
export async function listExports(deps: Deps, companyId: string, page: { before?: string; limit: number }) {
  const start = page.before === undefined ? undefined : decodeCursor(page.before)
  return withCompany(deps.db, companyId, async (tx) => {
    const { currency } = await companyOf(tx, companyId)
    const { id, number, entryCount, firstEntry, lastEntry, total, createdBy, createdAt } = accountingExport
    const rows = await tx
      .select({
        shown: { id, number, entryCount, firstEntry, lastEntry, total, createdAt },
        createdBy: { userId: createdBy, name: memberView.name },
        position: cursorTime(createdAt),
      })
      .from(accountingExport)
      .innerJoin(
        memberView,
        and(eq(memberView.companyId, accountingExport.companyId), eq(memberView.userId, createdBy)),
      )
      .where(
        and(
          eq(accountingExport.companyId, companyId),
          start && sql`(${createdAt}, ${id}) < (${start.at}::timestamptz, ${start.id}::uuid)`,
        ),
      )
      .orderBy(desc(createdAt), desc(id))
      // One more than the page tells whether another page follows.
      .limit(page.limit + 1)
    const shown = rows.slice(0, page.limit)
    const last = shown.at(-1)
    return {
      currency,
      exports: shown.map((row) => ({
        ...row.shown,
        createdAt: row.shown.createdAt.toISOString(),
        createdBy: row.createdBy,
      })),
      next: last && rows.length > page.limit ? encodeCursor({ at: last.position, id: last.shown.id }) : null,
    }
  })
}

/** The reviewed reports, by the month in which their entries will be: the one of their review. */
export async function readyExports(deps: Deps, companyId: string) {
  return withCompany(deps.db, companyId, async (tx) => {
    const { timeZone, currency } = await companyOf(tx, companyId)
    const rows = await tx
      .select({ row: report, ownerName: memberView.name, expenses: count(expense.id) })
      .from(report)
      .innerJoin(memberView, and(eq(memberView.companyId, report.companyId), eq(memberView.userId, report.ownerId)))
      .leftJoin(expense, and(eq(expense.companyId, report.companyId), eq(expense.reportId, report.id)))
      .where(and(eq(report.companyId, companyId), eq(report.state, 'reviewed')))
      .groupBy(report.companyId, report.id, memberView.name)
      .orderBy(asc(report.reviewedAt), asc(report.number))
    const reports = rows.map(({ row, ownerName, expenses }) => {
      const { id, number, title, ownerId, total, reviewedAt, reversesId } = row
      if (total === null || reviewedAt === null) throw new Error('A reviewed report lacks its total or its time')
      return {
        month: todayIn(timeZone, reviewedAt).slice(0, 7),
        report: {
          id,
          number,
          title,
          owner: { userId: ownerId, name: ownerName },
          isReversal: reversesId !== null,
          expenses,
          total,
          reviewedAt: reviewedAt.toISOString(),
        },
      }
    })
    const months = [...Map.groupBy(reports, ({ month }) => month)].map(([month, inMonth]) => ({
      month,
      total: inMonth.reduce((sum, each) => sum + each.report.total, 0),
      reports: inMonth.map((each) => each.report),
    }))
    return { currency, months }
  })
}

export type ExportFile = { name: string; type: string; content: Uint8Array }

/** Writes a file from the entries that the export keeps, whatever the settings have become since. */
export async function exportFile(
  deps: Deps,
  member: Member,
  id: string,
  asked: { format: 'csv' | 'fec'; closingDate?: string },
): Promise<ExportFile> {
  const { companyId } = member
  return withCompany(deps.db, companyId, async (tx) => {
    const row = await exportRow(tx, companyId, id)
    const settings = await accountingOf(tx, deps, companyId)
    // They were erased with its reports, after the legal period.
    if (row.entriesEncrypted.length === 0) throw notFound()
    const key = await companyKey(tx, deps.config.secretKey, companyId)
    const entries = JSON.parse(openBytes(key, row.entriesEncrypted, contextOf(row.id)).toString('utf8')) as Entry[]
    const file =
      asked.format === 'fec' ? fecFile(row, entries, settings, asked.closingDate) : csvFile(row, entries, settings)
    await recordDownload(tx, deps, member, row, asked.format)
    return file
  })
}

/** What accounting software of the country usually reads, for a company that has not chosen. */
const COUNTRY_FORMATS: Partial<Record<AnyCountry, CsvFormat>> = {
  AT: CSV_FORMATS.german,
  CH: CSV_FORMATS.swiss,
  DE: CSV_FORMATS.german,
  FR: CSV_FORMATS.french,
}

function csvFile({ number }: ExportRow, entries: readonly Entry[], settings: AccountingSettings): ExportFile {
  const chosen = settings.exportFormat as CsvFormat | null
  const format = chosen ?? COUNTRY_FORMATS[settings.country] ?? CSV_FORMATS.default
  const charset = format.encoding === 'windows-1252' ? 'windows-1252' : 'utf-8'
  return { name: `export-${number}.csv`, type: `text/csv; charset=${charset}`, content: buildCsv(entries, format) }
}

function fecFile(
  { createdAt, validatedOn }: ExportRow,
  entries: readonly Entry[],
  { country, currency, siren }: AccountingSettings,
  closingDate: string | undefined,
): ExportFile {
  if (country !== 'FR') throw new ApiError(422, 'FEC_ONLY_IN_FRANCE')
  if (currency !== 'EUR') throw new ApiError(422, 'FEC_ONLY_IN_EUROS')
  if (siren === null) throw new ApiError(422, 'SIREN_MISSING')
  if (closingDate === undefined) throw new ApiError(422, 'CLOSING_DATE_MISSING')
  // The last guard, for what was exported before the company was in France.
  requireFrenchAccounts(entries.flatMap(({ lines }) => lines.map(({ account }) => account)))
  return {
    name: fecFileName(siren, closingDate),
    type: 'text/plain; charset=utf-8',
    // Without a day of its own, it was made when every company in France had the zone of Paris.
    content: buildFec(entries, { validatedOn: validatedOn ?? todayIn(TIME_ZONES.FR, createdAt) }),
  }
}

/** The receipts of an export as a ZIP, each named by the number of its entry. */
export async function exportReceipts(
  deps: Deps,
  member: Member,
  id: string,
): Promise<{ name: string; content: Readable }> {
  const { companyId } = member
  const { key, number, receipts } = await withCompany(deps.db, companyId, async (tx) => {
    const row = await exportRow(tx, companyId, id)
    const found = await tx
      .select({ entryNumber: exportItem.entryNumber, receipt })
      .from(exportItem)
      .innerJoin(expense, and(eq(expense.companyId, exportItem.companyId), eq(expense.id, exportItem.expenseId)))
      .innerJoin(receipt, and(eq(receipt.companyId, expense.companyId), eq(receipt.id, expense.receiptId)))
      .where(and(eq(exportItem.companyId, companyId), eq(exportItem.exportId, row.id)))
      .orderBy(asc(exportItem.entryNumber))
    const key = await companyKey(tx, deps.config.secretKey, companyId)
    await recordDownload(tx, deps, member, row, 'receipts')
    return { key, number: row.number, receipts: found }
  })
  const named = receipts.map(({ entryNumber, receipt }) => ({
    ...receipt,
    name: `${entryNumber}.${EXTENSIONS[receipt.mediaType]}`,
  }))
  return { name: `export-${number}-receipts.zip`, content: receiptArchive(deps.files, key, named) }
}

async function recordDownload(
  tx: Tx,
  deps: Deps,
  member: Member,
  { id, number }: ExportRow,
  file: 'csv' | 'fec' | 'receipts',
): Promise<void> {
  const { companyId, userId } = member
  await deps.audit.recordEvent(tx, {
    companyId,
    actorId: userId,
    action: 'export.downloaded',
    targetId: id,
    data: { number, file },
  })
  // The log was one more thing to wait for.
  await stillAllowed(tx, member, 'export.create')
}
