import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import type { Role } from '@reimbear/core'
import type { Entry } from '@reimbear/exports'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { companyKey } from '../src/crypto/secrets.ts'
import { accountingExport, exportItem } from '../src/db/accounting-schema.ts'
import { membership } from '../src/db/auth-schema.ts'
import { createDb, type Db } from '../src/db/client.ts'
import { nextNumber } from '../src/db/counters.ts'
import { accountingSettings, counter, expense, expenseLine, receipt, report } from '../src/db/expense-schema.ts'
import { companySettings } from '../src/db/schema.ts'
import { receiptArchive } from '../src/exports/archive.ts'
import { bookingLines } from '../src/exports/service.ts'
import { openBytes, sealBytes } from '../src/files/cipher.ts'
import { newObjectKey } from '../src/files/store.ts'
import { type ExpenseInput, seedReport } from './support/expenses.ts'
import { seedCompany, seedMember, seedPerson, seedSession } from './support/identity.ts'
import { untilWaiting } from './support/locks.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { actionsOf, countEvents } from './support/rows.ts'
import { startTestServer } from './support/server.ts'
import { unzip } from './support/zip.ts'
import { key as masterKey } from './valid-env.ts'

const SETTINGS = {
  employeesAccount: '2000',
  employeesAccountName: 'Employees',
  journal: 'EXP',
  journalName: 'Expenses',
}

let database: TestDatabase
let superDb: Db
let server: Awaited<ReturnType<typeof startTestServer>>

beforeAll(async () => {
  database = await createTestDatabase()
  superDb = createDb(database.superuserUrl)
  server = await startTestServer(database)
})

afterAll(async () => {
  await server?.stop()
  await superDb?.$client.end()
  await database?.drop()
})

/** A company of its own for a test, with an employee, an accountant who is signed in, and what the accountant asks. */
async function openCompany(settings: Partial<typeof accountingSettings.$inferInsert> = SETTINGS) {
  const { id } = await seedCompany(superDb)
  await superDb.insert(accountingSettings).values({ companyId: id, ...settings })
  const signIn = async (name: string, roles: Role[]) => {
    const person = await seedPerson(superDb, { email: `${name}-${randomUUID()}@acme.test`, name, secondFactor: true })
    await seedMember(superDb, id, person.id, roles)
    return { id: person.id, cookie: (await seedSession(superDb, person.id, 'password+totp')).cookie }
  }
  const employee = await signIn('Ada', ['employee'])
  const accountant = await signIn('Noa', ['accountant'])

  const call = (method: string, path: string, body?: unknown, cookie = accountant.cookie) =>
    server.call(method, `/api/exports${path}`, { cookie, company: id, body })
  const ask = async (reportIds: string[], exportId: string = randomUUID(), cookie?: string) => {
    const { statusCode, ...answer } = await call('POST', '', { id: exportId, reportIds }, cookie)
    return { id: exportId, status: statusCode, body: answer.json() }
  }
  const reviewed = async (...expenses: ExpenseInput[]) =>
    seedReport(superDb, id, employee.id, { state: 'reviewed', expenses: expenses.length > 0 ? expenses : [{}] })
  const stateOf = async (reportId: string) =>
    (
      await superDb
        .select({ state: report.state })
        .from(report)
        .where(and(eq(report.companyId, id), eq(report.id, reportId)))
    )[0]?.state
  const counters = async () =>
    Object.fromEntries(
      (await superDb.select().from(counter).where(eq(counter.companyId, id)))
        .filter(({ name }) => name !== 'report')
        .map(({ name, value }) => [name, value]),
    )
  return { id, employee, accountant, signIn, call, ask, reviewed, stateOf, counters }
}

type Company = Awaited<ReturnType<typeof openCompany>>

async function moveToFrance(company: Company): Promise<void> {
  await superDb
    .update(companySettings)
    .set({ country: 'FR', currency: 'EUR' })
    .where(eq(companySettings.companyId, company.id))
}

