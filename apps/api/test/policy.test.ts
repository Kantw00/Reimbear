import { randomUUID } from 'node:crypto'
import { checkAmounts, type PolicyExpense, type Role } from '@reimbear/core'
import { asc, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { membership } from '../src/db/auth-schema.ts'
import { createDb, type Db } from '../src/db/client.ts'
import {
  category,
  notice,
  personSettings,
  policy,
  policyAmount,
  settingChange,
  team,
} from '../src/db/expense-schema.ts'
import { withCompany } from '../src/db/with-company.ts'
import { policyFor } from '../src/policy/stored.ts'
import { seedCompany, seedMember, seedPerson, seedSession } from './support/identity.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { countEvents } from './support/rows.ts'
import { startTestServer } from './support/server.ts'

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

/** A Swiss company with an administrator, an accountant, a team, and Luc and Camille, who is in the team. */
async function acme() {
  const { id } = await seedCompany(superDb, { locale: 'en' })
  const person = async (roles: Role[]) => {
    const { id: userId } = await seedPerson(superDb, { email: `${randomUUID()}@acme.test`, secondFactor: true })
    await seedMember(superDb, id, userId, roles)
    const { cookie } = await seedSession(superDb, userId, 'password+totp')
    const send = async (method: string, url: string, body?: object) => {
      const answer = await server.call(method, `/api${url}`, { cookie, company: id, body })
      return { status: answer.statusCode, body: answer.body === '' ? null : answer.json() }
    }
    return { userId, send, policy: async () => (await send('GET', '/policy')).body }
  }
  const [anna, alan, luc, camille] = [
    ...[await person(['admin']), await person(['accountant'])],
    ...[await person(['employee']), await person(['employee'])],
  ] as const
  const { categories } = (await anna.send('GET', '/categories')).body
  const teamId = randomUUID()
  await superDb.insert(team).values({ id: teamId, companyId: id, name: 'Management' })
  await superDb.insert(personSettings).values({ companyId: id, userId: camille.userId, teamId })
  return {
    ...{ id, anna, alan, luc, camille, teamId },
    categoryOf: (name: string): string => categories.find((each: { name: string }) => each.name === name).id,
    changes: () =>
      superDb.select().from(settingChange).where(eq(settingChange.companyId, id)).orderBy(asc(settingChange.at)),
    /** How many times the others were told that a rule that blocks has changed. */
    told: async () => superDb.$count(notice, eq(notice.companyId, id)),
    policyFor: (userId: string) => withCompany(server.deps.db, id, (tx) => policyFor(tx, { companyId: id, userId })),
  }
}

const everywhere = { country: null, breakfast: 2_000, lunch: 3_000, dinner: 4_500, day: 8_000 }
const portugal = { country: 'PT', breakfast: 1_000, lunch: 2_000, dinner: 3_500, day: null }
const GENEVA = { country: 'CH', city: 'Geneva', cityId: 2660646 }

/** The whole policy as an administrator writes it. */
const sheet = (limits: object[] = []) => ({
  version: 0,
  meals: { level: 'warn', amounts: [everywhere, portugal] },
  guests: { level: 'warn', amount: 8_000 },
  hotels: { level: 'warn' },
  hotelBooking: { level: null, days: 14 },
  shortFlight: { level: 'inform', days: 7, travelClass: 'economy' },
  longFlight: { level: 'inform', days: 30, travelClass: 'premium-economy' },
  longFlightFromKm: 3_500,
  city: GENEVA,
  train: { level: 'inform', travelClass: 'second' },
  limits,
  receipt: { level: 'warn', above: 2_000 },
  delay: { level: 'inform', days: 60 },
  duplicate: { level: 'warn' },
  neverPaid: ['Fines', 'The minibar'],
  words: 'Take the train when it needs less than four hours.\nSecond class.',
})
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich' }).format(new Date())

describe('the sheet', () => {
  test('of a company without a policy shows the rules that are in force, and says that nothing is set', async () => {
    const { luc, anna } = await acme()
    const read = await luc.policy()
    expect(read).toMatchObject({
      ...{ isSet: false, changedOn: null, currency: 'CHF', team: null, categories: [] },
      nights: { elsewhere: null, places: 0 },
      rules: {
        ...{ hotels: { level: null }, longFlightFromKm: 3_500, limits: [], neverPaid: [], words: null, city: null },
        ...{ receipt: { level: 'warn', above: 0 }, delay: { level: 'warn', days: 90 }, duplicate: { level: 'warn' } },
      },
    })
    expect(read).not.toHaveProperty('version')
    expect(read).not.toHaveProperty('teams')
    expect(await anna.policy()).toMatchObject({ version: 0, teams: [{ name: 'Management', exceptions: [] }] })
  })

  test('is saved whole and read by everybody, who see nothing of what is off', async () => {
    const { anna, luc, alan, categoryOf } = await acme()
    const [taxi, phone] = [categoryOf('Taxi and public transport'), categoryOf('Software and phone')]
    const limits = [
      { categoryId: phone, unit: 'month', amount: 5_000, level: null },
      { categoryId: taxi, unit: 'expense', amount: 5_000, level: 'warn' },
    ]
    const { version: _, ...written } = sheet([...limits].reverse())
    const saved = await anna.send('PUT', '/policy', sheet(limits))
    expect(saved).toMatchObject({ status: 200, body: { isSet: true, version: 1, changedOn: today, rules: written } })
    expect(saved.body.rules).toEqual(written)
    expect(await anna.policy()).toEqual(saved.body)

    const read = await luc.policy()
    expect(read).toMatchObject({ isSet: true, changedOn: today, team: null })
    expect(read.rules).toEqual({ ...written, hotelBooking: { level: null, days: null }, limits: [limits[1]] })
    expect(read.categories).toEqual([{ id: taxi, name: 'Taxi and public transport', archived: false }])
    expect(await alan.send('PUT', '/policy', sheet())).toEqual({ status: 403, body: { code: 'FORBIDDEN' } })
  })

  test('writes what warns or blocks where older clients read it, and only that', async () => {
    const { anna, categoryOf } = await acme()
    const [taxi, fuel] = [categoryOf('Taxi and public transport'), categoryOf('Fuel')]
    const rules = async () => (await anna.send('GET', '/rules')).body.rules as Record<string, unknown>[]
    const before = await rules()
    const limits = [
      { categoryId: taxi, unit: 'expense', amount: 5_000, level: 'block' },
      { categoryId: fuel, unit: 'expense', amount: 9_000, level: 'inform' },
      { categoryId: fuel, unit: 'year', amount: 90_000, level: 'block' },
    ]
    expect((await anna.send('PUT', '/policy', sheet(limits))).status).toBe(200)
    const after = await rules()
    const idOf = (list: typeof before, kind: string) => list.find((rule) => rule.kind === kind)?.id
    expect(after).toHaveLength(3)
    expect(after).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'limit', categoryId: taxi, amount: 5_000, level: 'block' }),
        // The same rule as before, with another amount.
        expect.objectContaining({ id: idOf(before, 'receipt-required'), amount: 2_000 }),
        expect.objectContaining({ id: idOf(before, 'duplicate'), level: 'warn' }),
      ]),
    )
    // The delay informs now, which that list cannot say. It comes back when it warns again.
    const next = { ...sheet(limits), version: 1, delay: { level: 'warn', days: 60 }, duplicate: { level: null } }
    expect((await anna.send('PUT', '/policy', next)).body.rules.delay).toEqual({ level: 'warn', days: 60 })
    expect((await rules()).map(({ kind }) => kind).sort()).toEqual(['limit', 'max-delay', 'receipt-required'])
  })

  test('follows a rule that is changed without it', async () => {
    const { anna, categoryOf, teamId, changes } = await acme()
    const taxi = categoryOf('Taxi and public transport')
    const limits = [{ categoryId: taxi, unit: 'expense', amount: 5_000, level: 'inform' }]
    await anna.send('PUT', '/policy', sheet(limits))
    const ofTeam = { teamId, subject: 'limit', categoryId: taxi, unit: 'expense', amount: 9_000 }
    expect((await anna.send('POST', '/policy/exceptions', { ...ofTeam, id: randomUUID() })).status).toBe(201)

    const id = randomUUID()
    await anna.send('POST', '/rules', { id, kind: 'limit', categoryId: taxi, amount: 7_000, level: 'warn' })
    await anna.send('POST', '/rules', { id: randomUUID(), kind: 'max-delay', days: 30, level: 'block' })
    const read = await anna.policy()
    expect(read).toMatchObject({ version: 3, rules: { delay: { level: 'block', days: 30 } } })
    expect(read.rules.limits).toEqual([{ ...limits[0], amount: 7_000, level: 'warn' }])
    expect(await superDb.$count(policyAmount, sql`${policyAmount.categoryId} = ${taxi} and team_id is null`)).toBe(0)
    // Whoever still sees the sheet of before cannot undo it.
    const late = { ...sheet(limits), version: 1 }
    expect(await anna.send('PUT', '/policy', late)).toEqual({ status: 409, body: { code: 'CHANGED_MEANWHILE' } })
    expect((await anna.send('PATCH', `/rules/${id}`, { amount: 8_000 })).status).toBe(200)
    expect(await anna.policy()).toMatchObject({ version: 4, teams: [{ exceptions: [{ amount: 9_000 }] }] })
    expect((await anna.send('DELETE', `/rules/${id}`)).status).toBe(204)
    expect(await anna.policy()).toMatchObject({ version: 5, rules: { limits: [] }, teams: [{ exceptions: [] }] })
    // What went with the change is in its entry. That of an added rule still says that the rule was not there before.
    const entries = (await changes()).slice(2)
    expect(entries.map(({ before }) => before === null)).toEqual([true, true, false, false])
    expect(entries).toMatchObject([
      { after: { kind: 'limit', amount: 7_000, level: 'warn', replaced: { amount: 5_000, level: 'inform' } } },
      { after: { kind: 'max-delay', days: 30, level: 'block', replaced: { days: 60, level: 'inform' } } },
      { before: { amount: 7_000 }, after: { amount: 8_000 } },
      { before: { amount: 8_000, exceptions: [{ teamId, amount: 9_000, unit: 'expense' }] }, after: null },
    ])
    // Nothing else goes, and then nothing is said.
    const last = { id: randomUUID(), kind: 'limit', categoryId: taxi, amount: 1_000, level: 'warn' }
    expect((await anna.send('POST', '/rules', last)).status).toBe(201)
    expect((await anna.send('DELETE', `/rules/${last.id}`)).status).toBe(204)
    const [added, removed] = (await changes()).slice(6)
    expect(added?.after).not.toHaveProperty('replaced')
    expect(removed?.before).not.toHaveProperty('exceptions')
  })

  test('that is the first one does not undo a rule that somebody else changed meanwhile', async () => {
    const { anna, alan, luc, id, categoryOf, policyFor } = await acme()
    await superDb
      .update(membership)
      .set({ roles: ['admin'] })
      .where(eq(membership.userId, alan.userId))
    const changedMeanwhile = { status: 409, body: { code: 'CHANGED_MEANWHILE' } }
    const { rules, version } = await anna.policy()
    expect(version).toBe(0)
    const taxi = { kind: 'limit', categoryId: categoryOf('Taxi and public transport'), amount: 7_000, level: 'block' }
    const [rule, block] = [randomUUID(), { level: 'block', days: 30 }]
    expect((await alan.send('POST', '/rules', { id: rule, ...taxi })).status).toBe(201)
    expect(await anna.send('PUT', '/policy', { ...rules, version, words: 'Ask first.' })).toEqual(changedMeanwhile)
    expect((await alan.send('GET', '/rules')).body.rules).toContainEqual(expect.objectContaining({ id: rule }))

    // There is still no policy, only something to compare with.
    const second = await anna.policy()
    expect(second).toMatchObject({ isSet: false, changedOn: null, version: 1 })
    expect(await luc.policy()).toMatchObject({ isSet: false, changedOn: null })
    expect(await policyFor(luc.userId)).toBeNull()
    const delay = (await alan.send('GET', '/rules')).body.rules.find(
      (each: { kind: string }) => each.kind === 'max-delay',
    )
    expect((await alan.send('PATCH', `/rules/${delay.id}`, block)).status).toBe(200)
    expect(await anna.send('PUT', '/policy', { ...second.rules, version: 1 })).toEqual(changedMeanwhile)
    expect((await alan.send('DELETE', `/rules/${rule}`)).status).toBe(204)

    const third = await anna.policy()
    expect(third).toMatchObject({ isSet: false, version: 3, rules: { limits: [], delay: block } })
    const saved = await anna.send('PUT', '/policy', { ...third.rules, version: 3 })
    expect(saved).toMatchObject({ status: 200, body: { isSet: true, changedOn: today, version: 4 } })
    expect(await superDb.$count(policy, eq(policy.companyId, id))).toBe(1)
  })

  test('of two administrators, the second does not undo what the first one wrote', async () => {
    const { anna, id } = await acme()
    const statuses = async (...bodies: object[]) =>
      (await Promise.all(bodies.map((body) => anna.send('PUT', '/policy', body)))).map(({ status }) => status).sort()
    const other = { ...sheet(), words: 'Ask first.' }
    expect(await statuses(sheet(), other)).toEqual([200, 409])
    const { rules } = await anna.policy()
    // An answer that was lost is asked for again, and is no other change.
    expect(await statuses({ ...rules, version: 0 })).toEqual([200])
    expect(await anna.policy()).toMatchObject({ version: 1 })
    expect(await countEvents(superDb, id, 'settings.changed')).toBe(1)
  })

  test('is one entry in the history, which says what changed from what to what', async () => {
    const { anna, changes, categoryOf } = await acme()
    const limits = [{ categoryId: categoryOf('Fuel'), unit: 'year', amount: 90_000, level: 'warn' }]
    await anna.send('PUT', '/policy', sheet(limits))
    await anna.send('PUT', '/policy', { ...sheet(), version: 1, guests: { level: 'inform', amount: 9_000 } })
    const [first, second, ...others] = await changes()
    expect(others).toEqual([])
    expect(first).toMatchObject({
      ...{ area: 'rule', actorId: anna.userId, targetId: null },
      before: { policy: false, receipt: { level: 'warn', above: 0 }, words: null },
      after: { policy: true, receipt: { level: 'warn', above: 2_000 }, limits },
    })
    expect([second?.before, second?.after]).toEqual([
      { guests: { level: 'warn', amount: 8_000 }, limits },
      { guests: { level: 'inform', amount: 9_000 }, limits: [] },
    ])
  })

  test('tells the others when what blocks changes, and of nothing else', async () => {
    const { anna, told } = await acme()
    const steps: [object, number][] = [
      [{}, 0],
      [{ meals: { level: 'block', amounts: [everywhere] } }, 1],
      [{ meals: { level: 'block', amounts: [everywhere] }, words: null }, 1],
      [{ meals: { level: 'block', amounts: [{ ...everywhere, day: 9_000 }] } }, 2],
      [{}, 3],
    ]
    for (const [version, [change, count]] of steps.entries()) {
      expect((await anna.send('PUT', '/policy', { ...sheet(), ...change, version })).status).toBe(200)
      expect(await told(), JSON.stringify(change)).toBe(count)
    }
  })

  test('refuses what is not known or not complete, by its name, and then changes nothing', async () => {
    const { anna, id, categoryOf } = await acme()
    const stranger = randomUUID()
    const fuel = { categoryId: categoryOf('Fuel'), unit: 'year', amount: 1, level: 'warn' }
    const [archived] = [categoryOf('Parking and tolls')]
    await superDb.update(category).set({ archivedAt: new Date() }).where(eq(category.id, archived))
    const meals = (...amounts: object[]) => ({ meals: { level: 'warn', amounts } })
    const none = { breakfast: null, lunch: null, dinner: null, day: null }
    const cases: [object, number, string, (readonly string[])?][] = [
      [{ limits: [{ ...fuel, categoryId: stranger }] }, 422, 'UNKNOWN_CATEGORY', [stranger]],
      [{ limits: [{ ...fuel, categoryId: archived }] }, 422, 'UNKNOWN_CATEGORY', [archived]],
      [{ limits: [fuel, { ...fuel, amount: 2 }] }, 422, 'LIMIT_TWICE', [fuel.categoryId]],
      [meals(everywhere, { ...portugal, country: 'QQ' }), 422, 'UNKNOWN_COUNTRY', ['QQ']],
      [{ city: { ...GENEVA, country: 'ZZ' } }, 422, 'UNKNOWN_COUNTRY', ['ZZ']],
      [
        {
          ...meals({ country: null, ...none }),
          ...{ guests: { level: 'warn', amount: null }, receipt: { level: 'warn', above: null } },
          longFlight: { level: 'warn', days: null, travelClass: 'first' },
        },
        ...([422, 'RULE_INCOMPLETE', ['meals', 'guests', 'longFlight', 'receipt']] as const),
      ],
      [meals(everywhere, portugal, portugal), 422, 'PLACE_TWICE', ['PT']],
      [meals(everywhere, everywhere), 422, 'PLACE_TWICE', ['everywhere']],
      [{ city: { ...GENEVA, city: '--' } }, 422, 'PLACE_INVALID', ['--']],
      [{ guests: { level: 'warn', amount: -1 } }, 422, 'AMOUNT_INVALID', ['guests']],
      [{ guests: { level: 'warn', amount: 10.5 } }, 422, 'AMOUNT_INVALID', ['guests']],
      [
        {
          ...meals({ ...everywhere, day: -1 }, { ...portugal, lunch: 0.5 }),
          ...{ receipt: { level: null, above: 10_000_000_000_001 }, limits: [{ ...fuel, amount: -5 }] },
        },
        ...([422, 'AMOUNT_INVALID', ['meals', 'PT', fuel.categoryId, 'receipt']] as const),
      ],
      // A limit is its amount, so it needs one also when it is off.
      [{ limits: [{ ...fuel, level: null, amount: null }] }, 422, 'AMOUNT_INVALID', [fuel.categoryId]],
      [{ limits: [{ ...fuel, amount: null }] }, 422, 'RULE_INCOMPLETE', [fuel.categoryId]],
      [{ guests: { level: 'warn', amount: '80' } }, 400, 'INVALID_REQUEST'],
      [{ longFlight: { level: 'block', days: 30, travelClass: null } }, 400, 'INVALID_REQUEST'],
      [{ train: { level: 'warn', travelClass: 'second' } }, 400, 'INVALID_REQUEST'],
      [{ neverPaid: ['  '] }, 400, 'INVALID_REQUEST'],
      [{ words: 'A\u0000B' }, 400, 'INVALID_REQUEST'],
      [{ extra: 1 }, 400, 'INVALID_REQUEST'],
      [{ version: 1 }, 409, 'CHANGED_MEANWHILE'],
    ]
    for (const [change, status, code, what] of cases) {
      const answer = await anna.send('PUT', '/policy', { ...sheet(), ...change })
      expect(answer, JSON.stringify(change)).toEqual({ status, body: what ? { code, what } : { code } })
    }
    expect(await superDb.$count(policy, eq(policy.companyId, id))).toBe(0)
  })

  test('leaves out a country without any amount', async () => {
    const { anna } = await acme()
    const japan = { country: 'JP', breakfast: null, lunch: null, dinner: null, day: null }
    const meals = { level: 'warn', amounts: [everywhere, japan, portugal] }
    const saved = await anna.send('PUT', '/policy', { ...sheet(), meals })
    expect(saved.body.rules.meals.amounts).toEqual([everywhere, portugal])
  })

  test('keeps the limit of a category that is archived, which the employees read no more', async () => {
    const { anna, luc, categoryOf } = await acme()
    const fuel = categoryOf('Fuel')
    const limits = [{ categoryId: fuel, unit: 'year', amount: 90_000, level: 'warn' }]
    await anna.send('PUT', '/policy', sheet(limits))
    await anna.send('PATCH', `/categories/${fuel}`, { archived: true })
    expect((await luc.policy()).rules.limits).toEqual([])
    expect((await anna.policy()).categories).toEqual([{ id: fuel, name: 'Fuel', archived: true }])
    const next = { ...sheet(limits), version: 1, words: null }
    expect((await anna.send('PUT', '/policy', next)).body.rules.limits).toEqual(limits)
  })
})

