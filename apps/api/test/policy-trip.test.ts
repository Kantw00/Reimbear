import { randomUUID } from 'node:crypto'
import { Writable } from 'node:stream'
import { checkAmounts, type Role } from '@reimbear/core'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, onTestFinished, test } from 'vitest'
import { createDb, type Db } from '../src/db/client.ts'
import { exchangeRate, personSettings, team } from '../src/db/expense-schema.ts'
import { companySettings } from '../src/db/schema.ts'
import { withCompany } from '../src/db/with-company.ts'
import type { Locale } from '../src/jobs/email.ts'
import { policyFor } from '../src/policy/stored.ts'
import { seedCompany, seedMember, seedPerson, seedSession } from './support/identity.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { startTestServer } from './support/server.ts'

// What somebody reads before they buy: the places that the search proposes, and what counts for a trip there.

const lines: string[] = []
let database: TestDatabase
let superDb: Db
let server: Awaited<ReturnType<typeof startTestServer>>

beforeAll(async () => {
  database = await createTestDatabase()
  superDb = createDb(database.superuserUrl)
  const logStream = new Writable({
    write(chunk, _encoding, done) {
      lines.push(String(chunk))
      done()
    },
  })
  server = await startTestServer(database, { env: { LOG_LEVEL: 'trace' }, build: { logStream } })
})

afterAll(async () => {
  await server?.stop()
  await superDb?.$client.end()
  await database?.drop()
})

const [GENEVA, ZURICH, LISBON, PORTO, NEW_YORK, CHICAGO] = [2660646, 2657896, 2267057, 2735943, 5128581, 4887398]
const geneva = { country: 'CH', city: 'Geneva', cityId: GENEVA }

/** A company with Anna, its administrator, Mia, a manager, Luc, whose manager she is, and Camille of the team. */
async function company(settings: Partial<typeof companySettings.$inferInsert> = {}) {
  const { id } = await seedCompany(superDb, { locale: 'en' })
  if (Object.keys(settings).length > 0) {
    await superDb.update(companySettings).set(settings).where(eq(companySettings.companyId, id))
  }
  const person = async (name: string, roles: Role[], locale: Locale = 'en') => {
    const email = `${randomUUID()}@acme.test`
    const { id: userId } = await seedPerson(superDb, { email, name, locale, secondFactor: true })
    await seedMember(superDb, id, userId, roles)
    const { cookie } = await seedSession(superDb, userId, 'password+totp')
    const send = async (method: string, url: string, body?: object) => {
      const answer = await server.call(method, `/api${url}`, { cookie, company: id, body })
      return { status: answer.statusCode, body: answer.body === '' ? null : answer.json() }
    }
    const read = async (url: string) => {
      const { status, body } = await send('GET', url)
      expect(status, JSON.stringify(body)).toBe(200)
      return body
    }
    return { userId, send, read, trip: (query: string) => read(`/policy/trip?${query}`) }
  }
  const anna = await person('Anna Rossi', ['admin'])
  const mia = await person('Mia Keller', ['manager'])
  const luc = await person('Luc Morel', ['employee'])
  const camille = await person('Camille Roux', ['employee'], 'fr')
  const teamId = randomUUID()
  await superDb.insert(team).values({ id: teamId, companyId: id, name: 'Management' })
  await superDb.insert(personSettings).values([
    { companyId: id, userId: camille.userId, teamId },
    { companyId: id, userId: luc.userId, managerId: mia.userId },
  ])
  const write = async (rules: object = {}) => {
    const { version } = await anna.read('/policy')
    expect((await anna.send('PUT', '/policy', { ...sheet, version, ...rules })).status).toBe(200)
  }
  const nights = async (
    ...places: [country: string | null, city: string | null, cityId: number | null, n: number][]
  ) => {
    const list = places.map(([country, city, cityId, amount]) => ({ country, city, cityId, amount }))
    expect((await anna.send('PUT', '/policy/places', { mode: 'replace', places: list })).status).toBe(200)
  }
  const except = async (exception: object) => {
    const sent = { id: randomUUID(), teamId, ...exception }
    expect((await anna.send('POST', '/policy/exceptions', sent)).status).toBe(201)
  }
  return { id, anna, mia, luc, camille, person, write, nights, except }
}

