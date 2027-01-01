import { randomUUID } from 'node:crypto'
import { checkAmounts, type Policy } from '@reimbear/core'
import type { KeptReading, ReadFacts } from '@reimbear/reading'
import { and, eq, isNull } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { createDb, type Db } from '../src/db/client.ts'
import { personSettings, policyAmount, team } from '../src/db/expense-schema.ts'
import { usedFacts } from '../src/policy/used-facts.ts'
import type { FullExpense } from '../src/reports/shapes.ts'
import { type Categories, categoriesOf, makeException, NEW_YORK, writePolicy, ZURICH } from './support/policy.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { answerOf, type ReportCompany, readFields, reportCompany } from './support/report-company.ts'
import { startTestServer } from './support/server.ts'

// What a person changes of the facts that were read on their receipt, and who is told.

let database: TestDatabase
let superDb: Db
let server: Awaited<ReturnType<typeof startTestServer>>
let acme: ReportCompany
let categories: Categories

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

beforeEach(async () => {
  acme = await reportCompany(superDb, server.call)
  categories = await categoriesOf(superDb, acme.id)
})

const sure = <T>(value: T) => ({ value, certain: true })
const unsure = <T>(value: T) => ({ value, certain: false })
const GENEVA = { city: 'Geneva', cityId: 2660646 }
const THREE_NIGHTS: ReadFacts = { city: sure({ name: 'Zurich', id: ZURICH.cityId }), nights: sure(3) }
const FLIGHT: ReadFacts = {
  travelsBy: sure('flight'),
  fromCity: sure({ name: 'Geneva', id: GENEVA.cityId }),
  toCity: sure({ name: 'New York', id: NEW_YORK.cityId }),
  bookedOn: sure('2026-11-20'),
  departsOn: sure('2027-02-15'),
}
const AS_READ = {
  ...{ travelsBy: 'flight', fromCity: 'Geneva', fromCityId: GENEVA.cityId, toCity: 'New York' },
  ...{ toCityId: NEW_YORK.cityId, bookedOn: '2026-11-20', departsOn: '2027-02-15' },
}

/** A lunch of CHF 46.50 as it was read on its receipt, but for this category, these facts and what else was read. */
async function expenseWith(
  facts: ReadFacts | undefined,
  categoryId: string,
  said: object,
  read: Partial<KeptReading> = {},
) {
  const fields: KeptReading = { ...readFields(), ...read, ...(facts && { facts }) }
  const made = await answerOf(
    acme.olga.call('POST', '/expenses', {
      ...{ id: randomUUID(), spentOn: '2026-12-01', merchant: 'Café du Port', country: 'CH', currency: 'CHF' },
      ...{ amount: 4650, lines: [{ vatRate: 810, gross: 4650, vat: 348 }], receiptId: await acme.receipt(fields) },
      ...{ categoryId, ...said },
    }),
  )
  expect(made.status, JSON.stringify(made.body)).toBe(201)
  return made.body
}

type Flag = { kind: string; detail?: { fields: { field: string; read: string | null; sent: string }[] } }
/** Each field that is flagged: how, its name, what was read, and what was sent. */
const fieldsIn = (findings: Flag[]) =>
  findings
    .filter(({ kind }) => !kind.startsWith('policy-'))
    .flatMap(({ kind, detail }) => (detail?.fields ?? []).map(({ field, read, sent }) => [kind, field, read, sent]))

const flagged = async (...expense: Parameters<typeof expenseWith>) => fieldsIn((await expenseWith(...expense)).findings)

/** Sends an expense on its own. */
async function send({ id, version }: { id: string; version: number }) {
  const body = { expenses: [{ id, version }], explanations: [] }
  return (await answerOf(acme.olga.call('POST', '/expenses/submit', body))).body.results[0]
}

/** What whoever approves reads of an expense that was sent. */
async function readByMarc({ reportId, code }: { reportId: string; code: string | null }) {
  expect(code).toBeNull()
  const report = (await answerOf(acme.marc.call('GET', `/reports/${reportId}`))).body
  return { report, flags: fieldsIn(report.expenses[0].findings) }
}

