import { createHash, randomUUID } from 'node:crypto'
import type { Role } from '@reimbear/core'
import type { ReceiptFields } from '@reimbear/reading'
import type { LightMyRequestResponse } from 'fastify'
import { reading } from '../../src/db/accounting-schema.ts'
import type { Db } from '../../src/db/client.ts'
import { receipt } from '../../src/db/expense-schema.ts'
import { type ExpenseInput, seedExpense, seedManager } from './expenses.ts'
import { seedCompany, seedMember, seedPerson, seedSession } from './identity.ts'
import type { Call } from './server.ts'

export type Colleague = {
  id: string
  /** Sends a request as this person, in this company. */
  call: (method: string, url: string, body?: object) => Promise<LightMyRequestResponse>
}

const ROLES = {
  /** Makes the reports. Marc is her manager. */
  olga: ['employee'],
  marc: ['manager'],
  nina: ['manager'],
  alan: ['accountant'],
  adam: ['admin'],
  eli: ['employee'],
} as const satisfies Record<string, Role[]>

/** Adds a company in Switzerland with six people who are signed in. Each is named as their key, with a capital. */
export async function reportCompany(superDb: Db, call: Call) {
  const { id: companyId } = await seedCompany(superDb)
  const join = async (name: string, roles: readonly Role[]): Promise<Colleague> => {
    const person = await seedPerson(superDb, { email: `${name}-${randomUUID()}@acme.test`, name, secondFactor: true })
    await seedMember(superDb, companyId, person.id, [...roles])
    const { cookie } = await seedSession(superDb, person.id, 'password+totp')
    return {
      id: person.id,
      call: (method, url, body) =>
        call(method, `/api${url}`, { cookie, company: companyId, ...(body === undefined ? {} : { body }) }),
    }
  }
  const [olga, marc, nina, alan, adam, eli] = [
    await join('Olga', ROLES.olga),
    await join('Marc', ROLES.marc),
    await join('Nina', ROLES.nina),
    await join('Alan', ROLES.alan),
    await join('Adam', ROLES.adam),
    await join('Eli', ROLES.eli),
  ]
  await seedManager(superDb, companyId, olga.id, marc.id)
  return {
    id: companyId,
    olga,
    marc,
    nina,
    alan,
    adam,
    eli,
    /** Adds an expense of Olga, in no report unless `reportId` names one. */
    expense: (input: ExpenseInput = {}) => seedExpense(superDb, companyId, olga.id, input),
    /** Adds a receipt of Olga that was read, unless `fields` is null, and returns its id. */
    receipt: async (fields: ReceiptFields | null = null): Promise<string> => {
      const id = randomUUID()
      await superDb.insert(receipt).values({
        id,
        companyId,
        ownerId: olga.id,
        originalName: 'lunch.jpg',
        mediaType: 'image/jpeg',
        byteSize: 5,
        sha256: createHash('sha256').update(id).digest(),
        objectKey: id,
      })
      if (fields) {
        await superDb.insert(reading).values({ companyId, receiptId: id, state: 'done', provider: 'anthropic', fields })
      }
      return id
    },
  }
}

export type ReportCompany = Awaited<ReturnType<typeof reportCompany>>

/** The status and the content of an answer. */
export async function answerOf(sent: ReturnType<Colleague['call']>) {
  const { statusCode, body } = await sent
  return { status: statusCode, body: body === '' ? null : JSON.parse(body) }
}

export const refused = (status: number, code: string) => ({ status, body: { code } })

/** What was read on a receipt of CHF 46.50, certain but for these fields. */
export function readFields(doubted: readonly (keyof ReceiptFields)[] = []): ReceiptFields {
  const field = <T>(name: keyof ReceiptFields, value: T) => ({ value, certain: !doubted.includes(name) })
  return {
    merchant: field('merchant', 'Café du Port'),
    merchantLatin: null,
    country: field('country', 'CH'),
    date: field('date', '2026-12-01'),
    datePrinted: '01.12.2026',
    total: field('total', 4650),
    currency: field('currency', 'CHF'),
    taxes: field('taxes', [{ label: 'TVA', rate: 810, amount: 348 }]),
    tip: field('tip', 0),
    kind: field('kind', 'meal'),
    language: 'fr',
  }
}