/** The entries that an export keeps. */
async function storedEntries(company: Company, exportId: string): Promise<Entry[]> {
  const [row] = await superDb.select().from(accountingExport).where(eq(accountingExport.id, exportId))
  if (!row) throw new Error('The export was not found')
  const key = await superDb.transaction((tx) => companyKey(tx, masterKey, company.id))
  return JSON.parse(openBytes(key, row.entriesEncrypted, `export:${exportId}`).toString('utf8'))
}

/** Keeps a file as a receipt of the employee. */
async function storeReceipt(
  company: Company,
  bytes: Buffer,
  mediaType: 'application/pdf' | 'image/jpeg',
): Promise<{ id: string; objectKey: string }> {
  const [id, objectKey] = [randomUUID(), newObjectKey(company.id)]
  const key = await superDb.transaction((tx) => companyKey(tx, masterKey, company.id))
  await server.deps.files.put(objectKey, Readable.from([sealBytes(key, bytes, objectKey)]))
  await superDb.insert(receipt).values({
    id,
    companyId: company.id,
    ownerId: company.employee.id,
    originalName: 'photo of a lunch',
    mediaType,
    byteSize: bytes.length,
    sha256: createHash('sha256').update(bytes).digest(),
    objectKey,
  })
  return { id, objectKey }
}

/** The cells of a CSV file whose texts hold no line break and no separator. */
const cellsOf = (text: string, delimiter: string) =>
  text
    .trimEnd()
    .split('\r\n')
    .map((line) => line.split(delimiter))