describe('where a rule goes by a fact', () => {
  beforeEach(() => writePolicy(acme, categories))

  test('a stay as it was read is not flagged, in whichever language its city is', async () => {
    const said = { ...ZURICH, nights: 3 }
    expect(await flagged(THREE_NIGHTS, categories.hotels, said)).toEqual([])
    expect(await flagged(THREE_NIGHTS, categories.hotels, { ...said, city: 'Zurigo' })).toEqual([])
  })

  test('another city and other nights are, with what was read', async () => {
    expect(await flagged(THREE_NIGHTS, categories.hotels, { ...GENEVA, nights: 4 })).toEqual([
      ['differs-from-reading', 'city', 'Zurich', 'Geneva'],
      ['differs-from-reading', 'nights', '3', '4'],
    ])
    expect(await flagged(THREE_NIGHTS, categories.hotels, { city: 'Zürich', nights: 3 })).toEqual([])
  })

  test('a city and nights that were typed are, for every bill of a hotel prints them', async () => {
    expect(await flagged({}, categories.hotels, { ...ZURICH, nights: 2 })).toEqual([
      ['typed-by-hand', 'city', null, 'Zurich'],
      ['typed-by-hand', 'nights', null, '2'],
    ])
  })

  test('what was read and is no longer said is told, and nothing is above a limit', async () => {
    expect(await flagged(THREE_NIGHTS, categories.hotels, {})).toEqual([
      ['differs-from-reading', 'city', 'Zurich', ''],
      ['differs-from-reading', 'nights', '3', ''],
    ])
    const sent = await readByMarc(await send(await expenseWith(THREE_NIGHTS, categories.hotels, ZURICH)))
    expect(sent.flags).toEqual([['differs-from-reading', 'nights', '3', '']])
    expect(sent.report.expenses[0]).toMatchObject({
      findings: [{ kind: 'differs-from-reading' }],
      policy: { amounts: [{ missing: ['nights'], above: null }] },
    })
    // Of an expense in which nothing was entered yet, nothing was taken out.
    const nothing = { ...{ merchant: null, spentOn: null, amount: null, lines: [] } }
    expect(await flagged(THREE_NIGHTS, categories.hotels, nothing)).toEqual([])
  })

  test('a flight of which nobody says any more that it was one is told, in every category', async () => {
    const gone = (...names: [string, string][]) => names.map(([name, read]) => ['differs-from-reading', name, read, ''])
    const ofTheWay = gone(
      ...([
        ['fromCity', 'Geneva'],
        ['toCity', 'New York'],
        ['bookedOn', '2026-11-20'],
        ['departsOn', '2027-02-15'],
      ] as [string, string][]),
    )
    const by = gone(['travelsBy', 'flight'])
    expect(await flagged(FLIGHT, categories.journeys, {})).toEqual([...by, ...ofTheWay])
    expect(await flagged(FLIGHT, categories.taxi, {})).toEqual(by)
    // A category for flights alone says it by itself.
    expect(await flagged(FLIGHT, categories.flights, {})).toEqual(ofTheWay)
  })

  test('to say which city of a name it is, is no change, as long as it is in the country that was read', async () => {
    const facts: ReadFacts = { city: sure({ name: 'Frankfurt', id: null, country: 'DE' }), nights: sure(1) }
    const frankfurt = { city: 'Frankfurt am Main', cityId: 2925533, nights: 1 }
    expect(await flagged(facts, categories.hotels, frankfurt)).toEqual([])
    expect(await flagged(facts, categories.hotels, { city: 'Frankfurt', nights: 1 })).toEqual([])
    expect(await flagged(facts, categories.hotels, { ...ZURICH, nights: 1 })).toEqual([
      ['differs-from-reading', 'city', 'Frankfurt', 'Zurich'],
    ])
  })

  test.each([
    ['Halle', 'DE', { city: 'Halle (Saale)', cityId: 2911522 }, null],
    ['Halle', 'DE', { city: 'Halle', cityId: 2911520 }, null],
    ['Halle', 'DE', { city: 'Halle', cityId: 2796696 }, ['Halle, DE', 'Halle, Provincie Vlaams-Brabant, BE']],
    ['Santiago', 'ES', { city: 'Santiago', cityId: 3871336 }, ['Santiago, ES', 'Santiago, CL']],
    ['Kingston', 'US', { city: 'Kingston', cityId: 3489854 }, ['Kingston, US', 'Kingston, JM']],
    [
      'Santa Cruz',
      'US',
      { city: 'Santa Cruz de la Sierra', cityId: 3904906 },
      ['Santa Cruz', 'Santa Cruz de la Sierra'],
    ],
  ])('%s in %s and %o', async (name, country, city, change) => {
    const facts: ReadFacts = { city: sure({ name, id: null, country }), nights: sure(1) }
    expect(await flagged(facts, categories.hotels, { ...city, nights: 1 })).toEqual(
      change === null ? [] : [['differs-from-reading', 'city', ...change]],
    )
  })

  test('a city that was typed is the one of its name in the country of the purchase', async () => {
    const facts: ReadFacts = { city: sure({ name: 'Valencia', id: 2509954 }), nights: sure(1) }
    const inVenezuela = { country: 'VE', lines: [], city: 'Valencia', nights: 1 }
    expect((await flagged(facts, categories.hotels, inVenezuela)).filter(([, field]) => field === 'city')).toEqual([
      ['differs-from-reading', 'city', 'Valencia, ES', 'Valencia, VE'],
    ])
  })

  describe('of a city that the list does not tell from another one of its name', () => {
    /** The amounts for a night: in the country of the hotel, where the seller is, and in these cities. */
    const withNights = async (amounts: Record<string, number>, cities: object[] = []) => {
      const ofCountries = Object.entries(amounts).map(([country, amount]) => ({ country, amount }))
      const places = [...ofCountries, ...cities].map((place) => ({ city: null, cityId: null, ...place }))
      expect((await acme.adam.call('PUT', '/policy/places', { mode: 'replace', places })).statusCode).toBe(200)
    }
    /** One night that was read in this city, and bought from a seller in this country. */
    const nightIn = (name: string, country: string, seller: string, said: object = {}) => {
      const facts: ReadFacts = { city: sure({ name, id: null, country }), nights: sure(1) }
      const abroad = { country: seller, lines: undefined, taxes: [] }
      const read = { country: sure(seller), taxes: sure([]) }
      // The form fills such a city in by its name alone.
      return expenseWith(facts, categories.hotels, { ...abroad, city: name, nights: 1, ...said }, read)
    }
    const limitOf = ({ policy }: { policy: { amounts: { allowed: { country: string; amount: number }[] }[] } }) =>
      policy.amounts.flatMap(({ allowed }) => allowed.map(({ country, amount }) => [country, amount]))

    test.each([
      ['Frankfurt', 'DE', 'NL'],
      ['Birmingham', 'US', 'GB'],
      ['Kingston', 'US', 'JM'],
    ])('%s in %s has the limit of that country, also when it was sold from %s', async (name, country, seller) => {
      await withNights({ [country]: 25_000, [seller]: 3_000 })
      const within = await nightIn(name, country, seller)
      expect(limitOf(within)).toEqual([[country, 25_000]])
      const { report, flags } = await readByMarc(await send(within))
      expect(flags).toEqual([])
      expect(report.expenses[0].findings).toEqual([])

      await withNights({ [country]: 3_000, [seller]: 25_000 })
      const above = await nightIn(name, country, seller)
      expect(limitOf(above)).toEqual([[country, 3_000]])
      expect(above.findings).toMatchObject([{ kind: 'policy-amount' }])
    })

    test('the number that the person chooses goes before what was read', async () => {
      await withNights({ DE: 3_000, NL: 25_000 })
      const chosen = await nightIn('Frankfurt', 'DE', 'NL', { city: 'Frankfurt am Main', cityId: 2925533 })
      expect(limitOf(chosen)).toEqual([['DE', 3_000]])
      const kingston = await nightIn('Kingston', 'US', 'JM', { cityId: 3489854 })
      expect(fieldsIn(kingston.findings)).toEqual([['differs-from-reading', 'city', 'Kingston, US', 'Kingston, JM']])
    })

    /** A night in such a city, whose reading took the country of the hotel for that of the seller, and was corrected. */
    const correctedTo = (country: string, name: string, readIn: string) => {
      const facts: ReadFacts = { city: sure({ name, id: null, country: readIn }), nights: sure(1) }
      const said = { country, lines: undefined, taxes: [], city: name, nights: 1 }
      return expenseWith(facts, categories.hotels, said, { country: sure(readIn), taxes: sure([]) })
    }

    test('whoever corrects the country of the purchase moves a city that the list has there, and that is told', async () => {
      await withNights({ US: 25_000, GB: 3_000 })
      const moved = await correctedTo('GB', 'Birmingham', 'US')
      expect(limitOf(moved)).toEqual([['GB', 3_000]])
      expect(fieldsIn(moved.findings)).toEqual([
        ['differs-from-reading', 'country', 'US', 'GB'],
        ['differs-from-reading', 'city', 'Birmingham, US', 'Birmingham, GB'],
      ])
    })

    test.each([
      [{ DE: 25_000, NL: 3_000 }, ['DE', 25_000]],
      [{ DE: 3_000, NL: 25_000 }, ['NL', 25_000]],
    ])('and leaves open where any other one is, with the more generous amount: %o', async (amounts, limit) => {
      await withNights(amounts)
      const corrected = await correctedTo('NL', 'Frankfurt', 'DE')
      expect(limitOf(corrected)).toEqual([limit])
      // The person corrected the seller, and said nothing else of the hotel.
      expect(fieldsIn(corrected.findings)).toEqual([['differs-from-reading', 'country', 'DE', 'NL']])
      expect(corrected.findings).toHaveLength(1)
    })

    test('a meal was where its seller is, also once that country was corrected', async () => {
      const facts: ReadFacts = { meal: sure('dinner'), city: sure({ name: 'Frankfurt', id: null, country: 'PT' }) }
      const said = { country: 'NL', lines: undefined, taxes: [], city: 'Frankfurt', meal: 'dinner', people: 1 }
      const read = { country: sure('PT'), taxes: sure([]) }
      const [meal] = (await expenseWith(facts, categories.meals, said, read)).policy.amounts
      expect(meal.allowed).toMatchObject([
        { unit: 'meal', by: 'everywhere', amount: 4_500 },
        { unit: 'day', by: 'everywhere' },
      ])
    })

    describe('and that can be one with an amount of its own', () => {
      const MAIN = { country: 'DE', city: 'Frankfurt am Main', cityId: 2925533 }
      const blocking = () => writePolicy(acme, categories, (sheet) => ({ ...sheet, hotels: { level: 'block' } }))

      test.each([
        ['warns', 'DE'],
        ['warns', 'NL'],
        ['blocks', 'DE'],
        ['blocks', 'NL'],
      ])('has the more generous amount where the rule %s, sold from %s', async (rule, seller) => {
        if (rule === 'blocks') await blocking()
        await withNights({ DE: 3_000, NL: 1_000 }, [{ ...MAIN, amount: 25_000 }])
        const within = await nightIn('Frankfurt', 'DE', seller)
        expect(within).toMatchObject({ missing: [], findings: [] })
        expect(within.policy.amounts).toMatchObject([{ missing: [], allowed: [{ by: 'city', amount: 25_000 }] }])
        const { report } = await readByMarc(await send(within))
        expect(report.expenses[0].findings).toEqual([])
      })

      test('is held to what is above both amounts', async () => {
        await blocking()
        await withNights({ DE: 3_000 }, [{ ...MAIN, amount: 2_000 }])
        const above = await nightIn('Frankfurt', 'DE', 'DE')
        expect(limitOf(above)).toEqual([['DE', 3_000]])
        expect((await send(above)).code).toBe('RULE_BLOCKS')
      })

      test('is not checked where only that city has an amount, and can be sent', async () => {
        await blocking()
        await withNights({}, [{ ...MAIN, amount: 3_000 }])
        // The amount for everywhere else stays when the places are replaced.
        const ofAcme = and(eq(policyAmount.companyId, acme.id), eq(policyAmount.subject, 'night'))
        await superDb.delete(policyAmount).where(and(ofAcme, isNull(policyAmount.country)))
        const unsure = await nightIn('Frankfurt', 'DE', 'DE')
        expect(unsure).toMatchObject({ missing: [], findings: [], policy: { amounts: [{ missing: ['city'] }] } })
        const { report } = await readByMarc(await send(unsure))
        expect(report.expenses[0].policy.amounts).toMatchObject([{ missing: ['city'], above: null }])
      })

      test('has the amount of the team for that city', async () => {
        await withNights({ DE: 3_000 }, [{ ...MAIN, amount: 3_500 }])
        const teamId = randomUUID()
        await superDb.insert(team).values({ id: teamId, companyId: acme.id, name: 'Night shift' })
        await superDb.update(personSettings).set({ teamId }).where(eq(personSettings.userId, acme.olga.id))
        await makeException(acme, teamId, { subject: 'night', ...MAIN, amount: 25_000 })
        const { policy } = await nightIn('Frankfurt', 'DE', 'DE')
        expect(policy.amounts).toMatchObject([{ allowed: [{ amount: 25_000, isOfTeam: true }], above: null }])
      })

      test('is that city for somebody who typed its name without a receipt that says so', async () => {
        await withNights({ DE: 3_000 }, [{ ...MAIN, amount: 25_000 }])
        const typed = { country: 'DE', lines: undefined, taxes: [], city: 'Frankfurt', nights: 1 }
        expect(limitOf(await expenseWith({}, categories.hotels, typed))).toEqual([['DE', 25_000]])
      })

      test('has the most generous amount of two cities with that very name', async () => {
        const portland = { country: 'US', city: 'Portland' }
        const [maine, oregon] = [4975802, 5746545]
        for (const [one, other] of [
          [4_000, 25_000],
          [25_000, 4_000],
        ]) {
          const cities = [
            { ...portland, cityId: maine, amount: one },
            { ...portland, cityId: oregon, amount: other },
          ]
          await withNights({ US: 3_000 }, cities)
          expect(limitOf(await nightIn('Portland', 'US', 'US'))).toEqual([['US', 25_000]])
        }
      })

      test('has the amount of the country where the policy has only other cities', async () => {
        const others = [
          { country: 'DE', city: 'Munich', cityId: 2867714, amount: 25_000 },
          { country: 'DE', city: 'Frank', cityId: null, amount: 25_000 },
        ]
        await withNights({ DE: 3_000 }, others)
        expect(limitOf(await nightIn('Frankfurt', 'DE', 'DE'))).toEqual([['DE', 3_000]])
      })
    })

    test('a name that was typed again without its number is the city that was read', async () => {
      await withNights({ ES: 3_000, CH: 25_000 })
      // The list has a Valencia in Spain and one in Venezuela, and none in Switzerland, where this was paid.
      const facts: ReadFacts = { city: sure({ name: 'Valencia', id: 2509954 }), nights: sure(1) }
      const typed = await expenseWith(facts, categories.hotels, { city: 'Valencia', nights: 1 })
      expect(limitOf(typed)).toEqual([['ES', 3_000]])
      expect(fieldsIn(typed.findings)).toEqual([])
    })
  })

  test('another meal is, for somebody who ate alone', async () => {
    const facts: ReadFacts = { meal: sure('lunch') }
    expect(await flagged(facts, categories.meals, { meal: 'lunch', people: 1 })).toEqual([])
    expect(await flagged(facts, categories.meals, { meal: 'dinner', people: 1 })).toEqual([
      ['differs-from-reading', 'meal', 'lunch', 'dinner'],
    ])
    // With guests, every meal has the same limit.
    expect(await flagged(facts, categories.meals, { meal: 'dinner', people: 3 })).toEqual([])
    // Most receipts do not tell the meal, and the person was asked for it.
    expect(await flagged({}, categories.meals, { meal: 'dinner', people: 1 })).toEqual([])
  })

  test('another city of a meal is, where the meals have an amount for a country', async () => {
    const facts: ReadFacts = { meal: sure('dinner'), city: sure({ name: 'Lisbon', id: 2267057 }) }
    const inLisbon = { meal: 'dinner', people: 1, city: 'Lisbon', cityId: 2267057 }
    const toGeneva = [['differs-from-reading', 'city', 'Lisbon', 'Geneva']]
    expect(await flagged(facts, categories.meals, inLisbon)).toEqual([])
    const moved = await expenseWith(facts, categories.meals, { ...inLisbon, ...GENEVA })
    expect((await readByMarc(await send(moved))).flags).toEqual(toGeneva)
    expect(await flagged(facts, categories.meals, { ...inLisbon, city: null, cityId: null })).toEqual([
      ['differs-from-reading', 'city', 'Lisbon', ''],
    ])
    // Many restaurants print no city, so to type it is nothing to tell.
    expect(await flagged({ meal: sure('dinner') }, categories.meals, inLisbon)).toEqual([])

    const ofDay = (country: string | null, day: number) => ({
      ...{ country, breakfast: null, lunch: null, dinner: null, day },
    })
    const withMeals = (...amounts: object[]) =>
      writePolicy(acme, categories, (sheet) => ({ ...sheet, meals: { level: 'warn', amounts } }))
    await withMeals(ofDay(null, 8000), ofDay('PT', 5500))
    expect(await flagged(facts, categories.meals, { ...inLisbon, ...GENEVA })).toEqual(toGeneva)
    // The amount of a day is the same for each of its meals, and everywhere.
    expect(await flagged(facts, categories.meals, { ...inLisbon, meal: 'lunch' })).toEqual([])
    await withMeals(ofDay(null, 8000))
    expect(await flagged(facts, categories.meals, { ...inLisbon, ...GENEVA })).toEqual([])
  })

  test('a journey that is no longer what was read is, and the answer to what nobody could read is not', async () => {
    expect(await flagged(FLIGHT, categories.journeys, AS_READ)).toEqual([])
    expect(
      await flagged(FLIGHT, categories.journeys, {
        ...AS_READ,
        toCity: 'Lisbon',
        toCityId: 2267057,
        bookedOn: '2026-11-02',
      }),
    ).toEqual([
      ['differs-from-reading', 'toCity', 'New York', 'Lisbon'],
      ['differs-from-reading', 'bookedOn', '2026-11-20', '2026-11-02'],
    ])
    const { bookedOn: _, ...invoice } = FLIGHT
    expect(await flagged(invoice, categories.journeys, AS_READ)).toEqual([])
  })

  test('a flight that is called a train is, in every category', async () => {
    for (const category of [categories.journeys, categories.taxi]) {
      expect(await flagged(FLIGHT, category, { travelsBy: 'train' })).toEqual([
        ['differs-from-reading', 'travelsBy', 'flight', 'train'],
      ])
    }
    const train: ReadFacts = { travelsBy: sure('train') }
    expect(await flagged(train, categories.journeys, { travelsBy: 'train' })).toEqual([])
  })

  test('a reading from before there were policies says nothing of them', async () => {
    expect(await flagged(undefined, categories.hotels, { ...ZURICH, nights: 2 })).toEqual([])
    expect(await flagged(undefined, categories.journeys, AS_READ)).toEqual([])
  })

  test('a fact that no rule goes by in this category is nobody’s business', async () => {
    expect(await flagged(THREE_NIGHTS, categories.training, { ...GENEVA, nights: 1 })).toEqual([])
  })
})

