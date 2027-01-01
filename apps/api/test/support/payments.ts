import { randomUUID } from 'node:crypto'
import type { AnyCountry, ReportState, Role, TimeZone } from '@reimbear/core'
import type { NationalAccount } from '@reimbear/payments'
import { and, eq, sql } from 'drizzle-orm'
import { bankAccount, payment, paymentBatch, paymentItem } from '../../src/db/accounting-schema.ts'
import { membership } from '../../src/db/auth-schema.ts'
import type { Db } from '../../src/db/client.ts'
import { nextNumber } from '../../src/db/counters.ts'
import { expense, expenseLine, notice, report } from '../../src/db/expense-schema.ts'
import { companySettings } from '../../src/db/schema.ts'
import { type BankAccountInput, seedBankAccount } from './accounting.ts'
import { seedReport } from './expenses.ts'
import { seedCompany, seedMember, seedPerson, seedSession } from './identity.ts'
import type { Call } from './server.ts'

// A company whose reports are ready to be paid, for the tests of the payments.

/** An IBAN with the check digits of ISO 7064 for this account, which nobody has. */
export function ibanOf(country: string, account: string): string {
  const digits = `${account}${country}00`.replace(/[A-Z]/g, (letter) => String(letter.charCodeAt(0) - 55))
  return `${country}${String(98n - (BigInt(digits) % 97n)).padStart(2, '0')}${account}`
}

let accounts = 0
/** An account that no other call returns, at a Swiss bank. */
export function newSwissIban(): string {
  accounts += 1
  return ibanOf('CH', `00762${String(accounts).padStart(12, '0')}`)
}

/** The day that is this many days after today, in Geneva. */
export function inDays(days: number): string {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich' }).format(new Date())
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
}

export type SeededPay = { id: string; number: number }
/** Nora and Omar are the accountants. */
type Staff = 'nora' | 'omar'

let clients = 0