describe('an export', () => {
  test('numbers each expense, keeps its entry, and moves the reports', async () => {
    const company = await openCompany()
    const first = await company.reviewed({ merchant: 'Hotel Adler' }, { merchant: 'Taxi 24' })
    const second = await company.reviewed({ merchant: 'Bistro' })
    const { id, status, body } = await company.ask([second.id, first.id])
    expect([status, body]).toEqual([201, { number: 1, firstEntry: 1, lastEntry: 3 }])
    expect([await company.stateOf(first.id), await company.stateOf(second.id)]).toEqual(['exported', 'exported'])

    const entries = await storedEntries(company, id)
    expect(entries.map(({ number, text }) => [number, text])).toEqual([
      [1, 'Hotel Adler'],
      [2, 'Taxi 24'],
      [3, 'Bistro'],
    ])
    // CHF 46.50 with 8.1% inside: 46.50 x 81 / 1081 is 3.48 of VAT.
    expect(entries[0]).toMatchObject({
      journal: 'EXP',
      journalName: 'Expenses',
      receiptDate: '2026-12-01',
      receiptRef: null,
      currency: 'CHF',
      reportId: first.id,
      employee: { id: company.employee.id, name: 'Ada' },
      lines: [
        { kind: 'expense', account: '5820', debit: 4302, credit: 0, vatRate: 810 },
        { kind: 'vat', account: '1171', accountName: 'Recoverable VAT', debit: 348, credit: 0 },
        { kind: 'employee', account: '2000', accountName: 'Employees', debit: 0, credit: 4650 },
      ],
    })
    const items = await superDb.select().from(exportItem).where(eq(exportItem.exportId, id))
    expect(new Map(items.map((item) => [item.expenseId, item.entryNumber]))).toEqual(
      new Map(entries.map(({ expenseId, number }) => [expenseId, number])),
    )
    expect(await actionsOf(superDb, company.id)).toEqual(['report.export', 'report.export', 'export.created'])

    const third = await company.reviewed()
    expect((await company.ask([third.id])).body).toEqual({ number: 2, firstEntry: 4, lastEntry: 4 })
  })

  test('answers the same request with the same numbers, and another one with a refusal', async () => {
    const company = await openCompany()
    const [first, second] = [await company.reviewed(), await company.reviewed()]
    const { id, body } = await company.ask([first.id, second.id])
    const again = await company.ask([second.id.toUpperCase(), first.id], id.toUpperCase())
    expect([again.status, again.body]).toEqual([200, body])

    const third = await company.reviewed()
    const refused = [409, { code: 'ID_ALREADY_USED' }]
    const other = await company.ask([third.id], id)
    expect([other.status, other.body]).toEqual(refused)
    const colleague = await company.signIn('Zoe', ['accountant'])
    const theirs = await company.ask([first.id, second.id], id, colleague.cookie)
    expect([theirs.status, theirs.body]).toEqual(refused)
    expect(await company.stateOf(third.id)).toBe('reviewed')
    expect(await company.counters()).toEqual({ entry: 2, export: 1 })
  })

  test('the id of another company is free', async () => {
    const [acme, bravo] = [await openCompany(), await openCompany()]
    const { id } = await acme.ask([(await acme.reviewed()).id])
    expect((await bravo.ask([(await bravo.reviewed()).id], id)).status).toBe(201)
  })

  test('twenty exports of the same reports at once make one', async () => {
    const company = await openCompany()
    const reports = [(await company.reviewed()).id, (await company.reviewed({}, {})).id]
    const answers = await Promise.all(Array.from({ length: 20 }, () => company.ask(reports)))
    expect(answers.filter(({ status }) => status === 201)).toHaveLength(1)
    const others = answers.filter(({ status }) => status !== 201)
    expect(others.map(({ status, body }) => [status, body])).toEqual(
      Array(19).fill([409, { code: 'ALREADY_EXPORTED' }]),
    )
    expect(await company.counters()).toEqual({ entry: 3, export: 1 })
  })

  test('the same request twenty times at once makes one', async () => {
    const company = await openCompany()
    const reports = [(await company.reviewed()).id]
    const id = randomUUID()
    const answers = await Promise.all(Array.from({ length: 20 }, () => company.ask(reports, id)))
    expect(answers.map(({ status }) => status).sort()).toEqual([...Array(19).fill(200), 201])
    for (const { body } of answers) expect(body).toEqual({ number: 1, firstEntry: 1, lastEntry: 1 })
  })

  test.each(['employeesAccount', 'employeesAccountName', 'journal', 'journalName'] as const)(
    'without the setting %s, nothing starts and no number is taken',
    async (missing) => {
      const company = await openCompany({ ...SETTINGS, [missing]: null })
      const { id } = await company.reviewed()
      const answer = await company.ask([id])
      expect([answer.status, answer.body]).toEqual([422, { code: 'ACCOUNTING_SETTINGS_MISSING' }])
      expect(await company.counters()).toEqual({})
      expect(await company.stateOf(id)).toBe('reviewed')
    },
  )

  test('in France, nothing starts while an account is outside the French chart', async () => {
    const company = await openCompany({ ...SETTINGS, employeesAccount: '42', siren: '732829320' })
    await moveToFrance(company)
    const { id } = await company.reviewed()
    const refused = await company.ask([id])
    expect([refused.status, refused.body]).toEqual([422, { code: 'FEC_ACCOUNT_INVALID', accounts: ['42'] }])
    expect(await company.counters()).toEqual({})
    expect(await company.stateOf(id)).toBe('reviewed')

    await superDb
      .update(accountingSettings)
      .set({ employeesAccount: '421000' })
      .where(eq(accountingSettings.companyId, company.id))
    const answer = await company.ask([id], refused.id)
    expect([answer.status, answer.body]).toEqual([201, { number: 1, firstEntry: 1, lastEntry: 1 }])
    const fec = await company.call('GET', `/${answer.id}/file?format=fec&closingDate=2026-12-31`)
    expect(fec.statusCode).toBe(200)
  })

  test('in France, every account that a booked line would write is checked, and no other', async () => {
    const company = await openCompany()
    await moveToFrance(company)
    /** A report whose only line is booked otherwise, without the triggers, which freeze a booked line. */
    const booked = async (columns: Partial<typeof expenseLine.$inferInsert>) => {
      const { id, expenseIds } = await company.reviewed()
      await superDb.transaction(async (tx) => {
        await tx.execute(sql`set local session_replication_role = replica`)
        await tx.update(expenseLine).set(columns).where(inArray(expenseLine.expenseId, expenseIds))
      })
      return id
    }
    const travel = await booked({ bookedAccount: 'TRAVEL', bookedVatAccount: '44' })
    const meals = await booked({ bookedAccount: 'MEALS' })
    const again = await booked({ bookedAccount: 'TRAVEL' })
    const refused = await company.ask([travel, meals, again])
    expect([refused.status, refused.body]).toEqual([
      422,
      { code: 'FEC_ACCOUNT_INVALID', accounts: ['TRAVEL', '44', 'MEALS'] },
    ])
    expect(await company.counters()).toEqual({})
    for (const id of [travel, meals, again]) expect(await company.stateOf(id)).toBe('reviewed')

    // Its VAT is not recovered, so no entry names the account.
    const hotel = await booked({ bookedVatAccount: '44', bookedPercent: 0, bookedRecoverable: 0 })
    expect((await company.ask([hotel])).status).toBe(201)
  })

  test('outside France, an account is what the company calls it', async () => {
    const company = await openCompany({ ...SETTINGS, employeesAccount: 'STAFF' })
    expect((await company.ask([(await company.reviewed()).id])).status).toBe(201)
  })

  test('a failed attempt leaves no gap in the numbers', async () => {
    const company = await openCompany()
    const { id, expenseIds } = await company.reviewed({}, {})
    // The numbers are taken before the items are written, which this refuses.
    await superDb.execute(sql`alter table app.export_item add constraint broken check (entry_number <> 2) not valid`)
    try {
      expect((await company.ask([id])).status).toBe(500)
    } finally {
      await superDb.execute(sql`alter table app.export_item drop constraint broken`)
    }
    expect(await company.stateOf(id)).toBe('reviewed')
    const answer = await company.ask([id])
    expect([answer.status, answer.body]).toEqual([201, { number: 1, firstEntry: 1, lastEntry: expenseIds.length }])
  })

  test('refuses reports that are not reviewed, unknown or exported already', async () => {
    const company = await openCompany()
    const { id: ready } = await company.reviewed()
    const seed = (state: 'draft' | 'approved' | 'exported') =>
      seedReport(superDb, company.id, company.employee.id, { state, expenses: [{}] })
    const elsewhere = await (await openCompany()).reviewed()
    for (const [other, status, code] of [
      [(await seed('approved')).id, 422, 'NOT_REVIEWED'],
      // That it exists is known to its owner alone.
      [(await seed('draft')).id, 422, 'UNKNOWN_REPORT'],
      [randomUUID(), 422, 'UNKNOWN_REPORT'],
      [elsewhere.id, 422, 'UNKNOWN_REPORT'],
      [(await seed('exported')).id, 409, 'ALREADY_EXPORTED'],
    ] as const) {
      const answer = await company.ask([ready, other])
      expect([answer.status, answer.body]).toEqual([status, { code }])
    }
    expect(await company.stateOf(ready)).toBe('reviewed')
    expect(await company.counters()).toEqual({})
  })

  test('refuses an expense that has an entry already, whatever the state of its report', async () => {
    const company = await openCompany()
    const { id: older } = await company.ask([(await company.reviewed()).id])
    const { id, expenseIds } = await company.reviewed()
    const [expenseId] = expenseIds as [string]
    await superDb.insert(exportItem).values({ companyId: company.id, expenseId, exportId: older, entryNumber: 99 })
    const answer = await company.ask([id])
    expect([answer.status, answer.body]).toEqual([409, { code: 'ALREADY_EXPORTED' }])
    expect(await company.counters()).toEqual({ entry: 1, export: 1 })
  })

  test('refuses too many reports, too many expenses, and a report that is named twice', async () => {
    const company = await openCompany()
    const { id } = await company.reviewed()
    const many = await company.ask([id, ...Array.from({ length: 1_000 }, () => randomUUID())])
    expect([many.status, many.body]).toEqual([422, { code: 'TOO_MANY' }])
    for (const reports of [[id, id], [id, id.toUpperCase()], []]) {
      const answer = await company.ask(reports)
      expect([answer.status, answer.body]).toEqual([400, { code: 'INVALID_REQUEST' }])
    }

    // Written without the triggers, which let no expense join a reviewed report.
    const heavy = await company.reviewed()
    await superDb.transaction(async (tx) => {
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`
        insert into app.expense (company_id, owner_id, report_id, kind)
        select ${company.id}, ${company.employee.id}, ${heavy.id}, 'purchase' from generate_series(1, 5000)`)
    })
    const full = await company.ask([heavy.id])
    expect([full.status, full.body]).toEqual([422, { code: 'TOO_MANY' }])
  })

  test('is refused to someone who lost the right while it waited', async () => {
    const company = await openCompany()
    const { id } = await company.reviewed()
    const { answer } = await superDb.transaction(async (tx) => {
      await tx.select().from(report).where(eq(report.id, id)).for('update')
      const answer = company.ask([id])
      await untilWaiting(superDb, 1)
      await tx
        .update(membership)
        .set({ roles: ['employee'] })
        .where(eq(membership.userId, company.accountant.id))
      return { answer }
    })
    const { status, body } = await answer
    expect([status, body]).toEqual([403, { code: 'FORBIDDEN' }])
    expect(await company.counters()).toEqual({})
  })

  test('takes back a report with a reversal, whose entry is the other way round', async () => {
    const company = await openCompany()
    const original = await company.reviewed({ amount: 1081 })
    const reversal = await seedReversal(company, original.id)
    const { id, status } = await company.ask([original.id, reversal])
    expect(status).toBe(201)
    const entries = await storedEntries(company, id)
    expect(entries.map(({ lines }) => lines.map(({ debit, credit }) => [debit, credit]))).toEqual([
      [
        [1000, 0],
        [81, 0],
        [0, 1081],
      ],
      [
        [0, 1000],
        [0, 81],
        [1081, 0],
      ],
    ])
    expect((await company.call('GET', '')).json().exports[0].total).toBe(0)
  })
})