test('where the rules only inform, or there is no policy, nobody is told of a changed fact', async () => {
  const changed = async () => [
    ...(await flagged(THREE_NIGHTS, categories.hotels, { ...GENEVA, nights: 1 })),
    ...(await flagged({ meal: sure('lunch') }, categories.meals, { meal: 'dinner', people: 1 })),
    ...(await flagged(FLIGHT, categories.journeys, { ...AS_READ, departsOn: '2027-03-01' })),
  ]
  expect(await changed()).toEqual([])
  await writePolicy(acme, categories, (sheet) => ({
    ...sheet,
    ...{ meals: { ...sheet.meals, level: 'inform' }, hotels: { level: 'inform' } },
    longFlight: { ...sheet.longFlight, level: 'inform' },
  }))
  expect(await changed()).toEqual([])
})

describe('a fact that was hard to read', () => {
  const stay: ReadFacts = { city: unsure({ name: 'Zurich', id: ZURICH.cityId }), nights: unsure(3) }
  beforeEach(() => writePolicy(acme, categories))

  test('waits for the person like any other field, and whoever approves reads that it was confirmed', async () => {
    const draft = await expenseWith(stay, categories.hotels, { ...ZURICH, nights: 3 })
    expect(draft.findings).toEqual([])
    expect(await send(draft)).toMatchObject({ code: 'UNCONFIRMED_FIELDS', fields: ['city', 'nights'] })
    const confirm = async (version: number, confirmedFields: string[]) =>
      (await answerOf(acme.olga.call('PATCH', `/expenses/${draft.id}`, { version, confirmedFields }))).body
    const half = await confirm(draft.version, ['city'])
    expect(await send(half)).toMatchObject({ code: 'UNCONFIRMED_FIELDS', fields: ['nights'] })
    const whole = await confirm(half.version, ['city', 'nights'])
    expect((await readByMarc(await send(whole))).flags).toEqual([
      ['doubted-by-reading', 'city', 'Zurich', 'Zurich'],
      ['doubted-by-reading', 'nights', '3', '3'],
    ])
  })

  test('is a change once it was corrected', async () => {
    const said = { ...ZURICH, nights: 2, confirmedFields: ['city', 'nights'] }
    expect((await readByMarc(await send(await expenseWith(stay, categories.hotels, said)))).flags).toEqual([
      ['differs-from-reading', 'nights', '3', '2'],
      ['doubted-by-reading', 'city', 'Zurich', 'Zurich'],
    ])
  })

  test('is asked about in a report too', async () => {
    const draft = await expenseWith(stay, categories.hotels, { ...ZURICH, nights: 3 })
    const reportId = randomUUID()
    const made = await answerOf(
      acme.olga.call('POST', '/reports', { id: reportId, title: 'Zurich', expenseIds: [draft.id] }),
    )
    expect(made.status, JSON.stringify(made.body)).toBe(201)
    const { version } = (await answerOf(acme.olga.call('GET', `/reports/${reportId}`))).body
    expect(
      await answerOf(acme.olga.call('POST', `/reports/${reportId}/submit`, { version, explanations: [] })),
    ).toMatchObject({
      status: 422,
      body: { code: 'UNCONFIRMED_FIELDS', expenses: [{ id: draft.id, fields: ['city', 'nights'] }] },
    })
  })

  test('holds nobody up where nothing is said of it, which an older app cannot, and that is told', async () => {
    const draft = await expenseWith(stay, categories.hotels, {})
    expect((await readByMarc(await send(draft))).flags).toEqual([
      ['differs-from-reading', 'city', 'Zurich', ''],
      ['differs-from-reading', 'nights', '3', ''],
    ])
  })

  test('nor where no rule goes by it, nor without a policy', async () => {
    const said = { ...ZURICH, nights: 3 }
    const isSent = async (category: string) => (await send(await expenseWith(stay, category, said))).code === null
    expect(await isSent(categories.training)).toBe(true)
    await writePolicy(acme, categories, (sheet) => ({ ...sheet, hotels: { level: 'inform' } }))
    expect(await isSent(categories.hotels)).toBe(true)
  })
})

