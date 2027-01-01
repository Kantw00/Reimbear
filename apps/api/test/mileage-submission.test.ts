import { randomUUID } from 'node:crypto'
import { todayIn } from '@reimbear/core'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { createDb, type Db } from '../src/db/client.ts'
import { expense, expenseLine, mileageRate, mileageTrip, report } from '../src/db/expense-schema.ts'
import { companyIn, driver, type Person } from './support/mileage.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { startTestServer } from './support/server.ts'

// The French scale of a car of 5 fiscal horsepower: d x 0.636 up to 5,000 km, d x 0.357 + 1,395 up to 20,000 km.
// https://www.service-public.gouv.fr/particuliers/actualites/A14686

let database: TestDatabase
let superDb: Db
let server: Awaited<ReturnType<typeof startTestServer>>
let france: Awaited<ReturnType<typeof companyIn>>
let paula: Person

beforeAll(async () => {
  database = await createTestDatabase()
  superDb = createDb(database.superuserUrl)
  server = await startTestServer(database)
  france = await companyIn(superDb, 'FR')
  paula = await france.person('Paula', ['accountant'])
})

afterAll(async () => {
  await server?.stop()
  await superDb?.$client.end()
  await database?.drop()
})

const newDriver = async (company = france) => {
  const person = await company.person('Ada')
  return { ...driver(server, superDb, person), person }
}

const tripOf = async (id: string) => {
  const [trip] = await superDb.select().from(mileageTrip).where(eq(mileageTrip.expenseId, id))
  return trip
}

/** The lines of the year's table that are about one person. */
const yearOf = async (person: Person, year: number) => {
  const { body } = await driver(server, superDb, paula).send('GET', `/mileage/years/${year}`)
  return body.vehicles
    .filter(({ userId }: { userId: string }) => userId === person.id)
    .map(({ metres, paid, scale, difference }: Record<string, number>) => ({ metres, paid, scale, difference }))
}

describe('the French scale', () => {
  test('is followed by a trip that crosses 5,000 km', async () => {
    const ada = await newDriver()
    const car = await ada.addVehicle()
    // 6,000 x 0.357 + 1,395 = 3,537
    const { ids } = await ada.drive([car, '2026-03-02', 6_000])
    expect(await ada.amountsOf(ids)).toEqual([353_700])
  })

  test('is followed by trips in several reports, whatever each was estimated at', async () => {
    const ada = await newDriver()
    const car = await ada.addVehicle()
    // 4,000 x 0.636 = 2,544, and the year is worth 3,537 after the second trip.
    const first = await ada.drive([car, '2026-03-02', 4_000])
    const second = await ada.drive([car, '2026-02-02', 2_000])
    expect(await ada.amountsOf([...first.ids, ...second.ids])).toEqual([254_400, 99_300])
    expect(await tripOf(second.ids[0] ?? '')).toMatchObject({ metresBefore: 4_000_000, ruleSource: 'country' })
    const [line, ...others] = await superDb
      .select()
      .from(expenseLine)
      .where(eq(expenseLine.expenseId, second.ids[0] ?? ''))
    expect([line?.gross, line?.vat, line?.vatRate, others]).toEqual([99_300, 0, 0, []])
  })

  test('orders the trips of a report by day, then by creation', async () => {
    const ada = await newDriver()
    const car = await ada.addVehicle()
    const { ids } = await ada.drive([car, '2026-05-02', 1_000], [car, '2026-03-02', 4_500], [car, '2026-05-02', 500])
    const places = await Promise.all(ids.map(async (id) => (await tripOf(id))?.metresBefore))
    expect(places).toEqual([4_500_000, 0, 5_500_000])
  })

  test('is followed by two reports that are submitted at the same moment', async () => {
    const ada = await newDriver()
    for (let round = 0; round < 20; round++) {
      const car = await ada.addVehicle()
      const reports = [await ada.newReport(), await ada.newReport()]
      const ids: string[] = []
      for (const reportId of reports) ids.push(await ada.addTrip(car, '2026-03-02', 4_000, { reportId }))
      await Promise.all(reports.map((id) => ada.submit(id)))
      // 8,000 x 0.357 + 1,395 = 4,251
      const amounts = await ada.amountsOf(ids)
      expect((amounts[0] ?? 0) + (amounts[1] ?? 0), `round ${round}`).toBe(425_100)
    }
  }, 60_000)

  test('counts each vehicle on its own, and each calendar year', async () => {
    const ada = await newDriver()
    const [car, other] = [await ada.addVehicle(), await ada.addVehicle({ registration: 'EF-456-GH' })]
    const { ids } = await ada.drive(
      [car, '2025-12-31', 5_000],
      [car, '2026-01-01', 5_000],
      [other, '2026-01-02', 5_000],
    )
    expect(await ada.amountsOf(ids)).toEqual([318_000, 318_000, 318_000])
  })

  test('pays an electric car 20% more', async () => {
    const ada = await newDriver()
    const car = await ada.addVehicle({ electric: true })
    // 100 x 0.636 x 1.2
    expect(await ada.amountsOf((await ada.drive([car, '2026-03-02', 100])).ids)).toEqual([7_632])
  })

  test('does not count a trip that was taken back by a reversal', async () => {
    const ada = await newDriver()
    const car = await ada.addVehicle()
    const { ids, reportId } = await ada.drive([car, '2026-03-02', 4_000])
    // Written without the triggers, which ask for the whole way of a report through its states.
    await superDb.transaction(async (tx) => {
      await tx.execute(sql`set local session_replication_role = replica`)
      const [original] = await tx
        .select()
        .from(expense)
        .where(eq(expense.id, ids[0] ?? ''))
      if (!original) throw new Error('The trip was not found')
      const id = randomUUID()
      const taken = { reversesId: original.id, amount: -254_400, companyAmount: -254_400 }
      await tx.insert(expense).values({ ...original, ...taken, id, reportId, kind: 'reversal' })
    })
    const again = await ada.drive([car, '2026-03-02', 4_000])
    expect(await ada.amountsOf(again.ids)).toEqual([254_400])
    expect(await yearOf(ada.person, 2026)).toEqual([
      { metres: 4_000_000, paid: 254_400, scale: 254_400, difference: 0 },
    ])
  })
})