describe('the hotel nights', () => {
  const zurich = { country: 'CH', city: 'Zurich', cityId: null, amount: 22_000 }
  const elsewhere = { country: null, city: null, cityId: null, amount: 18_000 }

  test('are listed, added, changed and removed, one by one', async () => {
    const { anna, luc, alan, changes } = await acme()
    await anna.send('PUT', '/policy', sheet())
    const [id, other] = [randomUUID(), randomUUID()]
    const url = `/policy/places/${id}`
    expect(await anna.send('POST', '/policy/places', { id, ...zurich })).toEqual({ status: 201, body: { id } })
    // The answer was lost, and the request is sent again.
    expect((await anna.send('POST', '/policy/places', { id, ...zurich })).status).toBe(200)
    expect((await anna.send('POST', '/policy/places', { id: other, ...elsewhere })).status).toBe(201)
    expect(await luc.send('GET', '/policy/places')).toEqual({
      status: 200,
      body: {
        currency: 'CHF',
        places: [
          { id: other, ...elsewhere },
          { id, ...zurich },
        ],
      },
    })
    expect((await luc.policy()).nights).toEqual({ elsewhere: 18_000, places: 1 })

    const same = { id: randomUUID(), ...zurich, city: ' ZÜRICH' }
    expect((await anna.send('POST', '/policy/places', same)).body).toEqual({ code: 'PLACE_EXISTS' })
    const unknown = { id: randomUUID(), ...zurich, country: 'QQ' }
    expect((await anna.send('POST', '/policy/places', unknown)).body).toEqual({ code: 'UNKNOWN_COUNTRY', what: ['QQ'] })
    const kosovo = { id: randomUUID(), ...elsewhere, country: 'XK' }
    expect((await anna.send('POST', '/policy/places', kosovo)).status).toBe(201)
    for (const wrong of [{ country: null }, { city: '--' }, { city: null, cityId: 5 }, { amount: 0.5 }]) {
      const body = { id: randomUUID(), ...zurich, ...wrong }
      expect((await anna.send('POST', '/policy/places', body)).status, JSON.stringify(wrong)).toBe(400)
    }

    const change = { amount: 24_000, expectedAmount: 22_000 }
    expect(await anna.send('PATCH', url, change)).toEqual({ status: 200, body: { id, ...zurich, amount: 24_000 } })
    expect((await anna.send('PATCH', url, change)).status).toBe(200)
    expect((await anna.send('PATCH', url, { ...change, amount: 1 })).body).toEqual({ code: 'CHANGED_MEANWHILE' })
    expect((await anna.send('DELETE', `${url}?expectedAmount=22000`)).body).toEqual({ code: 'CHANGED_MEANWHILE' })
    expect((await anna.send('DELETE', `${url}?expectedAmount=24000`)).status).toBe(204)
    expect((await anna.send('DELETE', url)).body).toEqual({ code: 'NOT_FOUND' })
    expect((await anna.send('PATCH', url, { amount: 1 })).body).toEqual({ code: 'NOT_FOUND' })
    for (const [method, address] of [
      ...[['POST', '/policy/places'] as const, ['PUT', '/policy/places'] as const],
      ...[['PATCH', url] as const, ['DELETE', url] as const],
    ]) {
      expect((await alan.send(method, address, {})).status, method).toBe(403)
    }
    const history = (await changes()).filter(({ targetId }) => targetId === id)
    expect(history).toMatchObject([
      { area: 'rule', before: null, after: { subject: 'night', city: 'Zurich', amount: 22_000 } },
      { before: { amount: 22_000 }, after: { amount: 24_000 } },
      { before: { amount: 24_000 }, after: null },
    ])
  })

  test('are not read by the employees while the rule is off', async () => {
    const { anna, luc } = await acme()
    await anna.send('PUT', '/policy', { ...sheet(), hotels: { level: null } })
    await anna.send('POST', '/policy/places', { id: randomUUID(), ...elsewhere })
    expect((await luc.send('GET', '/policy/places')).body.places).toEqual([])
    expect((await luc.policy()).nights).toEqual({ elsewhere: null, places: 0 })
    expect((await anna.policy()).nights).toEqual({ elsewhere: 18_000, places: 0 })
  })

  test('come as a whole list, which adds what is new and replaces only when it is asked to', async () => {
    const { anna, luc, changes, told } = await acme()
    await anna.send('PUT', '/policy', { ...sheet(), hotels: { level: 'block' } })
    const before = await told()
    const take = (mode: string, places: object[]) => anna.send('PUT', '/policy/places', { mode, places })
    const geneva = { ...GENEVA, amount: 23_000 }
    expect((await take('add', [zurich, geneva, elsewhere])).body).toEqual({ added: 3, changed: 0, unchanged: 0 })
    // Geneva is the same city in French, by its number.
    const next = [
      { ...zurich, amount: 25_000 },
      { ...geneva, city: 'Genève' },
      { country: 'PT', city: null, cityId: null, amount: 16_000 },
    ]
    expect((await take('add', next)).body).toEqual({ added: 1, changed: 0, unchanged: 2 })
    expect((await take('replace', next)).body).toEqual({ added: 0, changed: 1, unchanged: 2 })
    expect((await take('replace', next)).body).toEqual({ added: 0, changed: 0, unchanged: 3 })
    const { places } = (await luc.send('GET', '/policy/places')).body
    const amounts = places.map(({ city, country, amount }: Record<string, unknown>) => [city ?? country, amount])
    expect(amounts).toEqual([
      ...[
        [null, 18_000],
        ['Geneva', 23_000],
        ['Zurich', 25_000],
        ['PT', 16_000],
      ],
    ])
    expect((await changes()).slice(1)).toMatchObject([
      { targetId: null, before: { places: [] }, after: { places: [{}, {}, {}] } },
      { before: { places: [] }, after: { places: [{ country: 'PT' }] } },
      { before: { places: [{ city: 'Zurich', amount: 22_000 }] }, after: { places: [{ amount: 25_000 }] } },
    ])
    expect((await told()) - before).toBe(3)

    const twice = [zurich, { ...zurich, city: 'Zürich' }]
    expect(await take('replace', twice)).toEqual({ status: 422, body: { code: 'PLACE_TWICE', what: ['Zürich'] } })
    const unknown = await take('add', [{ ...zurich, country: 'QQ' }])
    expect(unknown).toEqual({ status: 422, body: { code: 'UNKNOWN_COUNTRY', what: ['QQ'] } })
    expect((await take('add', [])).status).toBe(400)
  })

  test('are refused as a list with the names of the lines that are wrong', async () => {
    const { anna, id } = await acme()
    const cases: [object[], string, readonly string[]][] = [
      [
        [zurich, { ...zurich, city: '--' }, { ...zurich, city: `B${'a'.repeat(100)}` }],
        'PLACE_INVALID',
        ['--', 'long'],
      ],
      [[{ ...zurich, country: null }], 'PLACE_INVALID', ['Zurich']],
      [[{ ...zurich, city: ' ' }], 'PLACE_INVALID', ['CH']],
      [
        [
          zurich,
          { ...zurich, city: 'Basel', amount: -5 },
          { ...elsewhere, amount: 0.5 },
          { ...elsewhere, country: 'PT', amount: 1e14 },
        ],
        ...(['AMOUNT_INVALID', ['Basel', 'everywhere', 'PT']] as const),
      ],
      [
        [
          { ...zurich, country: 'Schweiz' },
          { ...zurich, country: 'ch' },
        ],
        'UNKNOWN_COUNTRY',
        ['Schweiz', 'ch'],
      ],
      [[elsewhere, elsewhere], 'PLACE_TWICE', ['everywhere']],
    ]
    for (const [places, code, what] of cases) {
      const named = what.map((name) => (name === 'long' ? `B${'a'.repeat(99)}` : name))
      const refused = { status: 422, body: { code, what: named } }
      expect(await anna.send('PUT', '/policy/places', { mode: 'add', places }), code).toEqual(refused)
    }
    expect(await superDb.$count(policyAmount, eq(policyAmount.companyId, id))).toBe(0)
  })

  test('of two cities of one name take the place of one that was typed only once', async () => {
    const springfield = (cityId: number | null, amount: number) => ({
      country: 'US',
      city: 'Springfield',
      cityId,
      amount,
    })
    const both = [springfield(1, 20_000), springfield(2, 30_000)]
    for (const [mode, first, typed] of [
      ['add', { added: 1, changed: 0, unchanged: 1 }, 10_000],
      ['replace', { added: 1, changed: 1, unchanged: 0 }, 20_000],
    ] as const) {
      const { anna } = await acme()
      const take = (places: object[]) => anna.send('PUT', '/policy/places', { mode, places })
      expect((await take([springfield(null, 10_000)])).body).toEqual({ added: 1, changed: 0, unchanged: 0 })
      expect(await take(both), mode).toEqual({ status: 200, body: first })
      const { places } = (await anna.send('GET', '/policy/places')).body
      const amounts = places.map(({ cityId, amount }: Record<string, unknown>) => [cityId, amount])
      expect(amounts, mode).toEqual(
        expect.arrayContaining([
          [null, typed],
          [2, 30_000],
        ]),
      )
      expect(amounts).toHaveLength(2)
      // The same list again finds each of them, in whichever order.
      expect((await take([...both].reverse())).body, mode).toEqual({ added: 0, changed: 0, unchanged: 2 })
    }
  })

  test('give each line of a list its own place, also when a name leads to one that a number means', async () => {
    const { anna } = await acme()
    const place = (city: string, cityId: number | null, amount: number) => ({ country: 'US', city, cityId, amount })
    const take = (places: object[]) => anna.send('PUT', '/policy/places', { mode: 'replace', places })
    await take([place('Springfield', 1, 10_000)])
    const list = [place('Springfield', null, 20_000), place('Springfield, Illinois', 1, 30_000)]
    expect(await take(list)).toEqual({ status: 200, body: { added: 1, changed: 1, unchanged: 0 } })
    expect((await take(list)).body).toEqual({ added: 0, changed: 0, unchanged: 2 })
  })

  test('are 2,000 at most, in a list and in all', { timeout: 60_000 }, async () => {
    const { anna, changes } = await acme()
    const cities = (count: number, start = 0) =>
      Array.from({ length: count }, (_, index) => ({
        ...{ country: 'FR', city: `City ${start + index}`, cityId: start + index + 1, amount: 10_000 + index },
      }))
    const take = (mode: string, places: object[]) => anna.send('PUT', '/policy/places', { mode, places })
    expect((await take('add', cities(2_001))).status).toBe(400)
    expect((await take('add', cities(2_000))).body).toEqual({ added: 2_000, changed: 0, unchanged: 0 })
    expect((await take('add', cities(1, 5_000))).body).toEqual({ code: 'LIMIT_REACHED' })
    const one = { id: randomUUID(), ...zurich }
    expect((await anna.send('POST', '/policy/places', one)).body).toEqual({ code: 'LIMIT_REACHED' })
    const dearer = cities(2_000).map((place) => ({ ...place, amount: place.amount + 1 }))
    expect((await take('replace', dearer)).body).toEqual({ added: 0, changed: 2_000, unchanged: 0 })
    expect(await changes()).toHaveLength(2)
  })
})