test('a meal with guests goes by its place where the amount for guests does, and by nothing else that is read', () => {
  const everywhere = { country: null, city: null, cityId: null }
  const off = { level: null, days: null, travelClass: null }
  const policy: Policy = {
    ...{ meals: { level: 'warn' }, guests: { level: 'warn' }, hotels: { level: null }, limits: [] },
    ...{ hotelBooking: { level: null, days: null }, shortFlight: off, longFlight: off, longFlightFromKm: 3500 },
    ...{ train: { level: null, travelClass: null }, exceptions: [] },
    amounts: [
      { ...everywhere, subject: 'guests', amount: 8000 },
      { ...everywhere, subject: 'dinner', amount: 4500 },
      { ...everywhere, country: 'PT', subject: 'dinner', amount: 3500 },
    ],
  }
  const used = (people: number | null, more: Partial<Policy> = {}) =>
    usedFacts({ ...policy, ...more }, 'meal', { row: { people }, trip: null, reading: null } as unknown as FullExpense)
  const placed = { exceptions: [{ ...everywhere, country: 'PT', subject: 'guests' as const, amount: 6000 }] }
  expect(used(1)).toEqual(['meal', 'city'])
  expect(used(null)).toEqual(['meal', 'city'])
  expect(used(4)).toEqual([])
  expect(used(4, placed)).toEqual(['city'])
  expect(used(4, { ...placed, guests: { level: 'inform' } })).toEqual([])
  expect(used(null, { ...placed, meals: { level: null } })).toEqual(['city'])

  // That is what the amounts do: with guests, neither the meal nor the place changes the answer.
  const answer = (meal: 'lunch' | 'dinner', country: string) =>
    checkAmounts(policy, {
      ...{ id: 'a', subject: 'meal', category: null, spentOn: '2026-12-01', companyAmount: 4650, nights: null },
      ...{ people: 4, city: null, cityId: null, meal, country },
    }).map(({ above, allowed }) => [above, allowed.map(({ limit }) => limit)])
  expect(answer('lunch', 'PT')).toEqual(answer('dinner', 'CH'))
})