describe("the company's own rate", () => {
  test('wins from its first day on, and the scale holds before', async () => {
    const company = await companyIn(superDb, 'FR')
    await superDb
      .insert(mileageRate)
      .values({ companyId: company.id, vehicleKind: 'car', fromDay: '2026-07-01', perKm: '0.50' })
    const ada = await newDriver(company)
    const car = await ada.addVehicle({ electric: true })
    const { ids } = await ada.drive([car, '2026-06-30', 100], [car, '2026-07-01', 100])
    expect(await ada.amountsOf(ids)).toEqual([7_632, 5_000])
    expect(await tripOf(ids[1] ?? '')).toMatchObject({ ruleSource: 'company', ruleFrom: '2026-07-01' })
  })

  test('that is gone when a report is submitted stops it, where the country has none', async () => {
    const company = await companyIn(superDb, 'IT')
    await superDb
      .insert(mileageRate)
      .values({ companyId: company.id, vehicleKind: 'car', fromDay: '2026-01-01', perKm: '0.50' })
    const ada = await newDriver(company)
    const car = await ada.addVehicle({ optionId: null })
    const reportId = await ada.newReport()
    await ada.addTrip(car, '2026-03-02', 100, { reportId })
    await superDb.delete(mileageRate).where(eq(mileageRate.companyId, company.id))
    await expect(ada.submit(reportId)).rejects.toMatchObject({ statusCode: 422, code: 'MILEAGE_RATE_MISSING' })
  })
})