describe('what a team has in place of a rule', () => {
  test('is read by its people and by whoever writes the policy, and by nobody else', async () => {
    const { anna, luc, camille, teamId, categoryOf } = await acme()
    const fuel = categoryOf('Fuel')
    await anna.send('PUT', '/policy', sheet([{ categoryId: fuel, unit: 'year', amount: 90_000, level: 'warn' }]))
    const add = async (exception: object) => {
      const id = randomUUID()
      const { status, body } = await anna.send('POST', '/policy/exceptions', { id, teamId, ...exception })
      return status === 201 ? id : [status, body]
    }
    const night = await add({ subject: 'night', ...GENEVA, amount: 38_000 })
    const flight = await add({ subject: 'long-flight', travelClass: 'business' })
    const others = [
      { subject: 'dinner', amount: 6_000 },
      { subject: 'day', country: 'PT', amount: 9_000 },
      { subject: 'guests', amount: 12_000 },
      { subject: 'limit', categoryId: fuel, unit: 'year', amount: 99_000 },
    ]
    for (const exception of others) expect(await add(exception)).toEqual(expect.any(String))

    // One answer for each rule.
    const taken = [409, { code: 'EXCEPTION_EXISTS' }]
    expect(await add({ subject: 'night', ...GENEVA, city: 'Genève', amount: 1 })).toEqual(taken)
    for (const exception of others) expect(await add({ ...exception, amount: 1 })).toEqual(taken)
    expect(await add({ subject: 'long-flight', travelClass: 'first' })).toEqual(taken)

    const mine = (await camille.policy()).team
    expect(mine).toMatchObject({ id: teamId, name: 'Management' })
    expect(mine.exceptions).toHaveLength(6)
    const nothing = { country: null, city: null, cityId: null, categoryId: null, unit: null }
    expect(mine.exceptions[0]).toEqual({
      ...{ ...nothing, ...GENEVA, id: night, teamId, subject: 'night', amount: 38_000, travelClass: null },
    })
    expect(mine.exceptions[1]).toEqual({
      ...{ ...nothing, id: flight, teamId, subject: 'long-flight', amount: null, travelClass: 'business' },
    })
    expect((await anna.policy()).teams).toEqual([mine])
    const lucs = await luc.policy()
    expect(lucs.team).toBeNull()
    expect(JSON.stringify(lucs)).not.toContain('38000')
  })

  test('is refused where the team, the country or the limit is not known, or something does not belong', async () => {
    const { anna, luc, teamId, categoryOf, id: companyId } = await acme()
    const send = async (exception: object) =>
      (await anna.send('POST', '/policy/exceptions', { id: randomUUID(), teamId, ...exception })).body
    const stranger = randomUUID()
    expect(await send({ teamId: stranger, subject: 'dinner', amount: 1 })).toEqual({
      ...{ code: 'UNKNOWN_TEAM', what: [stranger] },
    })
    const archived = randomUUID()
    await superDb.insert(team).values({ id: archived, companyId, name: 'Gone', archivedAt: new Date() })
    expect(await send({ teamId: archived, subject: 'dinner', amount: 1 })).toMatchObject({ code: 'UNKNOWN_TEAM' })
    expect(await send({ subject: 'dinner', country: 'QQ', amount: 1 })).toEqual({
      ...{ code: 'UNKNOWN_COUNTRY', what: ['QQ'] },
    })
    const fuel = categoryOf('Fuel')
    const limit = { subject: 'limit', categoryId: fuel, unit: 'year', amount: 1 }
    expect(await send(limit)).toEqual({ code: 'UNKNOWN_LIMIT', what: [fuel] })
    await anna.send('PUT', '/policy', sheet([{ categoryId: fuel, unit: 'year', amount: 90_000, level: 'warn' }]))
    await anna.send('PATCH', `/categories/${fuel}`, { archived: true })
    expect(await send(limit)).toEqual({ code: 'UNKNOWN_CATEGORY', what: [fuel] })
    const invalid = { code: 'INVALID_REQUEST' }
    expect(await send({ subject: 'dinner' })).toEqual(invalid)
    expect(await send({ subject: 'dinner', travelClass: 'first', amount: 1 })).toEqual(invalid)
    expect(await send({ subject: 'long-flight', travelClass: 'first', amount: 1 })).toEqual(invalid)
    expect(await send({ subject: 'guests', country: 'CH', amount: 1 })).toEqual(invalid)
    const own = { id: randomUUID(), teamId, subject: 'dinner', amount: 900_000 }
    expect((await luc.send('POST', '/policy/exceptions', own)).status).toBe(403)
  })

  test('is changed and removed, and goes with the limit that it stands in for', async () => {
    const { anna, luc, teamId, categoryOf, changes, told } = await acme()
    const limits = [{ categoryId: categoryOf('Fuel'), unit: 'year', amount: 90_000, level: 'block' }]
    await anna.send('PUT', '/policy', sheet(limits))
    const [limit, flight] = [randomUUID(), randomUUID()]
    const ofLimit = { teamId, subject: 'limit', categoryId: categoryOf('Fuel'), unit: 'year', amount: 99_000 }
    const before = await told()
    await anna.send('POST', '/policy/exceptions', { id: limit, ...ofLimit })
    expect((await anna.send('POST', '/policy/exceptions', { id: limit, ...ofLimit })).status).toBe(200)
    // The limit blocks, and the flight does not.
    expect((await told()) - before).toBe(1)
    await anna.send('POST', '/policy/exceptions', { id: flight, teamId, subject: 'long-flight', travelClass: 'first' })
    expect((await told()) - before).toBe(1)

    const url = `/policy/exceptions/${flight}`
    const change = { travelClass: 'business', expectedClass: 'first' }
    expect(await anna.send('PATCH', url, change)).toMatchObject({ status: 200, body: { travelClass: 'business' } })
    expect((await anna.send('PATCH', url, change)).status).toBe(200)
    const late = { travelClass: 'economy', expectedClass: 'first' }
    expect((await anna.send('PATCH', url, late)).body).toEqual({ code: 'CHANGED_MEANWHILE' })
    expect((await anna.send('PATCH', url, { amount: 5 })).body).toEqual({ code: 'INVALID_REQUEST' })
    expect((await luc.send('PATCH', url, change)).status).toBe(403)
    expect((await anna.send('DELETE', `${url}?expectedClass=first`)).body).toEqual({ code: 'CHANGED_MEANWHILE' })
    expect((await anna.send('DELETE', url)).status).toBe(204)
    expect((await anna.send('DELETE', url)).body).toEqual({ code: 'NOT_FOUND' })

    expect((await anna.send('PUT', '/policy', { ...sheet(), version: 1 })).body.teams[0].exceptions).toEqual([])
    const last = (await changes()).at(-1)
    expect(last?.before).toMatchObject({ limits, exceptions: [{ id: limit, amount: 99_000 }] })
    expect(last?.after).toEqual({ limits: [], exceptions: [] })
  })
})