test('whoever approves opens an expense whose nights were changed, and sees both numbers', async () => {
  await writePolicy(acme, categories)
  const receiptId = await acme.receipt({ ...readFields(), facts: THREE_NIGHTS } as KeptReading)
  const id = randomUUID()
  const made = await answerOf(
    acme.olga.call('POST', '/expenses', {
      ...{ id, spentOn: '2026-12-01', merchant: 'Café du Port', country: 'CH', currency: 'CHF', amount: 4650 },
      ...{ lines: [{ vatRate: 810, gross: 4650, vat: 348 }], receiptId, categoryId: categories.hotels },
      ...{ ...ZURICH, nights: 5 },
    }),
  )
  const expenses = [{ id, version: made.body.version }]
  const sent = await answerOf(acme.olga.call('POST', '/expenses/submit', { expenses, explanations: [] }))
  const [{ reportId, code }] = sent.body.results
  expect(code).toBeNull()
  const report = (await answerOf(acme.marc.call('GET', `/reports/${reportId}`))).body
  expect(report.expenses[0].findings).toMatchObject([
    { kind: 'differs-from-reading', detail: { fields: [{ field: 'nights', read: '3', sent: '5' }] } },
  ])
  const together = await answerOf(
    acme.marc.call('POST', '/approvals/approve', { reports: [{ id: reportId, version: report.version }] }),
  )
  expect(together.body.results).toMatchObject([{ code: 'OPEN_IT_FIRST' }])
})