describe('a flag', () => {
  test('is on the first trip of a second vehicle of the same kind, such as the same car entered twice', async () => {
    const ada = await newDriver()
    const [car, twin, bike] = [
      await ada.addVehicle(),
      await ada.addVehicle({ name: 'The same car' }),
      await ada.addVehicle({ kind: 'moped', optionId: 'moped' }),
    ]
    expect((await ada.drive([car, '2026-03-02', 10], [bike, '2026-03-03', 10])).flags).toEqual([[], []])
    const second = await ada.drive([twin, '2026-03-04', 10], [twin, '2026-03-05', 10], [car, '2026-03-06', 10])
    expect(second.flags).toEqual([['new-vehicle'], [], []])
    // What the approver compares.
    expect((await tripOf(second.ids[0] ?? ''))?.rule).toMatchObject({ vehicle: { registration: 'AB-123-CD' } })
    // Each year starts again.
    expect((await ada.drive([twin, '2025-03-04', 10])).flags).toEqual([[]])
  })

  test('is on one of two vehicles whose reports are submitted at the same moment', async () => {
    const ada = await newDriver()
    const reports = [await ada.newReport(), await ada.newReport()]
    for (const reportId of reports) await ada.addTrip(await ada.addVehicle(), '2026-03-02', 10, { reportId })
    const flags = await Promise.all(reports.map((id) => ada.submit(id)))
    const kinds = flags.flatMap((found) => [...found.values()].flat().map(({ kind }) => kind))
    expect(kinds).toEqual(['new-vehicle'])
  })

  test('is on the trip that follows a change of the option or of the engine', async () => {
    const ada = await newDriver()
    const car = await ada.addVehicle()
    await ada.drive([car, '2026-03-02', 10])
    await ada.send('PATCH', `/vehicles/${car}`, { name: 'Another name' })
    expect((await ada.drive([car, '2026-03-03', 10])).flags).toEqual([[]])
    await ada.send('PATCH', `/vehicles/${car}`, { optionId: 'car-7-cv-or-more' })
    expect((await ada.drive([car, '2026-03-04', 10])).flags).toEqual([['vehicle-changed']])
    await ada.send('PATCH', `/vehicles/${car}`, { electric: true })
    expect((await ada.drive([car, '2026-03-05', 10])).flags).toEqual([['vehicle-changed']])
  })

  test('is on a trip of January when the vehicle changed since December', async () => {
    const ada = await newDriver()
    const car = await ada.addVehicle()
    await ada.drive([car, '2025-12-30', 10])
    await ada.send('PATCH', `/vehicles/${car}`, { optionId: 'car-7-cv-or-more' })
    expect((await ada.drive([car, '2026-01-04', 10])).flags).toEqual([['vehicle-changed']])
  })

  test('is on a returned trip whose vehicle was changed meanwhile, which is paid by the new option', async () => {
    const ada = await newDriver()
    const car = await ada.addVehicle()
    const { reportId, ids } = await ada.drive([car, '2026-03-02', 100])
    await ada.giveBack(reportId)
    await ada.send('PATCH', `/vehicles/${car}`, { optionId: 'car-7-cv-or-more' })
    const flags = await ada.submit(reportId)
    expect(flags.get(ids[0] ?? '')?.map(({ kind }) => kind)).toEqual(['vehicle-changed'])
    // 100 x 0.697
    expect(await ada.amountsOf(ids)).toEqual([6_970])
  })

  // Austria pays up to 30,000 km a year. https://www.wko.at/lohnverrechnung/fahrtkostenverguetung-kilometergeld
  test('is on the trip that passes the yearly limit of the country, over all the cars of the person', async () => {
    const ada = await newDriver(await companyIn(superDb, 'AT'))
    const [car, other] = [await ada.addVehicle({ optionId: 'car' }), await ada.addVehicle({ optionId: 'car' })]
    expect((await ada.drive([car, '2026-03-02', 15_000], [car, '2026-03-03', 15_000])).flags).toEqual([[], []])
    expect((await ada.drive([other, '2026-03-04', 1])).flags).toEqual([['new-vehicle', 'mileage-limit']])
  })

  // Estonia pays EUR 0.50 a kilometre, up to EUR 550 a month.
  // https://emta.ee/ariklient/maksud-ja-tasumine/tulumaks-ja-sotsiaalmaks/erisoodustused/maksuvaba-huvitise-piirmaarad
  test('is on the trip that passes the monthly limit of the country', async () => {
    const ada = await newDriver(await companyIn(superDb, 'EE'))
    const car = await ada.addVehicle({ optionId: 'car' })
    const { flags } = await ada.drive([car, '2026-03-02', 1_100], [car, '2026-03-31', 1], [car, '2026-04-01', 1_100])
    expect(flags).toEqual([[], ['mileage-limit'], []])
  })
})