/** Writes the exact negative of a reviewed report with one expense and one line. */
async function seedReversal(company: Company, reportId: string): Promise<string> {
  const id = randomUUID()
  await superDb.transaction(async (tx) => {
    const [original] = await tx.select().from(report).where(eq(report.id, reportId))
    const [spent] = await tx.select().from(expense).where(eq(expense.reportId, reportId))
    if (!original || !spent) throw new Error('The original was not found')
    const [line] = await tx.select().from(expenseLine).where(eq(expenseLine.expenseId, spent.id))
    if (!line) throw new Error('The original has no line')
    const negative = (amount: number | null) => (amount === null ? null : -amount)
    const { createdAt: _, ...header } = original
    const { createdAt: __, updatedAt: ___, ...row } = spent
    await tx.insert(report).values({
      ...header,
      id,
      number: await nextNumber(tx, company.id, 'report'),
      total: negative(original.total),
      reversesId: reportId,
      state: 'reviewed',
      bodySha256: createHash('sha256').update(id).digest(),
    })
    const expenseId = randomUUID()
    await tx.insert(expense).values({
      ...row,
      id: expenseId,
      reportId: id,
      kind: 'reversal',
      reversesId: spent.id,
      amount: negative(spent.amount),
      companyAmount: negative(spent.companyAmount),
    })
    await tx.insert(expenseLine).values({
      ...line,
      id: randomUUID(),
      expenseId,
      gross: -line.gross,
      vat: -line.vat,
      bookedGross: negative(line.bookedGross),
      bookedVat: negative(line.bookedVat),
      bookedRecoverable: negative(line.bookedRecoverable),
    })
  })
  return id
}

