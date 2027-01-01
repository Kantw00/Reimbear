import { randomUUID } from 'node:crypto'
import type { Role } from '@reimbear/core'
import { asc, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { createDb, type Db } from '../src/db/client.ts'
import { exchangeRate, settingChange, team } from '../src/db/expense-schema.ts'
import { companySettings } from '../src/db/schema.ts'
import { countryNamed } from '../src/policy/country-names.ts'
import { roundConverted, roundExample } from '../src/policy/rounding.ts'
import { seedCompany, seedMember, seedPerson, seedSession } from './support/identity.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { startTestServer } from './support/server.ts'

// What helps an administrator to write many amounts at once: the example, the official list and a pasted list.

let database: TestDatabase
let superDb: Db
let server: Awaited<ReturnType<typeof startTestServer>>
const today = new Date().toISOString().slice(0, 10)

beforeAll(async () => {
  database = await createTestDatabase()
  superDb = createDb(database.superuserUrl)
  server = await startTestServer(database)
  const rate = (currency: string, perEuro: string) => ({ source: 'ecb' as const, day: today, currency, perEuro })
  await superDb.insert(exchangeRate).values([rate('CHF', '0.93'), rate('JPY', '170'), rate('IDR', '18315.5')])
})

afterAll(async () => {
  await server?.stop()
  await superDb?.$client.end()
  await database?.drop()
})

const ABROAD = {
  CH: {},
  JP: { country: 'JP', currency: 'JPY', timeZone: 'Asia/Tokyo' },
  KE: { country: 'KE', currency: 'KES', timeZone: 'Africa/Nairobi' },
} as const

async function companyOf(country: keyof typeof ABROAD) {
  const { id } = await seedCompany(superDb)
  if (country !== 'CH') {
    await superDb.update(companySettings).set(ABROAD[country]).where(eq(companySettings.companyId, id))
  }
  const person = async (roles: Role[]) => {
    const { id: userId } = await seedPerson(superDb, { email: `${randomUUID()}@acme.test`, secondFactor: true })
    await seedMember(superDb, id, userId, roles)
    const { cookie } = await seedSession(superDb, userId, 'password+totp')
    return async (method: string, url: string, body?: object) => {
      const answer = await server.call(method, `/api${url}`, { cookie, company: id, body })
      return { status: answer.statusCode, body: answer.body === '' ? null : answer.json() }
    }
  }
  const anna = await person(['admin'])
  return {
    ...{ id, anna, person },
    put: (places: object[], mode = 'replace') => anna('PUT', '/policy/places', { mode, places }),
    places: async () => (await anna('GET', '/policy/places')).body.places as Record<string, unknown>[],
    lastChange: async () =>
      (
        await superDb.select().from(settingChange).where(eq(settingChange.companyId, id)).orderBy(asc(settingChange.at))
      ).at(-1),
  }
}
const night = (country: string | null, city: string | null, cityId: number | null, amount: number) => ({
  ...{ country, city, cityId, amount },
})

describe('amounts are rounded', () => {
  test('for an example, to one that somebody could have chosen', () => {
    for (const [amount, rounded] of [
      [520, 500],
      [1_500, 1_500],
      [4_650, 4_500],
      [18_135, 18_000],
      [93_000, 93_000],
      [10, 100],
    ] as const) {
      expect(roundExample(amount, 'CHF')).toBe(rounded)
    }
    expect(roundExample(4_760, 'JPY')).toBe(4_800)
    expect(roundExample(5_208, 'KWD')).toBe(5_000)
  })

  test('when they are converted, to whole units', () => {
    expect(roundConverted(14_787, 'CHF')).toBe(14_800)
    expect(roundConverted(27_030, 'JPY')).toBe(27_030)
    expect(roundConverted(291_216_450, 'IDR')).toBe(291_200_000)
  })
})

describe('a country is known', () => {
  test.each([
    ['Switzerland', 'CH'],
    ['  suisse ', 'CH'],
    ['SCHWEIZ', 'CH'],
    ['ch', 'CH'],
    ['États-Unis', 'US'],
    ['U.S.A.', 'US'],
    ['Großbritannien', 'GB'],
    ['Großbritannien und Nordirland', null],
    ['UK', 'GB'],
    ['Oesterreich', 'AT'],
    ['Paesi Bassi', 'NL'],
    ['Czech Republic', 'CZ'],
    ['Kosovo', 'XK'],
    ['Hong Kong', 'HK'],
    ['Europe', null],
    ['', null],
  ])('by its name or its code: %s', (name, code) => {
    expect(countryNamed(name)).toBe(code)
  })
})

describe('the example', () => {
  test('is a whole policy in the currency of the company, and stores nothing', async () => {
    const { anna, person, lastChange } = await companyOf('CH')
    const { status, body } = await anna('GET', '/policy/example')
    expect(status).toBe(200)
    expect(body).toMatchObject({
      currency: 'CHF',
      rules: {
        meals: {
          level: 'warn',
          amounts: [{ country: null, breakfast: 1_500, lunch: 3_500, dinner: 4_000, day: 9_000 }],
        },
        guests: { level: 'warn', amount: 8_000 },
        hotels: { level: 'warn' },
        longFlight: { level: 'inform', days: 30, travelClass: 'premium-economy' },
        limits: [
          { unit: 'expense', amount: 4_500, level: 'warn' },
          { unit: 'year', amount: 93_000, level: 'warn' },
        ],
        // What is in force stays.
        receipt: { level: 'warn', above: 0 },
        delay: { level: 'warn', days: 90 },
      },
      // 195 euros.
      nights: { elsewhere: 18_000 },
      meals: { country: 'CH', isConverted: false, source: { publisher: 'Schweizerische Steuerkonferenz' } },
      nightsFrom: { publisher: 'Bundesministerium der Finanzen' },
    })
    expect(await lastChange()).toBeUndefined()
    // It can be saved as it is.
    expect((await anna('PUT', '/policy', { ...body.rules, version: 0 })).status).toBe(200)
    for (const role of ['accountant', 'manager', 'employee'] as const) {
      expect((await (await person([role]))('GET', '/policy/example')).status).toBe(403)
    }
  })

  test('is converted where the company has another currency, and keeps the limits that are there', async () => {
    const { anna } = await companyOf('JP')
    const { categories } = (await anna('GET', '/categories')).body
    const categoryId = categories.find(({ kind }: { kind: string }) => kind === 'taxi').id
    const own = { id: randomUUID(), kind: 'limit', categoryId, amount: 3_000, level: 'block' }
    expect((await anna('POST', '/rules', own)).status).toBe(201)
    const { body } = await anna('GET', '/policy/example')
    expect(body.meals).toMatchObject({ country: 'JP', isConverted: true, splitBy: { reference: '§ 9 Absatz 4a EStG' } })
    for (const amount of Object.values(body.rules.meals.amounts[0]).filter((each) => each !== null)) {
      expect(amount).toBeGreaterThan(1_000)
      expect(Number(amount) % 100).toBe(0)
    }
    expect(body.rules.limits.filter((each: { categoryId: string }) => each.categoryId === categoryId)).toEqual([
      { categoryId, unit: 'expense', amount: 3_000, level: 'block' },
    ])
  })

  test('has no amount where no exchange rate is known, and then no rule that needs one', async () => {
    const { anna } = await companyOf('KE')
    const { status, body } = await anna('GET', '/policy/example')
    expect(status).toBe(200)
    expect(body).toMatchObject({
      rules: { meals: { level: null }, guests: { level: null }, hotels: { level: null }, limits: [] },
      ...{ nights: { elsewhere: null }, meals: null, nightsFrom: null },
    })
    expect(await anna('GET', '/policy/official-nights?language=en')).toEqual({
      ...{ status: 404, body: { code: 'RATE_UNKNOWN' } },
    })
  })
})

describe('the official list', () => {
  const [PARIS, LYON, GENEVA] = [2988507, 2996944, 2660646]
  const read = async (anna: Awaited<ReturnType<typeof companyOf>>['anna'], language = 'en') =>
    (await anna('GET', `/policy/official-nights?language=${language}`)).body

  test('is read in the currency of the company, beside what it has', async () => {
    const { anna, put, person } = await companyOf('CH')
    await put([night('FR', 'Paris', PARIS, 21_000), night('PT', null, null, 16_000)])
    const list = await read(anna, 'fr')
    expect(list).toMatchObject({
      ...{ currency: 'CHF', rate: { rate: '0.93', day: today, source: 'ecb' } },
      source: { publisher: 'Bundesministerium der Finanzen', date: '2025-12-05' },
    })
    expect(list.nights).toHaveLength(521)
    const of = (cityId: number | null, country: string) =>
      list.nights.find((each: Record<string, unknown>) => each.cityId === cityId && each.country === country)
    expect(of(PARIS, 'FR')).toEqual({
      ...{ country: 'FR', city: 'Paris', cityId: PARIS, region: null, euros: 15_900, amount: 14_800 },
      ...{ current: 21_000, isCovered: true },
    })
    expect(of(GENEVA, 'CH')).toMatchObject({ city: 'Genève', euros: 19_700, current: null, isCovered: false })
    expect(of(null, 'PT')).toMatchObject({ current: 16_000, isCovered: true })
    expect((await (await person(['accountant']))('GET', '/policy/official-nights?language=en')).status).toBe(403)
    expect((await anna('GET', '/policy/official-nights')).status).toBe(400)
  })

  test('is taken over only where the company has no amount that counts', async () => {
    const { anna, put, places, lastChange } = await companyOf('CH')
    await put([night('FR', null, null, 21_000), night('GB', 'London', 2643743, 26_000)])
    const { nights, rate } = await read(anna)
    const covered = nights.filter(({ isCovered }: { isCovered: boolean }) => isCovered).length
    const take = { mode: 'add', language: 'en', rate: rate.rate }
    const taking = await anna('POST', '/policy/official-nights', take)
    expect(taking).toMatchObject({
      ...{ status: 200, body: { added: 521 - covered, changed: 0, unchanged: covered } },
    })
    const after = await places()
    // The answer names what is new, and not what was there.
    const added = after.filter(({ country, city }) => country !== 'FR' && city !== 'London')
    const byId = (one: { id: string }, other: { id: string }) => (one.id < other.id ? -1 : 1)
    expect(taking.body.taken.toSorted(byId)).toEqual(
      added.map(({ id, amount }) => ({ id: String(id), before: null, amount })).toSorted(byId),
    )
    expect(after).toHaveLength(521 - covered + 2)
    // France has an amount of the company, which counts in Paris and around it.
    expect(after.filter(({ country }) => country === 'FR')).toMatchObject([{ city: null, amount: 21_000 }])
    expect(after.find(({ city }) => city === 'London')).toMatchObject({ amount: 26_000 })
    expect(after.filter(({ region }) => region === 'canary-islands')).toHaveLength(42)
    expect(after.find(({ cityId }) => cityId === LYON)).toBeUndefined()
    const change = await lastChange()
    expect(change?.after).toMatchObject({ source: 'official-nights' })
  })

  test('is taken over whole, at the rate that was seen', async () => {
    const { anna, put, places } = await companyOf('CH')
    await put([night('FR', 'Paris', PARIS, 21_000), night('DE', 'Berlin', 2950159, 19_000)])
    const take = (rate: string) => anna('POST', '/policy/official-nights', { mode: 'replace', language: 'de', rate })
    expect(await take('0.94')).toEqual({ status: 409, body: { code: 'CHANGED_MEANWHILE' } })
    expect((await take('0.93')).body).toMatchObject({ added: 520, changed: 1, unchanged: 0 })
    const after = await places()
    expect(after.find(({ cityId }) => cityId === PARIS)).toMatchObject({ amount: 14_800 })
    expect(after.find(({ city }) => city === 'Berlin')).toMatchObject({ amount: 19_000 })
    expect(after.filter(({ region }) => region === 'paris-region')).toHaveLength(211)
    expect((await take('0.93')).body).toEqual({ added: 0, changed: 0, unchanged: 521, taken: [] })

    // A list that was a mistake goes as it came.
    const gone = after.filter(({ city }) => city !== 'Berlin').map(({ id, amount }) => ({ id, expectedAmount: amount }))
    const remove = (list: object[]) => anna('POST', '/policy/places/remove', { places: list })
    const wrong = [{ ...gone[0], expectedAmount: 1 }]
    expect(await remove(wrong)).toEqual({ status: 409, body: { code: 'CHANGED_MEANWHILE' } })
    expect(await remove(gone)).toEqual({ status: 200, body: { removed: 521 } })
    expect(await remove(gone)).toEqual({ status: 200, body: { removed: 0 } })
    expect(await places()).toMatchObject([{ city: 'Berlin' }])
  })

  test('is undone without what anybody added or changed since', async () => {
    const { id, anna, put, person, places, lastChange } = await companyOf('CH')
    const bea = await person(['admin'])
    const LONDON = 2643743
    await put([
      night(null, null, null, 18_000),
      night('FR', 'Paris', PARIS, 21_000),
      night('GB', 'London', LONDON, 26_000),
    ])
    const take = { mode: 'replace', language: 'en', rate: '0.93' }
    const { taken } = (await anna('POST', '/policy/official-nights', take)).body
    expect(taken).toHaveLength(521)
    expect(taken.filter(({ before }: { before: number | null }) => before !== null)).toHaveLength(2)
    const of = async (cityId: number) => (await places()).find((each) => each.cityId === cityId)
    const change = async (cityId: number, amount: number) =>
      expect((await bea('PATCH', `/policy/places/${(await of(cityId))?.id}`, { amount })).status).toBe(200)
    await anna('POST', '/policy/places', { id: randomUUID(), ...night('CH', 'Zermatt', 2657928, 30_000) })
    await change(PARIS, 26_000)
    await change(GENEVA, 25_000)
    // Gone already, which is what was wanted.
    await bea('DELETE', `/policy/places/${(await of(1850147))?.id}`)

    const undo = (list: object[]) => anna('POST', '/policy/official-nights/undo', { places: list })
    // Without what was there before, nobody could know what to bring back.
    expect((await undo([{ id: taken[0].id, amount: 1 }])).status).toBe(400)
    expect(await undo(taken)).toEqual({ status: 200, body: { undone: 518, left: 2 } })
    expect(await places()).toMatchObject([
      { country: null, amount: 18_000 },
      { city: 'Geneva', amount: 25_000 },
      { city: 'Zermatt', amount: 30_000 },
      { city: 'Paris', amount: 26_000 },
      { city: 'London', amount: 26_000 },
    ])
    const entry = await lastChange()
    expect(entry?.after).toMatchObject({
      source: 'official-nights-undone',
      places: [{ city: 'London', amount: 26_000 }],
    })
    // A second try, after an answer that was lost, changes nothing more.
    expect((await undo(taken)).body).toEqual({ undone: 0, left: 2 })
    expect(await lastChange()).toEqual(entry)
    // The same place twice is one place.
    expect((await undo([taken[0], taken[0]])).status).toBe(200)

    const other = await companyOf('CH')
    expect((await other.anna('POST', '/policy/official-nights/undo', { places: taken })).body.undone).toBe(0)
    expect(
      (await (await person(['accountant']))('POST', '/policy/official-nights/undo', { places: taken })).status,
    ).toBe(403)
    expect(id).not.toBe(other.id)
  })
})

describe('a list that somebody looked at', () => {
  const [BERN, ADEJE, ARONA] = [2661552, 2522437, 2521582]
  const seen = (place: object, expectedAmount: number | null) => ({ ...place, expectedAmount })

  test('does not overwrite what somebody else entered or changed meanwhile', async () => {
    const { put, places, lastChange } = await companyOf('CH')
    await put([
      night('ES', 'Adeje', ADEJE, 33_300),
      night('ES', 'Arona', ARONA, 9_600),
      night('CH', 'Bern', BERN, 24_000),
    ])
    const before = await lastChange()
    const refused = (...what: string[]) => ({ status: 409, body: { code: 'CHANGED_MEANWHILE', what } })
    expect(await put([seen(night('CH', 'Bern', BERN, 18_000), null)])).toEqual(refused('Bern'))
    const region = [night('ES', 'Adeje', ADEJE, 20_000), night('ES', 'Arona', ARONA, 20_000)]
    expect(await put(region.map((place) => seen(place, 9_600)))).toEqual(refused('Adeje'))
    // One that was removed meanwhile does not come back by itself.
    expect(await put([seen(night('PT', null, null, 16_000), 15_000)])).toEqual(refused('PT'))
    expect(await put([seen(night(null, null, null, 1), 15_000)])).toEqual(refused('everywhere'))
    expect(await lastChange()).toEqual(before)

    expect((await put([seen(night('CH', 'Bern', BERN, 18_000), 24_000), seen(region[1] ?? {}, 9_600)])).body).toEqual({
      ...{ added: 0, changed: 2, unchanged: 0 },
    })
    // What is there already is what was wanted, such as after an answer that was lost.
    expect((await put([seen(night('CH', 'Bern', BERN, 18_000), 24_000)])).body).toEqual({
      ...{ added: 0, changed: 0, unchanged: 1 },
    })
    // Older clients do not say what they saw.
    expect((await put([night('CH', 'Bern', BERN, 19_000)])).body).toMatchObject({ changed: 1 })
    expect(await places()).toMatchObject([{ city: 'Bern', amount: 19_000 }, { amount: 33_300 }, { amount: 20_000 }])
  })
})

test('the cities of the list have their names in the language of whoever reads it', async () => {
  const { anna, put } = await companyOf('CH')
  await put([
    night('CH', 'Geneva', 2660646, 20_000),
    night('CH', 'Gstaad-Dorf', null, 30_000),
    night('PT', null, null, 1),
  ])
  const read = async (query: string) =>
    (await anna('GET', `/policy/places${query}`)).body.places.map(({ city, cityId }: Record<string, unknown>) => [
      ...[city, cityId],
    ])
  expect(await read('?language=de')).toEqual([
    ['Genf', 2660646],
    ['Gstaad-Dorf', null],
    [null, null],
  ])
  // Without a language, that of the account.
  expect((await read(''))[0]).toEqual(['Geneva', 2660646])
  expect((await anna('GET', '/policy/places?language=es')).status).toBe(400)
})

test('the cities that a team has its own amounts for have their names in that language too', async () => {
  const { id, anna } = await companyOf('CH')
  const teamId = randomUUID()
  await superDb.insert(team).values({ id: teamId, companyId: id, name: 'Management' })
  for (const [city, cityId] of [
    ['Geneva', 2660646],
    ['Gstaad-Dorf', null],
  ] as const) {
    const exception = { ...night('CH', city, cityId, 30_000), id: randomUUID(), teamId, subject: 'night' }
    expect((await anna('POST', '/policy/exceptions', exception)).status).toBe(201)
  }
  const read = async (query: string) =>
    (await anna('GET', `/policy${query}`)).body.teams[0].exceptions.map(({ city }: { city: string }) => city).toSorted()
  expect(await read('?language=de')).toEqual(['Genf', 'Gstaad-Dorf'])
  expect(await read('?language=fr')).toEqual(['Genève', 'Gstaad-Dorf'])
  expect(await read('')).toEqual(['Geneva', 'Gstaad-Dorf'])
})

describe('a pasted list', () => {
  const read = (anna: Awaited<ReturnType<typeof companyOf>>['anna'], rows: [string, string][], language = 'en') =>
    anna('POST', '/policy/places/read', { language, lines: rows.map(([city, country]) => ({ city, country })) })

  test('is read line by line: its cities are found, and the others stay as they were typed', async () => {
    const { anna, put, person, lastChange } = await companyOf('CH')
    await put([night('CH', 'Zurich', 2657896, 22_000), night('CH', 'Gstaad-Dorf', null, 30_000)])
    const before = await lastChange()
    const { status, body } = await read(
      anna,
      [
        ['Zürich', 'Schweiz'],
        ['Genf', 'CH'],
        ['GSTAAD-DORF', 'Switzerland'],
        ['', 'Portugal'],
        ['Lisbonne', ''],
        ['Wien', 'Atlantis'],
        ['--', 'France'],
        ['Zurich', 'Suisse'],
        ['', ''],
      ],
      'fr',
    )
    expect(status).toBe(200)
    expect(body.lines).toEqual([
      { problem: null, country: 'CH', city: 'Zurich', cityId: 2657896, current: 22_000 },
      { problem: null, country: 'CH', city: 'Genève', cityId: 2660646, current: null },
      { problem: null, country: 'CH', city: 'GSTAAD-DORF', cityId: null, current: 30_000 },
      { problem: null, country: 'PT', city: null, cityId: null, current: null },
      { problem: null, country: 'PT', city: 'Lisbonne', cityId: 2267057, current: null },
      { problem: 'country', country: null, city: 'Wien', cityId: null, current: null },
      { problem: 'city', country: 'FR', city: '--', cityId: null, current: null },
      { problem: 'twice', country: 'CH', city: 'Zurich', cityId: 2657896, current: null },
      { problem: 'country', country: null, city: null, cityId: null, current: null },
    ])
    expect(await lastChange()).toEqual(before)
    expect((await read(await person(['accountant']), [['Bern', 'CH']])).status).toBe(403)
  })

  test('of 2,000 lines is read, saved and listed without a wait', { timeout: 60_000 }, async () => {
    const { anna, put, places } = await companyOf('CH')
    const rows = Array.from({ length: 2_000 }, (_, index): [string, string] => [`Town ${index}`, 'France'])
    const times: number[] = []
    const timed = async <T>(work: () => Promise<T>): Promise<T> => {
      const start = performance.now()
      const result = await work()
      times.push(performance.now() - start)
      return result
    }
    const { body } = await timed(() => read(anna, rows))
    const list = body.lines.map(({ country, city, cityId }: Record<string, unknown>) => ({
      ...{ country, city, cityId, amount: 15_000 },
    }))
    expect((await timed(() => put(list))).body).toEqual({ added: 2_000, changed: 0, unchanged: 0 })
    expect(await timed(places)).toHaveLength(2_000)
    const again = await timed(() => read(anna, rows))
    expect(again.body.lines[1_999]).toMatchObject({ current: 15_000 })
    // On a computer with nothing else to do each of them takes less than half a second.
    for (const time of times) expect(time).toBeLessThan(5_000)
    expect((await read(anna, [...rows, ['Lyon', 'France']])).status).toBe(400)
  })
})

test('accounting reads what every team has, as far as the rules are on', async () => {
  const { id, anna, person } = await companyOf('CH')
  const teamId = randomUUID()
  await superDb.insert(team).values({ id: teamId, companyId: id, name: 'Management' })
  const { body } = await anna('GET', '/policy/example')
  await anna('PUT', '/policy', { ...body.rules, guests: { level: null, amount: 8_000 }, version: 0 })
  for (const [subject, amount] of [
    ['dinner', 6_000],
    ['guests', 9_000],
  ] as const) {
    expect((await anna('POST', '/policy/exceptions', { id: randomUUID(), teamId, subject, amount })).status).toBe(201)
  }
  const read = (await (await person(['accountant']))('GET', '/policy')).body
  expect(read.teams).toMatchObject([{ name: 'Management', exceptions: [{ subject: 'dinner', amount: 6_000 }] }])
  expect(read.teams[0].exceptions).toHaveLength(1)
  expect(read).not.toHaveProperty('version')
  expect((await (await person(['manager']))('GET', '/policy')).body).not.toHaveProperty('teams')
})
