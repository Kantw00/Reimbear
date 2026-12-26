import { createHash, randomUUID } from 'node:crypto'
import type { Country, Role } from '@reimbear/core'
import { sql } from 'drizzle-orm'
import type { Db } from '../../src/db/client.ts'
import { nextNumber } from '../../src/db/counters.ts'
import { exchangeRate, receipt } from '../../src/db/expense-schema.ts'
import { withCompany } from '../../src/db/with-company.ts'
import { accountingOf } from '../../src/settings/service.ts'
import { seedCategory } from './expenses.ts'
import { companyIn, driver } from './mileage.ts'
import type { startTestServer } from './server.ts'

/** What one euro was worth, as the two sources publish it. */
export async function seedRates(
  superDb: Db,
  source: 'ecb' | 'ec-monthly',
  day: string,
  perEuro: Record<string, string>,
): Promise<void> {
  const rows = Object.entries(perEuro).map(([currency, value]) => ({ source, day, currency, perEuro: value }))
  await superDb.insert(exchangeRate).values(rows)
}

/** A receipt whose file holds `content`. Returns its id. */
export async function seedReceipt(
  superDb: Db,
  companyId: string,
  ownerId: string,
  content: string = randomUUID(),
): Promise<string> {
  const id = randomUUID()
  await superDb.insert(receipt).values({
    id,
    companyId,
    ownerId,
    originalName: 'receipt.jpg',
    mediaType: 'image/jpeg',
    byteSize: 1_000,
    sha256: createHash('sha256').update(content).digest(),
    objectKey: `receipts/${id}`,
  })
  return id
}

/** Takes back a reviewed report, as an accountant does. */
export async function seedReversal(superDb: Db, companyId: string, reportId: string): Promise<void> {
  const id = randomUUID()
  await superDb.transaction(async (tx) => {
    const number = await nextNumber(tx, companyId, 'report')
    await tx.execute(sql`
      insert into app.report (id, company_id, owner_id, number, title, state, currency, total, reverses_id)
      select ${id}, company_id, owner_id, ${number}, title, 'reviewed', currency, -total, id
      from app.report where company_id = ${companyId} and id = ${reportId}`)
    await tx.execute(sql`
      insert into app.expense (company_id, owner_id, report_id, kind, reverses_id, currency, currency_digits, amount,
        company_amount)
      select company_id, owner_id, ${id}, 'reversal', id, currency, currency_digits, -amount, -company_amount
      from app.expense where company_id = ${companyId} and report_id = ${reportId}`)
    await tx.execute(sql`
      insert into app.expense_line (company_id, expense_id, position, vat_rate, gross, vat, booked_gross, booked_vat,
        booked_recoverable, booked_percent, booked_account, booked_account_name, booked_vat_account,
        booked_vat_account_name)
      select l.company_id, e.id, l.position, l.vat_rate, -l.gross, -l.vat, -l.booked_gross, -l.booked_vat,
        -l.booked_recoverable, l.booked_percent, l.booked_account, l.booked_account_name, l.booked_vat_account,
        l.booked_vat_account_name
      from app.expense as e
      join app.expense_line as l on l.company_id = e.company_id and l.expense_id = e.reverses_id
      where e.company_id = ${companyId} and e.report_id = ${id}`)
  })
}

/** A company that has its settings, rules and a category, and people who are signed in. */
export async function buyersIn(
  server: Awaited<ReturnType<typeof startTestServer>>,
  superDb: Db,
  country: Country,
  names: readonly string[] = ['Ada'],
) {
  const company = await companyIn(superDb, country)
  await withCompany(server.deps.db, company.id, (tx) => accountingOf(tx, server.deps, company.id))
  const categoryId = await seedCategory(superDb, company.id)

  const buyer = async (name: string, roles: Role[] = ['employee']) => {
    const person = await company.person(name, roles)
    const drive = driver(server, superDb, person)
    /** Sends a purchase from a shop and with a receipt that no other has. `input` changes any part of it. */
    const buy = async (input: object = {}) =>
      drive.send('POST', '/expenses', {
        id: randomUUID(),
        spentOn: '2026-12-24',
        merchant: `Shop ${randomUUID()}`,
        categoryId,
        receiptId: await seedReceipt(superDb, company.id, person.id),
        ...input,
      })
    const change = (id: string, body: object) => drive.send('PATCH', `/expenses/${id}`, body)
    const read = (id: string) => drive.send('GET', `/expenses/${id}`)
    return { ...person, ...drive, buy, change, read }
  }
  const people = []
  for (const name of names) people.push(await buyer(name))
  const [first, second = first] = people
  if (!first || !second) throw new Error('A company needs a person')
  return { id: company.id, categoryId, buyer, first, second }
}

/**
 * The kinds of what was found, without `typed-by-hand`: every purchase whose receipt was not read has it, and most tests
 * are about something else.
 */
export const kindsOf = (answer: { body: { findings: { kind: string }[] } }): string[] =>
  answer.body.findings.map(({ kind }) => kind).filter((kind) => kind !== 'typed-by-hand')