/** A company with two accountants and these people. */
export async function paymentTeam<N extends string = never>(
  superDb: Db,
  server: { call: Call },
  people: Partial<Record<N, Role[]>> = {},
  { country = 'CH', currency = 'CHF', timeZone }: { country?: AnyCountry; currency?: string; timeZone?: TimeZone } = {},
) {
  type Name = N | Staff
  const { id: company } = await seedCompany(superDb)
  await superDb
    .update(companySettings)
    .set({ country, currency, ...(timeZone && { timeZone }) })
    .where(eq(companySettings.companyId, company))
  const roles = { nora: ['accountant'], omar: ['accountant'], ...people } as Record<Name, Role[]>
  const ids = {} as Record<Name, string>
  const cookies = {} as Record<Name, string>
  for (const name of Object.keys(roles) as Name[]) {
    const { id } = await seedPerson(superDb, { email: `${name}@${company}.test`, name })
    await seedMember(superDb, company, id, roles[name])
    ids[name] = id
    cookies[name] = (await seedSession(superDb, id, 'password+totp')).cookie
  }

  const request = (who: Name, method: string, url: string, body?: unknown, over = server) => {
    clients += 1
    const ip = `10.1.${clients >> 8}.${clients & 255}`
    return over.call(method, url, { cookie: cookies[who], company, body, ip })
  }
  const send = async (who: Name, method: string, url: string, body?: unknown) => {
    const answer = await request(who, method, url, body)
    return [answer.statusCode, answer.body === '' ? null : answer.json()] as const
  }

  /** Enters an account, which is confirmed unless said, and returns its id. Null is the company. */
  const account = (who: Name | null, iban: string, input: BankAccountInput = {}) =>
    seedBankAccount(superDb, company, who === null ? null : ids[who], {
      ...input,
      details: { name: who ?? 'Acme', iban, ...input.details },
    })

  /** The same for an account without an IBAN. */
  const nationalAccount = (who: Name | null, national: NationalAccount, input: BankAccountInput = {}) =>
    account(who, '', { ...input, national })

  /** Adds a report of this amount, exported unless said. */
  const owes = async (who: Name, amount: number, state: ReportState = 'exported'): Promise<SeededPay> => {
    const { id, number } = await seedReport(superDb, company, ids[who], { state, expenses: [{ amount }] })
    if (currency !== 'CHF') {
      await superDb.transaction(async (tx) => {
        // The report was made in francs, and its currency is fixed by a trigger since it was submitted.
        await tx.execute(sql`set local session_replication_role = 'replica'`)
        await tx.update(report).set({ currency }).where(eq(report.id, id))
      })
    }
    return { id, number }
  }

  /** Takes back a report whole, as accounting does. The reversal is exported unless said. */
  const takeBack = async (original: SeededPay, state: 'reviewed' | 'exported' = 'exported'): Promise<SeededPay> => {
    const id = randomUUID()
    const number = await superDb.transaction(async (tx) => {
      const [row] = await tx.select().from(report).where(eq(report.id, original.id))
      if (!row) throw new Error('The report is gone')
      const next = await nextNumber(tx, company, 'report')
      const { ownerId, title } = row
      const total = 0 - (row.total ?? 0)
      await tx.insert(report).values({
        ...{ id, companyId: company, ownerId, number: next, title, currency: row.currency, total },
        state: 'reviewed',
        reversesId: row.id,
      })
      for (const spent of await tx.select().from(expense).where(eq(expense.reportId, row.id))) {
        const expenseId = randomUUID()
        await tx.insert(expense).values({
          id: expenseId,
          companyId: company,
          ownerId,
          reportId: id,
          kind: 'reversal',
          reversesId: spent.id,
          currency: spent.currency,
          currencyDigits: spent.currencyDigits,
          amount: 0 - (spent.amount ?? 0),
          companyAmount: 0 - (spent.companyAmount ?? 0),
        })
        for (const line of await tx.select().from(expenseLine).where(eq(expenseLine.expenseId, spent.id))) {
          await tx.insert(expenseLine).values({
            ...line,
            id: randomUUID(),
            expenseId,
            gross: 0 - line.gross,
            vat: 0 - line.vat,
            bookedGross: 0 - (line.bookedGross ?? 0),
            bookedVat: 0 - (line.bookedVat ?? 0),
            bookedRecoverable: 0 - (line.bookedRecoverable ?? 0),
          })
        }
      }
      return next
    })
    if (state === 'exported') {
      await superDb.update(report).set({ state, exportedAt: new Date() }).where(eq(report.id, id))
    }
    return { id, number }
  }

  /** The body that prepares these reports for tomorrow. */
  const bodyOf = (reports: readonly SeededPay[], changes: Record<string, unknown> = {}) => ({
    id: randomUUID() as string,
    executeOn: inDays(1),
    reportIds: reports.map(({ id }) => id),
    byHand: [] as string[],
    ...changes,
  })
  const prepare = (who: Name, reports: readonly SeededPay[], changes: Record<string, unknown> = {}) =>
    send(who, 'POST', '/api/payments', bodyOf(reports, changes))
  /** Prepares a batch that must be accepted, and returns its id. */
  const prepared = async (reports: readonly SeededPay[], changes: Record<string, unknown> = {}): Promise<string> => {
    const body = bodyOf(reports, changes)
    const [status, answer] = await send('nora', 'POST', '/api/payments', body)
    if (status !== 201) throw new Error(`The batch was refused: ${JSON.stringify(answer)}`)
    return body.id
  }
  const download = (who: Name, id: string, over = server) =>
    request(who, 'GET', `/api/payments/${id}/file`, undefined, over)
  const close = (who: Name, id: string, how: 'reimbursed' | 'cancel', body?: unknown) =>
    send(who, 'POST', `/api/payments/${id}/${how}`, how === 'cancel' ? (body ?? {}) : undefined)
  const ready = async () => (await send('nora', 'GET', '/api/payments/ready'))[1]

  /** What the database holds, whoever wrote it. */
  const stored = async () => {
    const [batches, payments, items, owned] = await Promise.all([
      superDb.select().from(paymentBatch).where(eq(paymentBatch.companyId, company)).orderBy(paymentBatch.number),
      superDb.select().from(payment).where(eq(payment.companyId, company)),
      superDb.select().from(paymentItem).where(eq(paymentItem.companyId, company)),
      superDb.select().from(bankAccount).where(eq(bankAccount.companyId, company)),
    ])
    return { batches, payments, items, accounts: owned }
  }
  const stateOf = async ({ id }: SeededPay) =>
    (await superDb.select({ state: report.state }).from(report).where(eq(report.id, id)))[0]?.state
  /** Who was told what, by name. */
  const told = async () => {
    const rows = await superDb.select().from(notice).where(eq(notice.companyId, company))
    const nameOf = (id: string) => (Object.keys(ids) as Name[]).find((name) => ids[name] === id)
    return rows.map(({ userId, kind }) => `${kind}: ${nameOf(userId)}`).sort()
  }
  const setMember = (who: Name, changes: { roles?: Role[]; removedAt?: Date }, db: Pick<Db, 'update'> = superDb) =>
    db
      .update(membership)
      .set(changes)
      .where(and(eq(membership.companyId, company), eq(membership.userId, ids[who])))

  return {
    ...{ company, ids, cookies, request, send, account, nationalAccount, owes, takeBack, bodyOf, prepare, prepared },
    ...{ download, close, ready, stored, stateOf, told, setMember },
  }
}

/** What a credit transfer file asks the bank to do. */
export function transfersOf(xml: string) {
  const one = (text: string, name: string) => new RegExp(`<${name}(?: [^>]*)?>([^<]*)</${name}>`).exec(text)?.[1]
  return [...xml.matchAll(/<CdtTrfTxInf>[\s\S]*?<\/CdtTrfTxInf>/g)].map(([text]) => ({
    reference: one(text, 'EndToEndId'),
    amount: one(text, 'InstdAmt'),
    iban: one(text, 'IBAN'),
    text: one(text, 'Ustrd'),
  }))
}
