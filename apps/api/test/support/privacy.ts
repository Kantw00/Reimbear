import { randomUUID } from 'node:crypto'
import type { Role } from '@reimbear/core'
import { sql } from 'drizzle-orm'
import type { Db } from '../../src/db/client.ts'
import { accountingSettings, expenseRule } from '../../src/db/expense-schema.ts'
import { seedBankAccount } from './accounting.ts'
import { type ExpenseInput, seedExpense, seedManager } from './expenses.ts'
import { seedMember, seedPerson, seedSession } from './identity.ts'
import { photo, sendReceipt } from './receipts.ts'
import { reviewIn } from './review.ts'
import type { startTestServer } from './server.ts'

export const PASSWORD = 'correct horse battery staple'

/** The word that every text of Olga holds, so that a test finds what is left of them. */
export const WORD = 'Zebulon'

let clients = 0

/** A Swiss company in which Olga has expenses, Marc approves them, Alan does the accounts and Ada administers. */
export async function privacyCompany(server: Awaited<ReturnType<typeof startTestServer>>, superDb: Db) {
  const company = await reviewIn(server, superDb)
  const { id, olga, alan } = company
  const marc = await company.join('Marc', ['manager'])
  await seedManager(superDb, id, olga.id, marc.id)
  await superDb.insert(accountingSettings).values({
    companyId: id,
    employeesAccount: '2000',
    employeesAccountName: 'Employees',
    journal: 'EXP',
    journalName: 'Expenses',
  })
  await superDb.insert(expenseRule).values({ companyId: id, kind: 'duplicate', level: 'warn' })

  /** Adds someone who signs in with the password, and gives what sends a request as that person. */
  const withPassword = async (name: string, roles: Role[]) => {
    const person = await seedPerson(superDb, { email: `${randomUUID()}@acme.test`, name, password: PASSWORD })
    await seedMember(superDb, id, person.id, roles)
    const { cookie } = await seedSession(superDb, person.id, 'password+totp')
    const send = async (method: string, url: string, body?: object) => {
      clients += 1
      const ip = `10.2.${clients >> 8}.${clients & 255}`
      const answer = await server.call(method, `/api${url}`, { cookie, company: id, body, ip })
      return { status: answer.statusCode, body: answer.body === '' ? null : answer.json() }
    }
    return { id: person.id, cookie, send }
  }
  const ada = await withPassword('Ada', ['admin'])

  /** Sends a photo, new unless it is given, as a receipt of Olga, and returns its id. */
  const receipt = async (bytes?: Buffer): Promise<string> => {
    const sent = await sendReceipt(server.call, olga, bytes ?? (await photo()), { name: `${WORD}.jpg` })
    if (sent.answer.statusCode !== 201) throw new Error(`The receipt was refused: ${sent.answer.body}`)
    return sent.id
  }
  /** Adds an expense of Olga whose every text holds the word. */
  const expense = (input: ExpenseInput = {}) =>
    seedExpense(superDb, id, olga.id, {
      merchant: `${WORD} Café`,
      merchantLatin: `${WORD} Cafe`,
      note: `Lunch with ${WORD}`,
      attendees: [`Paul ${WORD}`],
      datePrinted: `1. ${WORD}`,
      ...input,
    })
  const must = async (sent: Promise<{ status: number; body: unknown }>) => {
    const { status, body } = await sent
    if (status >= 300) throw new Error(`A request was refused: ${status} ${JSON.stringify(body)}`)
    return body
  }
  const versionOf = async (reportId: string): Promise<number> =>
    (await superDb.execute<{ version: number }>(sql`select version from app.report where id = ${reportId}`)).rows[0]
      ?.version ?? 0

  /** Makes a report of these expenses and sends it. */
  const submitted = async (expenseIds: string[]): Promise<string> => {
    const reportId = randomUUID()
    await must(olga.send('POST', '/reports', { id: reportId, title: `Visit to ${WORD}`, expenseIds }))
    await submit(reportId)
    return reportId
  }
  const submit = async (reportId: string, explanations: object[] = []) =>
    must(olga.send('POST', `/reports/${reportId}/submit`, { version: await versionOf(reportId), explanations }))
  const refuse = async (reportId: string, reason: string) =>
    must(marc.send('POST', `/approvals/${reportId}/refuse`, { version: await versionOf(reportId), reason }))
  const approve = async (reportId: string) =>
    must(marc.send('POST', `/approvals/${reportId}/approve`, { version: await versionOf(reportId) }))
  const review = async (reportId: string) => must(company.complete(reportId))

  /** Takes approved reports to their payment, and returns the ids of the export and of the batch. */
  const paid = async (...reportIds: string[]): Promise<{ exportId: string; batchId: string }> => {
    const [exportId, batchId] = [randomUUID(), randomUUID()]
    await must(alan.send('POST', '/exports', { id: exportId, reportIds }))
    await seedBankAccount(superDb, id, null, { enteredBy: alan.id })
    await seedBankAccount(superDb, id, olga.id, { details: { name: WORD } })
    const executeOn = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10)
    const wrongId = randomUUID()
    await must(alan.send('POST', '/payments', { id: wrongId, executeOn, reportIds, byHand: [] }))
    await must(alan.send('POST', `/payments/${wrongId}/cancel`, { reason: `${WORD} was paid in cash` }))
    await must(alan.send('POST', '/payments', { id: batchId, executeOn, reportIds, byHand: [] }))
    await must(alan.send('POST', `/payments/${batchId}/reimbursed`))
    return { exportId, batchId }
  }

  return {
    ...{ id, olga, alan, marc, ada, join: company.join, withPassword, must, versionOf },
    ...{ receipt, expense, submitted, submit, refuse, approve, review, paid },
    age: (years: number) => ageCompany(superDb, id, years),
  }
}

/** Makes everything that was submitted, exported or paid, the accounts and the vehicles so many years older. */
export const ageCompany = (superDb: Db, companyId: string, years: number) =>
  superDb.transaction(async (tx) => {
    // These times are fixed by triggers.
    await tx.execute(sql`set local session_replication_role = 'replica'`)
    const columns = {
      report: ['submitted_at', 'approved_at', 'reviewed_at', 'exported_at', 'reimbursed_at'],
      report_submission: ['at'],
      report_step: ['at'],
      expense: ['locked_at', 'withdrawn_at', 'updated_at'],
      receipt: ['locked_at', 'retain_until'],
      export: ['created_at'],
      payment_batch: ['created_at', 'closed_at'],
      bank_account: ['created_at', 'decided_at'],
      vehicle: ['created_at', 'archived_at'],
    }
    for (const [table, times] of Object.entries(columns)) {
      const changes = times.map((time) => `${time} = ${time} - interval '${years} years'`).join(', ')
      await tx.execute(sql`update app.${sql.identifier(table)} set ${sql.raw(changes)} where company_id = ${companyId}`)
    }
  })

export type PrivacyCompany = Awaited<ReturnType<typeof privacyCompany>>