const sheet = {
  meals: {
    level: 'warn',
    amounts: [
      { country: null, breakfast: 2_000, lunch: 3_000, dinner: 4_500, day: 8_000 },
      { country: 'PT', breakfast: 1_000, lunch: 2_000, dinner: 3_500, day: null },
    ],
  },
  guests: { level: 'warn', amount: 8_000 },
  hotels: { level: 'warn' },
  hotelBooking: { level: null, days: 14 },
  shortFlight: { level: 'inform', days: 7, travelClass: 'economy' },
  longFlight: { level: 'inform', days: 30, travelClass: 'premium-economy' },
  longFlightFromKm: 3_500,
  city: geneva as object | null,
  train: { level: 'inform', travelClass: 'second' },
  limits: [],
  receipt: { level: 'warn', above: 2_000 },
  delay: { level: 'warn', days: 60 },
  duplicate: { level: 'warn' },
  neverPaid: [],
  words: null,
}

/** The company of the approved screens: a few cities, a country, and everywhere else. */
async function acme(rules: object = {}) {
  const made = await company()
  await made.write(rules)
  await made.nights(
    [null, null, null, 18_000],
    ['CH', 'Zurich', ZURICH, 22_000],
    ['CH', 'Genève', null, 23_000],
    ['PT', 'Lisbon', LISBON, 16_000],
    ['US', 'New York', NEW_YORK, 32_000],
    ['FR', null, null, 15_000],
  )
  return made
}

const short = { length: 'short', level: 'inform', days: 7, travelClass: 'economy', isOfTeam: false }
const long = { length: 'long', level: 'inform', days: 30, travelClass: 'premium-economy', isOfTeam: false }
const notAsked = { lastDay: null, hasPassed: null }