describe('the VAT of a booked line', () => {
  const line = {
    vatRate: 2000,
    gross: 12000,
    vat: 2000,
    recoverable: 2000,
    account: '6251',
    accountName: 'Travel',
    vatAccount: '445660',
    vatAccountName: 'VAT',
  }
  const cost = { account: '6251', accountName: 'Travel', vatRate: 2000, project: 'Alpha' }

  test('is on its own account where all of it is recovered', () => {
    expect(bookingLines(line, 'Alpha')).toEqual([
      { ...cost, net: 10000, vat: 2000, vatAccount: '445660', vatAccountName: 'VAT' },
    ])
  })

  test('is two lines where a part is recovered, and the rest is part of the cost', () => {
    expect(bookingLines({ ...line, recoverable: 1600 }, 'Alpha')).toEqual([
      { ...cost, net: 10000, vat: 1600, vatAccount: '445660', vatAccountName: 'VAT' },
      { ...cost, net: 0, vat: 400, vatAccount: null, vatAccountName: null },
    ])
  })

  test('is part of the cost where none is recovered', () => {
    expect(bookingLines({ ...line, recoverable: 0 }, 'Alpha')).toEqual([
      { ...cost, net: 10000, vat: 2000, vatAccount: null, vatAccountName: null },
    ])
  })

  test('has the number of its account where the account has no name', () => {
    expect(bookingLines({ ...line, vatAccountName: null }, null)[0]?.vatAccountName).toBe('445660')
  })
})