describe('a rate that was set by the person who drove', () => {
  /** A company with two managers, who set rates from today on, and what a trip of today by the first one is told. */
  async function managers() {
    const company = await companyIn(superDb, 'FR')
    const [max, nina] = [await company.person('Max', ['manager']), await company.person('Nina', ['manager'])]
    const today = todayIn('Europe/Paris', new Date())
    const [driving, other] = [driver(server, superDb, max), driver(server, superDb, nina)]
    const set = async (by: typeof driving, perKm: string | null, vehicleKind = 'car') =>
      expect(await by.send('PUT', '/mileage/rates', { vehicleKind, fromDay: today, perKm })).toMatchObject({
        status: 200,
      })
    const car = await driving.addVehicle()
    const flagsOf = async () => (await driving.drive([car, today, 10])).flags[0]
    return { driving, other, set, today, flagsOf }
  }

  test('is told to whoever approves the trip', async () => {
    const { driving, other, set, today, flagsOf } = await managers()
    // The rate of the country.
    expect(await flagsOf()).toEqual([])
    await set(driving, '9')
    expect(await flagsOf()).toEqual(['rate-set-by-driver'])
    // Another person drives by the same rate.
    expect((await other.drive([await other.addVehicle(), today, 10])).flags).toEqual([[]])
    // The same value again changes nothing, and does not hide who set it.
    await set(other, '9')
    expect(await flagsOf()).toEqual(['rate-set-by-driver'])
    await set(other, '0.60')
    expect(await flagsOf()).toEqual([])
    await set(driving, '0.70')
    expect(await flagsOf()).toEqual(['rate-set-by-driver'])
  })

  test('is told too when that person removed the rate that would have paid it', async () => {
    const company = await companyIn(superDb, 'FR')
    const [ada, max] = [await company.person('Ada', ['admin']), await company.person('Max', ['manager'])]
    const [admin, driving] = [driver(server, superDb, ada), driver(server, superDb, max)]
    const today = todayIn('Europe/Paris', new Date())
    const [yesterday, tomorrow] = [-1, 1].map((days) => {
      const day = new Date(`${today}T12:00:00Z`)
      day.setUTCDate(day.getUTCDate() + days)
      return day.toISOString().slice(0, 10)
    }) as [string, string]
    const set = async (fromDay: string, perKm: string, vehicleKind = 'car'): Promise<string> => {
      const { status, body } = await admin.send('PUT', '/mileage/rates', { vehicleKind, fromDay, perKm })
      expect(status).toBe(200)
      return body.id
    }
    const remove = async (by: typeof driving, id: string) =>
      expect(await by.send('DELETE', `/mileage/rates/${id}`)).toMatchObject({ status: 204 })
    const car = await driving.addVehicle()
    const paid = async (day = today) => {
      const { ids, flags } = await driving.drive([car, day, 100])
      return [...(await driving.amountsOf(ids)), flags[0]]
    }

    await set('2026-01-01', '0.90')
    const lower = await set(today, '0.30')
    expect(await paid()).toEqual([3_000, []])
    await remove(driving, lower)
    expect(await paid()).toEqual([9_000, ['rate-set-by-driver']])
    // It would not have paid a trip of the day before.
    expect(await paid(yesterday)).toEqual([9_000, []])
    // Nor does it say anything about whoever else drives.
    const other = driver(server, superDb, await company.person('Nina'))
    expect((await other.drive([await other.addVehicle(), today, 100])).flags).toEqual([[]])

    // An administrator sets it again, and then removes it: this time they chose what is left.
    const again = await set(today, '0.30')
    expect(await paid()).toEqual([3_000, []])
    await remove(admin, again)
    expect(await paid()).toEqual([9_000, []])

    // Another kind of vehicle, and a rate that is still to come, pay nothing of today.
    await remove(driving, await set(today, '0.10', 'moped'))
    await remove(driving, await set(tomorrow, '0.10'))
    expect(await paid()).toEqual([9_000, []])
  })

  test('is told when that person went back to the rate of the country', async () => {
    const { driving, other, set, flagsOf } = await managers()
    await set(other, '0.10')
    expect(await flagsOf()).toEqual([])
    await set(driving, null)
    expect(await flagsOf()).toEqual(['rate-set-by-driver'])
    // Someone else decides the same after them.
    await set(other, '0.10')
    await set(other, null)
    expect(await flagsOf()).toEqual([])
  })

  test('is told when the rate of the country is what is left', async () => {
    const { driving, other, set, today, flagsOf } = await managers()
    await set(other, '0.10')
    expect(await flagsOf()).toEqual([])
    const { body } = await driving.send('GET', '/mileage/rates')
    const [rate] = body.rates
    expect(rate).toMatchObject({ fromDay: today, perKm: '0.10' })
    await driving.send('DELETE', `/mileage/rates/${rate.id}`)
    expect(await flagsOf()).toEqual(['rate-set-by-driver'])
  })

  test('is not told of a trip that another rate pays', async () => {
    const { driving, set, flagsOf } = await managers()
    await set(driving, '9', 'moped')
    expect(await flagsOf()).toEqual([])
  })
})