describe('the slip for a trip', () => {
  test('to a city of the list abroad has its night, a short flight and the meals of the country', async () => {
    const { luc } = await acme()
    const slip = await luc.trip(`city=${LISBON}`)
    expect(slip).toMatchObject({
      ...{ isSet: true, currency: 'CHF', from: 'Geneva', distanceUnit: 'km', isHome: false, train: null, ask: null },
      team: null,
      place: { country: 'PT', countryName: 'Portugal', city: 'Lisbon', cityId: LISBON, region: null },
      night: { level: 'warn', amount: 16_000, by: 'city', isOfTeam: false },
      flights: [{ ...short, ...notAsked }],
      meals: {
        level: 'warn',
        breakfast: { amount: 1_000, by: 'country', isOfTeam: false },
        lunch: { amount: 2_000, by: 'country', isOfTeam: false },
        dinner: { amount: 3_500, by: 'country', isOfTeam: false },
        // Portugal has no amount of its own for the whole day.
        day: { amount: 8_000, by: 'everywhere', isOfTeam: false },
      },
      hotelDays: null,
    })
    // 1,496 km between the airports.
    expect(Math.abs(slip.place.distanceKm - 1_496)).toBeLessThan(40)
  })

  test('far away says until which day to book, and whether that day is over', async () => {
    const { luc } = await acme()
    const year = new Date().getUTCFullYear() + 1
    const slip = await luc.trip(`city=${NEW_YORK}&leavesOn=${year}-02-15`)
    expect(slip.flights).toEqual([{ ...long, lastDay: `${year}-01-16`, hasPassed: false }])
    expect(slip.night).toMatchObject({ amount: 32_000, by: 'city' })
    const before = await luc.trip(`city=${NEW_YORK}&leavesOn=2020-02-15`)
    expect(before.flights).toEqual([{ ...long, lastDay: '2020-01-16', hasPassed: true }])
  })

  test('counts the last day to book as in time, in the time zone of the company', async () => {
    const { luc } = await acme()
    const day = (from: Date, days: number) =>
      new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich' }).format(
        new Date(from.getTime() + days * 86_400_000),
      )
    const now = new Date()
    const [today, yesterday] = [day(now, 30), day(now, 29)]
    expect((await luc.trip(`city=${NEW_YORK}&leavesOn=${today}`)).flights[0].hasPassed).toBe(false)
    expect((await luc.trip(`city=${NEW_YORK}&leavesOn=${yesterday}`)).flights[0].hasPassed).toBe(true)
  })

  test('to a place without an amount has that of its country, else the one for everywhere else', async () => {
    const { luc } = await acme()
    expect((await luc.trip(`city=${PORTO}`)).night).toMatchObject({ amount: 18_000, by: 'everywhere' })
    expect((await luc.trip('country=FR')).night).toMatchObject({ amount: 15_000, by: 'country' })
    const france = await luc.trip('country=FR&language=de')
    expect(france.place).toEqual({
      ...{ country: 'FR', countryName: 'Frankreich', city: null, cityId: null, region: null, distanceKm: null },
    })
    // From Switzerland, every flight to France is one within Europe.
    expect(france.flights).toMatchObject([short])
  })

  test('at home and in the same country has no flight', async () => {
    const { luc } = await acme()
    // It was typed, and in French.
    expect(await luc.trip(`city=${GENEVA}`)).toMatchObject({
      ...{ isHome: true, train: null, flights: [] },
      night: { amount: 23_000, by: 'city' },
    })
    const second = { travelClass: 'second' }
    expect(await luc.trip(`city=${ZURICH}`)).toMatchObject({ isHome: false, train: second, flights: [] })
  })

  test('within a country, without knowing how far, has the train and the flights that are checked later', async () => {
    const { luc, write } = await acme({ shortFlight: { level: 'warn', days: 7, travelClass: null } })
    const train = { travelClass: 'second' }
    // No flight within Switzerland is a long one.
    expect(await luc.trip('country=CH')).toMatchObject({
      isHome: false,
      train,
      flights: [{ length: 'short', days: 7 }],
    })
    await write({ city: { country: 'US', city: 'Houston', cityId: 4699066 } })
    expect(await luc.trip('country=US')).toMatchObject({ train, flights: [{ length: 'short' }, { length: 'long' }] })
  })

  test('far away in the same country can be a flight too, which is checked later', async () => {
    const { luc, write } = await company({
      country: 'US',
      currency: 'USD',
      timeZone: 'America/New_York',
      distanceUnit: 'mile',
    })
    await write({ city: { country: 'US', city: 'New York', cityId: NEW_YORK } })
    const slip = await luc.trip(`city=${CHICAGO}`)
    expect(slip).toMatchObject({ distanceUnit: 'mile', train: { travelClass: 'second' }, flights: [short] })
    // Los Angeles: 3,940 km, and not within Europe.
    expect((await luc.trip('city=5368361')).flights).toMatchObject([long])
  })

  test('to nowhere in particular, and from a company without a city, shows both flights', async () => {
    const { luc, write } = await acme()
    const both = [
      { ...short, ...notAsked },
      { ...long, ...notAsked },
    ]
    expect(await luc.trip('')).toMatchObject({ place: null, night: { amount: 18_000 }, train: null, flights: both })
    await write({ city: null })
    const slip = await luc.trip(`city=${LISBON}`)
    expect(slip).toMatchObject({ from: null, flights: both, place: { distanceKm: null }, night: { amount: 16_000 } })
    // Nobody knows how far Zurich is either, and a flight there is judged by both rules.
    expect(await luc.trip(`city=${ZURICH}`)).toMatchObject({ train: { travelClass: 'second' }, flights: both })
  })

  test('has what the team of the person has in place of the rules, and nobody else has it', async () => {
    const { luc, camille, except } = await acme()
    await except({ subject: 'night', country: 'US', city: 'New York', cityId: NEW_YORK, amount: 38_000 })
    await except({ subject: 'long-flight', travelClass: 'business' })
    await except({ subject: 'dinner', amount: 6_000 })
    expect(await camille.trip(`city=${NEW_YORK}`)).toMatchObject({
      team: 'Management',
      night: { amount: 38_000, by: 'city', isOfTeam: true },
      flights: [{ length: 'long', days: 30, travelClass: 'business', isOfTeam: true }],
      meals: { dinner: { amount: 6_000, isOfTeam: true }, lunch: { amount: 3_000, isOfTeam: false } },
      // Her language is French.
      place: { countryName: 'États-Unis' },
      from: 'Genève',
    })
    const ofLuc = await luc.trip(`city=${NEW_YORK}`)
    expect(ofLuc).toMatchObject({ team: null, night: { amount: 32_000, isOfTeam: false }, flights: [long] })
  })

  test('has the amounts by which the expenses are judged later', async () => {
    const { id, camille, except } = await acme()
    await except({ subject: 'night', country: 'CH', city: 'Zürich', cityId: null, amount: 24_000 })
    const policy = await withCompany(server.deps.db, id, (tx) =>
      policyFor(tx, { companyId: id, userId: camille.userId }),
    )
    if (!policy) throw new Error('There is a policy')
    const expense = {
      id: 'hotel',
      subject: 'hotel',
      category: null,
      spentOn: '2026-12-09',
      companyAmount: 100,
    } as const
    for (const [country, city, cityId, amount] of [
      ['CH', 'Genf', GENEVA, 23_000],
      ['CH', 'Zurigo', ZURICH, 24_000],
      ['PT', 'Lissabon', LISBON, 16_000],
      ['PT', 'Porto', PORTO, 18_000],
    ] as const) {
      const facts = { meal: null, people: null, nights: 1, country, city, cityId }
      const [checked] = checkAmounts(policy, { ...expense, ...facts })
      expect(checked?.allowed[0]?.amount, city).toBe(amount)
      expect((await camille.trip(`city=${cityId}`)).night.amount, city).toBe(amount)
    }
  })

  test('says nothing of what is off', async () => {
    const off = { level: null, days: 30, travelClass: 'first' }
    const rules = { hotels: { level: null }, meals: { ...sheet.meals, level: null }, longFlight: off, shortFlight: off }
    const { luc, nights } = await acme({ ...rules, train: { level: null, travelClass: 'first' } })
    const nothing = { night: null, meals: null, flights: [], train: null }
    expect(await luc.trip(`city=${LISBON}`)).toMatchObject(nothing)
    expect(await luc.trip(`city=${ZURICH}`)).toMatchObject(nothing)
    expect(await luc.trip('')).toMatchObject(nothing)
    expect(await luc.read('/places?q=Lisbon')).toMatchObject({ places: [{ cityId: LISBON, night: null }] })
    // Not even that the company has written a town.
    await nights(['CH', 'Projekt Falke', null, 99_900])
    expect(await luc.send('GET', '/policy/trip?country=CH&town=Projekt%20Falke')).toEqual({
      ...{ status: 422, body: { code: 'UNKNOWN_PLACE' } },
    })
  })

  test('names whom to ask where a rule blocks, and only there', async () => {
    const { luc, anna, mia, write, nights } = await acme({ hotels: { level: 'block' } })
    expect((await luc.trip('')).ask).toEqual({ manager: 'Mia Keller', administrators: ['Anna Rossi'] })
    expect((await mia.trip('')).ask).toEqual({ manager: null, administrators: ['Anna Rossi'] })
    // Nobody is sent to themselves.
    expect((await anna.trip('')).ask).toEqual({ manager: null, administrators: [] })
    expect((await luc.read('/policy')).ask).toEqual({ manager: 'Mia Keller', administrators: ['Anna Rossi'] })
    await write({ hotels: { level: 'warn' } })
    await nights([null, null, null, 18_000])
    expect((await luc.trip('')).ask).toBeNull()
    expect((await luc.read('/policy')).ask).toBeNull()
  })

  test('says about how much the night is in the money of the place, with the rate of the day', async () => {
    const { luc } = await acme()
    const day = new Date().toISOString().slice(0, 10)
    onTestFinished(async () => void (await superDb.execute(sql`truncate ref.exchange_rate`)))
    expect((await luc.trip(`city=${LISBON}`)).night.about).toBeNull()
    await superDb.insert(exchangeRate).values([
      { source: 'ecb', day, currency: 'CHF', perEuro: '0.9300' },
      { source: 'ecb', day, currency: 'USD', perEuro: '1.1000' },
    ])
    // 160.00 / 0.93 = 172.043
    const { about } = (await luc.trip(`city=${LISBON}`)).night
    expect(about).toMatchObject({ amount: 17_204, currency: 'EUR', day, source: 'ecb' })
    // 320.00 / 0.93 * 1.10 = 378.49
    expect((await luc.trip(`city=${NEW_YORK}`)).night.about).toMatchObject({ amount: 37_849, currency: 'USD' })
    expect((await luc.trip(`city=${ZURICH}`)).night.about).toBeNull()
    expect((await luc.trip('')).night.about).toBeNull()
  })

  test('of a company without a policy is empty, and says so', async () => {
    const { luc } = await company()
    const slip = await luc.trip(`city=${LISBON}`)
    expect(slip).toMatchObject({ isSet: false, night: null, meals: null, flights: [], train: null, ask: null })
    expect(slip.place).toMatchObject({ city: 'Lisbon' })
  })

  test('is that of the own company, whatever another one has written', async () => {
    const [one, other] = [await acme(), await company()]
    await other.write({ hotels: { level: 'block' } })
    await other.nights([null, null, null, 99_900], ['PT', 'Lisbon', LISBON, 88_800])
    expect((await one.luc.trip(`city=${LISBON}`)).night.amount).toBe(16_000)
    expect((await other.luc.trip(`city=${LISBON}`)).night.amount).toBe(88_800)
    expect((await other.luc.trip('')).night.amount).toBe(99_900)
    expect((await one.luc.trip('')).ask).toBeNull()
  })

  test('is refused for a place that does not exist', async () => {
    const { luc } = await acme()
    const unknown = { status: 422, body: { code: 'UNKNOWN_PLACE' } }
    expect(await luc.send('GET', '/policy/trip?city=1')).toEqual(unknown)
    expect(await luc.send('GET', '/policy/trip?country=ZZ')).toEqual(unknown)
    expect(await luc.send('GET', '/policy/trip?country=CH&town=Nowhere')).toEqual(unknown)
    for (const query of [`city=${LISBON}&country=PT`, 'town=Lisbon', 'city=Lisbon', 'leavesOn=2027-02-30', 'day=1']) {
      expect((await luc.send('GET', `/policy/trip?${query}`)).status, query).toBe(400)
    }
  })

  test('knows a town that only the company has written', async () => {
    const { luc, nights } = await acme()
    await nights(['CH', 'Hinterpfupfikon', null, 9_000])
    expect(await luc.trip('country=CH&town=hinterpfupfikon')).toMatchObject({
      place: { country: 'CH', city: 'Hinterpfupfikon', cityId: null, distanceKm: null },
      night: { amount: 9_000, by: 'city' },
      train: { travelClass: 'second' },
    })
  })
})

