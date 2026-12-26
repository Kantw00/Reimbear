import { randomUUID } from 'node:crypto'
import type { Country, Role } from '@reimbear/core'
import { COUNTRIES } from '@reimbear/core'
import { eq, sql } from 'drizzle-orm'
import { expect } from 'vitest'
import type { Db } from '../../src/db/client.ts'
import { nextNumber } from '../../src/db/counters.ts'
import { expense, report } from '../../src/db/expense-schema.ts'
import { lockReports } from '../../src/db/locks.ts'
import { companySettings } from '../../src/db/schema.ts'
import { withCompany } from '../../src/db/with-company.ts'
import { fixMileage } from '../../src/mileage/slots.ts'
import type { Finding } from '../../src/reports/shapes.ts'
import { seedSubmission } from './expenses.ts'
import { seedCompany, seedMember, seedPerson, seedSession } from './identity.ts'
import type { startTestServer } from './server.ts'

export type Person = { id: string; cookie: string; company: string }

/** A company of a country, and a way to add people to it who are signed in. */
export async function companyIn(superDb: Db, country: Country) {
  const { id } = await seedCompany(superDb, { name: `Company in ${country}` })
  await superDb
    .update(companySettings)
    .set({ country, currency: COUNTRIES[country] })
    .where(eq(companySettings.companyId, id))
  const person = async (name: string, roles: Role[] = ['employee']): Promise<Person> => {
    const { id: userId } = await seedPerson(superDb, { email: `${randomUUID()}@acme.test`, name, secondFactor: true })
    await seedMember(superDb, id, userId, roles)
    const { cookie } = await seedSession(superDb, userId, 'password+totp')
    return { id: userId, cookie, company: id }
  }
  return { id, person }
}

/** What a person does with vehicles, trips and reports, through the routes where there are some. */
export function driver(server: Awaited<ReturnType<typeof startTestServer>>, superDb: Db, person: Person) {
  const { cookie, company, id: ownerId } = person
  const send = async (method: string, url: string, body?: object) => {
    const answer = await server.call(method, `/api${url}`, { cookie, company, body })
    return { status: answer.statusCode, body: answer.body === '' ? null : answer.json() }
  }

  const addVehicle = async (input: object = {}): Promise<string> => {
    const id = randomUUID()
    const car = { id, name: 'My car', registration: 'AB-123-CD', kind: 'car', optionId: 'car-5-cv', electric: false }
    expect(await send('POST', '/vehicles', { ...car, ...input })).toMatchObject({ status: 201 })
    return id
  }

  const addTrip = async (vehicleId: string, spentOn: string, km: number, input: object = {}): Promise<string> => {
    const id = randomUUID()
    const trip = { id, vehicleId, spentOn, metres: km * 1_000, from: 'Lyon', to: 'Paris' }
    expect(await send('POST', '/mileage', { ...trip, ...input })).toMatchObject({ status: 201 })
    return id
  }

  const newReport = async (): Promise<string> => {
    const id = randomUUID()
    const [settings] = await superDb
      .select({ currency: companySettings.currency })
      .from(companySettings)
      .where(eq(companySettings.companyId, company))
    await withCompany(server.deps.db, company, async (tx) => {
      const number = await nextNumber(tx, company, 'report')
      const currency = settings?.currency ?? 'EUR'
      await tx.insert(report).values({ id, companyId: company, ownerId, number, title: 'Trips', currency })
    })
    return id
  }

  /** Submits a report as its owner does, and returns the flags of each trip. */
  const submit = (reportId: string): Promise<Map<string, Finding[]>> =>
    withCompany(server.deps.db, company, async (tx) => {
      const [locked] = await lockReports(tx, [reportId])
      if (!locked) throw new Error('The report was not found')
      const rows = await tx.select({ id: expense.id }).from(expense).where(eq(expense.reportId, reportId))
      const ids = rows.map((row) => row.id)
      const flags = await fixMileage(tx, server.deps, company, ids)
      await tx.update(expense).set({ lockedAt: new Date() }).where(eq(expense.reportId, reportId))
      await seedSubmission(tx, { companyId: company, reportId, round: locked.round, total: 0 })
      await tx.update(report).set({ state: 'submitted', submittedAt: new Date() }).where(eq(report.id, reportId))
      return flags
    })

  /** Sends a report back to its owner. */
  const giveBack = (reportId: string) =>
    superDb
      .update(report)
      .set({ state: 'draft', round: sql`${report.round} + 1` })
      .where(eq(report.id, reportId))

  /** Submits a report of new trips, and returns their ids and the kinds of their flags. */
  const drive = async (...trips: [vehicleId: string, spentOn: string, km: number][]) => {
    const reportId = await newReport()
    const ids: string[] = []
    for (const [vehicleId, spentOn, km] of trips) ids.push(await addTrip(vehicleId, spentOn, km, { reportId }))
    const flags = await submit(reportId)
    return { reportId, ids, flags: ids.map((id) => (flags.get(id) ?? []).map(({ kind }) => kind)) }
  }

  const amountsOf = async (ids: readonly string[]) => {
    const amounts: (number | null)[] = []
    for (const id of ids) {
      const [row] = await superDb.select({ amount: expense.companyAmount }).from(expense).where(eq(expense.id, id))
      amounts.push(row?.amount ?? null)
    }
    return amounts
  }

  return { send, addVehicle, addTrip, newReport, submit, giveBack, drive, amountsOf }
}