describe('the files of an export', () => {
  test('a shop in Osaka is legible in Windows-1252', async () => {
    const company = await openCompany()
    await superDb
      .update(companySettings)
      .set({ country: 'FR', currency: 'EUR' })
      .where(eq(companySettings.companyId, company.id))
    const { id: reportId } = await company.reviewed(
      { merchant: '大阪焼肉', merchantLatin: 'Osaka Yakiniku' },
      { merchant: 'Café du Port' },
    )
    const { id } = await company.ask([reportId])
    const answer = await company.call('GET', `/${id}/file?format=csv`)
    expect(answer.statusCode).toBe(200)
    expect(answer.headers['content-type']).toBe('text/csv; charset=windows-1252')
    expect(answer.headers['content-disposition']).toBe('attachment; filename="export-1.csv"')
    const text = new TextDecoder('windows-1252').decode(answer.rawPayload)
    expect(text).toContain(';Osaka Yakiniku;')
    expect(text).toContain(';Café du Port;')
    expect(text).not.toContain('?')
  })

  test('the CSV file and the FEC have the same numbers and totals', async () => {
    const company = await openCompany({ ...SETTINGS, siren: '732829320' })
    await moveToFrance(company)
    const [first, second] = [await company.reviewed({}, { amount: 1999 }), await company.reviewed({ amount: 120 })]
    const { id } = await company.ask([first.id, second.id])
    const csv = await company.call('GET', `/${id}/file?format=csv`)
    const fec = await company.call('GET', `/${id}/file?format=fec&closingDate=2026-12-31`)
    expect(fec.statusCode).toBe(200)
    expect(fec.headers['content-disposition']).toBe('attachment; filename="732829320FEC20261231"')

    const cents = (text = '') => Math.round(Number(text.replace(',', '.')) * 100)
    /** The number, the debit and the credit of each line. */
    const amountsOf = (cells: string[][], names: [string, string, string]) => {
      const [header = [], ...rows] = cells
      const [number, debit, credit] = names.map((name) => header.indexOf(name)) as [number, number, number]
      return rows.map((row) => [Number(row[number]), cents(row[debit]), cents(row[credit])])
    }
    const inCsv = amountsOf(cellsOf(csv.body, ';'), ['Number', 'Debit', 'Credit'])
    const inFec = amountsOf(cellsOf(fec.body, '\t'), ['EcritureNum', 'Debit', 'Credit'])
    expect(inFec).toEqual(inCsv)
    expect(new Set(inCsv.map(([number]) => number))).toEqual(new Set([1, 2, 3]))
    for (const side of [1, 2]) expect(inCsv.reduce((sum, row) => sum + (row[side] ?? 0), 0)).toBe(4650 + 1999 + 120)
    expect(await countEvents(superDb, company.id, 'export.downloaded')).toBe(2)
  })

  test('uses the format of the company', async () => {
    const columns = [
      { header: 'No', field: 'number' },
      { header: 'Sum', field: 'amount' },
    ]
    const exportFormat = {
      columns,
      delimiter: '\t',
      decimal: '.',
      dates: 'YYYYMMDD',
      amounts: 'signed',
      encoding: 'utf-8',
      headerRow: true,
    }
    const company = await openCompany({ ...SETTINGS, exportFormat })
    const { id } = await company.ask([(await company.reviewed({ amount: 1081 })).id])
    const { body } = await company.call('GET', `/${id}/file?format=csv`)
    expect(body).toBe('No\tSum\r\n1\t10.00\r\n1\t0.81\r\n1\t-10.81\r\n')
  })

  test('a FEC is refused outside France, without a SIREN, a closing date or French accounts', async () => {
    const company = await openCompany({ ...SETTINGS, employeesAccount: 'STAFF' })
    const { id } = await company.ask([(await company.reviewed()).id])
    const refusalOf = async (query: string) => {
      const answer = await company.call('GET', `/${id}/file?format=fec${query}`)
      return [answer.statusCode, answer.json()]
    }
    const closing = '&closingDate=2026-12-31'
    expect(await refusalOf(closing)).toEqual([422, { code: 'FEC_ONLY_IN_FRANCE' }])
    // Exported before the company moved, so the export did not check its accounts.
    await moveToFrance(company)
    expect(await refusalOf(closing)).toEqual([422, { code: 'SIREN_MISSING' }])
    await superDb
      .update(accountingSettings)
      .set({ siren: '732829320' })
      .where(eq(accountingSettings.companyId, company.id))
    expect(await refusalOf('')).toEqual([422, { code: 'CLOSING_DATE_MISSING' }])
    expect(await refusalOf('&closingDate=2026-02-30')).toEqual([400, { code: 'INVALID_REQUEST' }])
    expect(await refusalOf(closing)).toEqual([422, { code: 'FEC_ACCOUNT_INVALID', accounts: ['STAFF'] }])
    expect(await countEvents(superDb, company.id, 'export.downloaded')).toBe(0)
  })

  test('the ZIP opens, and each file has its SHA-256 and the number of its entry', async () => {
    const company = await openCompany()
    // More than one chunk of the encryption.
    const [bill, photo] = [randomBytes(200_000), randomBytes(1_000)]
    const [billId, photoId] = [
      (await storeReceipt(company, bill, 'application/pdf')).id,
      (await storeReceipt(company, photo, 'image/jpeg')).id,
    ]
    const { id: reportId, expenseIds } = await company.reviewed({ receiptId: billId }, {}, { receiptId: photoId })
    const { id } = await company.ask([reportId])
    const answer = await company.call('GET', `/${id}/receipts`)
    expect(answer.statusCode).toBe(200)
    expect(answer.headers['content-type']).toBe('application/zip')
    expect(answer.headers['content-disposition']).toBe('attachment; filename="export-1-receipts.zip"')

    const files = unzip(answer.rawPayload)
    expect([...files.keys()]).toEqual(['1.pdf', '3.jpg'])
    expect(files.get('1.pdf')?.equals(bill)).toBe(true)
    expect(files.get('3.jpg')?.equals(photo)).toBe(true)
    const entries = await storedEntries(company, id)
    expect(entries.map(({ expenseId, receiptRef }) => [expenseId, receiptRef])).toEqual([
      [expenseIds[0], '1'],
      [expenseIds[1], null],
      [expenseIds[2], '3'],
    ])
    expect(await countEvents(superDb, company.id, 'export.downloaded')).toBe(1)
  })

  test.each<[string, (company: Company, stored: { id: string; objectKey: string }) => Promise<unknown>]>([
    ['is gone', async (_, { objectKey }) => server.deps.files.remove(objectKey)],
    [
      'was altered',
      async (_, { objectKey }) => {
        const sealed = Buffer.concat(await (await server.deps.files.get(objectKey)).toArray())
        sealed.writeUInt8(sealed.readUInt8(150_000) ^ 1, 150_000)
        await server.deps.files.remove(objectKey)
        await server.deps.files.put(objectKey, Readable.from([sealed]))
      },
    ],
    [
      'is not the one that was sent',
      async (company, { objectKey }) => {
        const key = await superDb.transaction((tx) => companyKey(tx, masterKey, company.id))
        await server.deps.files.remove(objectKey)
        await server.deps.files.put(objectKey, Readable.from([sealBytes(key, randomBytes(200_000), objectKey)]))
      },
    ],
  ])('a receipt that %s breaks the download', async (_what, damage) => {
    const company = await openCompany()
    const good = await storeReceipt(company, randomBytes(1_000), 'image/jpeg')
    const bad = await storeReceipt(company, randomBytes(200_000), 'application/pdf')
    const { id: reportId } = await company.reviewed({ receiptId: good.id }, { receiptId: bad.id })
    const { id } = await company.ask([reportId])
    await damage(company, bad)
    // The answer has begun, so it can only be cut off.
    await expect(company.call('GET', `/${id}/receipts`)).rejects.toThrow('response destroyed before completion')
  })

  test('closes the file that it reads when whoever downloads leaves', async () => {
    const company = await openCompany()
    const { objectKey } = await storeReceipt(company, randomBytes(2_000_000), 'application/pdf')
    const key = await superDb.transaction((tx) => companyKey(tx, masterKey, company.id))
    const stored = await server.deps.files.get(objectKey)
    const files = { ...server.deps.files, get: async () => stored }
    const described = {
      name: '1.pdf',
      objectKey,
      byteSize: 2_000_000,
      sha256: Buffer.alloc(32),
      receivedAt: new Date(),
    }
    const archive = receiptArchive(files, key, [described])
    await expect.poll(() => stored.readableFlowing).not.toBeNull()
    archive.destroy()
    await expect.poll(() => stored.closed).toBe(true)
  })

  test('are not found for another company, and refused to whoever may not export', async () => {
    const [acme, bravo] = [await openCompany(), await openCompany()]
    const { id } = await acme.ask([(await acme.reviewed()).id])
    for (const path of [`/${id}/file?format=csv`, `/${id}/receipts`]) {
      const theirs = await bravo.call('GET', path)
      expect([theirs.statusCode, theirs.json()]).toEqual([404, { code: 'NOT_FOUND' }])
      expect((await acme.call('GET', path, undefined, acme.employee.cookie)).statusCode).toBe(403)
    }
  })
})