describe('the policy of a person, as an expense is judged by it', () => {
  const dinner: PolicyExpense = {
    ...{ id: 'dinner', subject: 'meal', category: null, spentOn: '2026-12-09', country: 'CH', companyAmount: 5_000 },
    ...{ meal: 'dinner', people: 1, nights: null, city: null, cityId: null },
  }

  test('has the amounts of their team in it', async () => {
    const { anna, luc, camille, teamId, categoryOf, policyFor } = await acme()
    expect(await policyFor(luc.userId)).toBeNull()
    const taxi = categoryOf('Taxi and public transport')
    await anna.send('PUT', '/policy', sheet([{ categoryId: taxi, unit: 'expense', amount: 5_000, level: 'warn' }]))
    const exceptions = [
      { subject: 'dinner', amount: 6_000 },
      { subject: 'limit', categoryId: taxi, unit: 'expense', amount: 7_000 },
      { subject: 'short-flight', travelClass: 'business' },
    ]
    for (const each of exceptions) await anna.send('POST', '/policy/exceptions', { id: randomUUID(), teamId, ...each })
    const [ofLuc, ofCamille] = [await policyFor(luc.userId), await policyFor(camille.userId)]
    if (!ofLuc || !ofCamille) throw new Error('There is a policy')
    // 50.00 is above the 45.00 of everybody, and not above the 60.00 of the team.
    expect(checkAmounts(ofLuc, dinner)).toMatchObject([{ above: { excess: 500 } }])
    expect(checkAmounts(ofCamille, dinner)).toMatchObject([{ above: null, allowed: [{ isOfTeam: true }, {}] }])
    const ride = { ...dinner, subject: null, category: taxi, companyAmount: 6_000 }
    expect(checkAmounts(ofLuc, ride)).toMatchObject([{ rule: 'limit', above: { excess: 1_000 } }])
    expect(checkAmounts(ofCamille, ride)).toMatchObject([{ above: null }])
    expect(ofCamille.exceptions).toContainEqual({ subject: 'short-flight', travelClass: 'business' })
    expect(ofLuc.exceptions).toEqual([])
  })
})