describe('the search of places', () => {
  const namesOf = ({ places }: { places: { city: string | null; countryName: string }[] }) =>
    places.map(({ city, countryName }) => city ?? countryName)

  test('finds a city by its name in any language, and names it in that of the person', async () => {
    const { luc, camille } = await acme()
    for (const typed of ['Genf', 'Genève', 'ginevra']) {
      const { places } = await luc.read(`/places?q=${encodeURIComponent(typed)}`)
      expect(places[0]).toEqual({
        ...{ country: 'CH', countryName: 'Switzerland', city: 'Geneva', cityId: GENEVA, region: null, night: 23_000 },
      })
    }
    expect(namesOf(await camille.read('/places?q=Genf'))[0]).toBe('Genève')
    expect(namesOf(await camille.read('/places?q=Genf&language=it'))[0]).toBe('Ginevra')
  })

  test('finds a country by its name, before the cities that only begin like it', async () => {
    const { luc } = await acme()
    expect((await luc.read('/places?q=france')).places[0]).toEqual({
      ...{ country: 'FR', countryName: 'France', city: null, cityId: null, region: null, night: 15_000 },
    })
    expect(namesOf(await luc.read('/places?q=Schweiz'))).toContain('Switzerland')
    expect(namesOf(await luc.read('/places?q=USA'))[0]).toBe('United States')
    // Both are called so: the city is the more exact answer.
    expect(namesOf(await luc.read('/places?q=Singapore')).slice(0, 2)).toEqual(['Singapore', 'Singapore'])
    const port = await luc.read('/places?q=port')
    expect(port.places).toHaveLength(8)
    expect(namesOf(port)).toContain('Portugal')
  })

  test('gives the places of the company before larger ones that begin like it', async () => {
    const { luc, nights } = await acme()
    expect(namesOf(await luc.read('/places?q=po'))[0]).not.toBe('Porto')
    await nights(['PT', 'Porto', PORTO, 17_000])
    expect((await luc.read('/places?q=po')).places[0]).toMatchObject({ city: 'Porto', night: 17_000 })
  })

  test('gives eight places at most, and none for what nobody knows', async () => {
    const { luc } = await acme()
    expect((await luc.read('/places?q=san')).places).toHaveLength(8)
    expect(await luc.read('/places?q=qqqq')).toEqual({ currency: 'CHF', places: [], elsewhere: 18_000 })
    expect((await luc.send('GET', `/places?q=${'a'.repeat(101)}`)).status).toBe(400)
  })

  test('without a text gives the places of the company, the nearest first', async () => {
    const { luc, camille, except } = await acme()
    const read = await luc.read('/places')
    expect(namesOf(read)).toEqual(['Geneva', 'Zurich', 'Lisbon', 'New York', 'France'])
    expect(read).toMatchObject({
      currency: 'CHF',
      elsewhere: 18_000,
      places: [{ cityId: GENEVA, night: 23_000 }, {}, {}, {}, {}],
    })
    await except({ subject: 'night', country: 'PT', city: 'Porto', cityId: PORTO, amount: 17_000 })
    expect(namesOf(await camille.read('/places'))).toContain('Porto')
    expect(namesOf(await luc.read('/places'))).not.toContain('Porto')
  })

  test('gives a city once that was typed and also chosen from the list, with the amount of the list', async () => {
    const { luc, nights } = await acme()
    await nights(['CH', 'Genève', null, 15_000], ['CH', 'Geneva', GENEVA, 23_500])
    const { places } = await luc.read('/places')
    expect(namesOf({ places })).toEqual(['Geneva', 'Zurich', 'Lisbon', 'New York', 'France'])
    expect(places[0]).toMatchObject({ cityId: GENEVA, night: 23_500 })
    const found = await luc.read('/places?q=gen')
    expect(found.places[0]).toMatchObject({ cityId: GENEVA, night: 23_500 })
    expect(found.places.filter(({ cityId }: { cityId: number }) => cityId === GENEVA)).toHaveLength(1)
    expect(namesOf(found)).not.toContain('Genève')
  })

  test('of more than eight places gives the largest cities', async () => {
    const { luc, nights } = await acme()
    await nights(
      ['FR', 'Paris', 2988507, 21_000],
      ['GB', 'London', 2643743, 26_000],
      ['SG', 'Singapore', 1880252, 28_000],
      ['CH', 'Lugano', 2659836, 19_000],
      ['CH', 'Basel', 2661604, 19_000],
      ['CH', 'Hinterpfupfikon', null, 9_000],
    )
    expect(namesOf(await luc.read('/places'))).toEqual([
      ...['Geneva', 'Basel', 'Zurich', 'Paris', 'London', 'Lisbon', 'New York', 'Singapore'],
    ])
    // The search finds the rest, also a town that is in no list but that of the company.
    expect((await luc.read('/places?q=hinter')).places[0]).toMatchObject({
      ...{ country: 'CH', city: 'Hinterpfupfikon', cityId: null, night: 9_000 },
    })
  })

  test('works without a policy, and then knows no amount', async () => {
    const { luc } = await company()
    expect(await luc.read('/places')).toEqual({ currency: 'CHF', places: [], elsewhere: null })
    expect(await luc.read('/places?q=Lisbon')).toMatchObject({ places: [{ cityId: LISBON, night: null }] })
  })
})