describe('a trip that returns to draft', () => {
  test('keeps its place when it is submitted again unchanged', async () => {
    const ada = await newDriver()
    const car = await ada.addVehicle()
    const first = await ada.drive([car, '2026-03-02', 4_000])
    const later = await ada.drive([car, '2026-04-02', 2_000])
    await ada.giveBack(first.reportId)
    const [id = ''] = first.ids
    expect(await ada.send('PATCH', `/mileage/${id}`, { version: 1, note: 'To the customer' })).toMatchObject({
      status: 200,
      body: { amount: 254_400, version: 2 },
    })
    // A new trip of the same report comes after both.
    const added = await ada.addTrip(car, '2026-01-02', 1_000, { reportId: first.reportId })
    await ada.submit(first.reportId)
    // 7,000 x 0.357 + 1,395 = 3,894
    expect(await ada.amountsOf([id, ...later.ids, added])).toEqual([254_400, 99_300, 35_700])
    expect(await yearOf(ada.person, 2026)).toEqual([
      { metres: 7_000_000, paid: 389_400, scale: 389_400, difference: 0 },
    ])
  })

  test('is estimated at the place that it keeps, and after the others once it changes', async () => {
    const ada = await newDriver()
    const car = await ada.addVehicle()
    const first = await ada.drive([car, '2026-03-02', 4_000])
    await ada.drive([car, '2026-04-02', 3_000])
    await ada.giveBack(first.reportId)
    const [expenseId = ''] = first.ids
    const estimate = async (more: object = {}) => {
      const driven = { vehicleId: car, spentOn: '2026-03-02', metres: 4_000_000 }
      return (await ada.send('POST', '/mileage/estimate', { expenseId, ...driven, ...more })).body
    }
    expect(await estimate()).toMatchObject({ amount: 254_400, metresBefore: 0, year: null })
    // 7,000 x 0.357 + 1,395 = 3,894, less the 1,350 that the other trip was paid. At that place alone, it is less
    // 3,000 x 0.636 = 1,908.
    const behind = { metresBefore: 3_000_000 }
    expect(await estimate({ spentOn: '2026-03-03' })).toMatchObject({
      ...{ ...behind, amount: 254_400 },
      year: { metres: 7_000_000, scale: 389_400, paid: 135_000, alone: 198_600 },
    })
    // 4,000 x 0.636 = 2,544, less the 1,350.
    expect(await estimate({ metres: 1_000_000 })).toMatchObject({ ...behind, amount: 119_400, year: { alone: 63_600 } })
    await ada.submit(first.reportId)
    expect(await ada.amountsOf([expenseId])).toEqual([254_400])
  })

  test('takes a new place when another trip took its own meanwhile, which does not move', async () => {
    const ada = await newDriver()
    const car = await ada.addVehicle()
    const first = await ada.drive([car, '2026-03-02', 4_000])
    await ada.giveBack(first.reportId)
    const second = await ada.drive([car, '2026-04-02', 4_000])
    const [id = ''] = first.ids
    // 8,000 x 0.357 + 1,395 = 4,251, less 4,000 x 0.636 = 2,544. The draft says it before it is sent.
    expect(await ada.send('PATCH', `/mileage/${id}`, { version: 1, note: 'To the customer' })).toMatchObject({
      status: 200,
      body: { amount: 170_700 },
    })
    await ada.submit(first.reportId)
    expect((await tripOf(id))?.metresBefore).toBe(4_000_000)
    expect((await tripOf(second.ids[0] ?? ''))?.metresBefore).toBe(0)
    expect(await ada.amountsOf([id, ...second.ids])).toEqual([170_700, 254_400])
    expect(await yearOf(ada.person, 2026)).toEqual([
      { metres: 8_000_000, paid: 425_100, scale: 425_100, difference: 0 },
    ])
  })

  test('takes a new place when a trip covers a part of its own', async () => {
    const ada = await newDriver()
    const car = await ada.addVehicle()
    const first = await ada.drive([car, '2026-03-02', 1_000], [car, '2026-03-03', 4_000])
    await ada.giveBack(first.reportId)
    // From 0 to 1,500 km: the place of the first trip, and the start of that of the second.
    await ada.drive([car, '2026-04-02', 1_500])
    await ada.submit(first.reportId)
    const places = await Promise.all(first.ids.map(async (id) => (await tripOf(id))?.metresBefore))
    expect(places).toEqual([1_500_000, 2_500_000])
  })

  test('does not share its place with another one that returned and is sent in the same report', async () => {
    const ada = await newDriver()
    const car = await ada.addVehicle()
    const first = await ada.drive([car, '2026-03-02', 4_000])
    await ada.giveBack(first.reportId)
    const second = await ada.drive([car, '2026-04-02', 4_000])
    await ada.giveBack(second.reportId)
    const [id = ''] = second.ids
    expect(await ada.send('PATCH', `/mileage/${id}`, { version: 1, reportId: first.reportId })).toMatchObject({
      status: 200,
    })
    await ada.submit(first.reportId)
    expect(await ada.amountsOf([...first.ids, id])).toEqual([254_400, 170_700])
  })

  test('takes a new place when it changes, and the later trips keep their amounts', async () => {
    const ada = await newDriver()
    const car = await ada.addVehicle()
    const first = await ada.drive([car, '2026-03-02', 4_000])
    const later = await ada.drive([car, '2026-04-02', 2_000])
    await ada.giveBack(first.reportId)
    const [id = ''] = first.ids
    await ada.send('PATCH', `/mileage/${id}`, { version: 1, metres: 3_000_000 })
    await ada.submit(first.reportId)
    expect((await tripOf(id))?.metresBefore).toBe(2_000_000)
    // 5,000 x 0.636 = 3,180, less the 993 of the later trip.
    expect(await ada.amountsOf([id, ...later.ids])).toEqual([218_700, 99_300])
    expect(await yearOf(ada.person, 2026)).toEqual([
      { metres: 5_000_000, paid: 318_000, scale: 318_000, difference: 0 },
    ])
  })

  test('and disappears leaves the later trips as they are, and a difference in the table', async () => {
    const ada = await newDriver()
    const car = await ada.addVehicle()
    const first = await ada.drive([car, '2026-03-02', 4_000])
    const later = await ada.drive([car, '2026-04-02', 2_000])
    await ada.giveBack(first.reportId)
    await superDb
      .update(expense)
      .set({ reportId: null, withdrawnAt: new Date() })
      .where(eq(expense.id, first.ids[0] ?? ''))
    expect(await ada.amountsOf(later.ids)).toEqual([99_300])
    // 2,000 x 0.636 = 1,272
    expect(await yearOf(ada.person, 2026)).toEqual([
      { metres: 2_000_000, paid: 99_300, scale: 127_200, difference: -27_900 },
    ])
    const [state] = await superDb.select({ state: report.state }).from(report).where(eq(report.id, later.reportId))
    expect(state).toEqual({ state: 'submitted' })
  })
})