describe('the lists', () => {
  test('what can be exported comes by the month of its review, in the country of the company', async () => {
    const company = await openCompany()
    const [october, november] = [await company.reviewed({}, { amount: 50 }), await company.reviewed({ amount: 100 })]
    // In Switzerland, the second is already the first of November.
    await superDb.transaction(async (tx) => {
      await tx
        .update(report)
        .set({ reviewedAt: new Date('2026-10-31T22:30:00Z') })
        .where(eq(report.id, october.id))
      await tx
        .update(report)
        .set({ reviewedAt: new Date('2026-10-31T23:30:00Z') })
        .where(eq(report.id, november.id))
    })
    const shown = (seeded: typeof october, more: object) => ({
      id: seeded.id,
      number: seeded.number,
      title: `Report ${seeded.number}`,
      owner: { userId: company.employee.id, name: 'Ada' },
      isReversal: false,
      ...more,
    })
    expect((await company.call('GET', '/ready')).json()).toEqual({
      currency: 'CHF',
      months: [
        {
          month: '2026-10',
          total: 4700,
          reports: [shown(october, { expenses: 2, total: 4700, reviewedAt: '2026-10-31T22:30:00.000Z' })],
        },
        {
          month: '2026-11',
          total: 100,
          reports: [shown(november, { expenses: 1, total: 100, reviewedAt: '2026-10-31T23:30:00.000Z' })],
        },
      ],
    })
    await company.ask([october.id, november.id])
    expect((await company.call('GET', '/ready')).json()).toEqual({ currency: 'CHF', months: [] })
  })

  test('the exports come from the latest, page by page', async () => {
    const company = await openCompany()
    const ids: string[] = []
    for (const amount of [100, 200, 300]) ids.push((await company.ask([(await company.reviewed({ amount })).id])).id)
    const first = (await company.call('GET', '?limit=2')).json()
    expect(first).toMatchObject({
      currency: 'CHF',
      exports: [
        { id: ids[2], number: 3, firstEntry: 3, lastEntry: 3, total: 300 },
        { id: ids[1], number: 2, firstEntry: 2, lastEntry: 2, total: 200 },
      ],
    })
    expect(first.exports[0].createdBy).toEqual({ userId: company.accountant.id, name: 'Noa' })
    const second = (await company.call('GET', `?limit=2&before=${first.next}`)).json()
    expect(second.exports.map(({ id }: { id: string }) => id)).toEqual([ids[0]])
    expect(second.next).toBeNull()
  })
})