describe('the sheet that everybody reads', () => {
  test('names the city of the company in the language of the person, and its unit of distance', async () => {
    const { luc, camille, anna } = await acme()
    expect(await luc.read('/policy')).toMatchObject({ from: 'Geneva', distanceUnit: 'km', ask: null })
    expect(await camille.read('/policy')).toMatchObject({ from: 'Genève', rules: { city: geneva } })
    expect(await anna.read('/policy?language=de')).toMatchObject({ from: 'Genf' })
  })
})

describe('where somebody wants to go', () => {
  test('is in no line of the log', async () => {
    const { luc } = await acme()
    lines.length = 0
    await luc.read('/places?q=Ouagadougou')
    await luc.trip(`city=${LISBON}&leavesOn=2031-05-17`)
    await luc.send('GET', '/policy/trip?country=ZZ&town=Ouagadougou')
    await luc.send('GET', '/policy/trip?city=Ouagadougou')
    expect(lines.length).toBeGreaterThanOrEqual(4)
    const log = lines.join('')
    expect(log).toContain('/api/policy/trip')
    for (const word of ['Ouagadougou', String(LISBON), 'Lisbon', '2031-05-17', 'ZZ']) expect(log).not.toContain(word)
  })

  test.each([
    ['/places?q=Lis', 'the search'],
    ['/policy/trip', 'the slip'],
  ])('is not asked without end: %s', async (url) => {
    const { luc, mia } = await acme()
    const answers = []
    for (let asked = 0; asked <= 120; asked++) answers.push((await luc.send('GET', url)).status)
    expect(answers.slice(0, 120).every((status) => status === 200)).toBe(true)
    expect(answers.at(-1)).toBe(429)
    expect((await mia.send('GET', url)).status).toBe(200)
  })
})
