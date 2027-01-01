import { randomUUID } from 'node:crypto'
import { and, eq, inArray, isNull } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { createDb, type Db } from '../src/db/client.ts'
import {
  expense,
  personSettings,
  policyAmount,
  report,
  reportSubmission,
  ruleFinding,
  team,
} from '../src/db/expense-schema.ts'
import { type ExpenseInput, seedCategory, seedExpense, seedManager, seedReport } from './support/expenses.ts'
import { seedMember } from './support/identity.ts'
import { lockLog, untilWaiting } from './support/locks.ts'
import { type Categories, categoriesOf, costs, makeException, NEW_YORK, writePolicy, ZURICH } from './support/policy.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { seedRates } from './support/purchases.ts'
import { answerOf, type Colleague, type ReportCompany, refused, reportCompany } from './support/report-company.ts'
import { startTestServer } from './support/server.ts'

let database: TestDatabase
let superDb: Db
let server: Awaited<ReturnType<typeof startTestServer>>
/** Every test has a company of its own, with the policy of the approved screens. */
let acme: ReportCompany
let categories: Categories
let olga: Colleague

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
  olga = acme.olga
  categories = await categoriesOf(superDb, acme.id)
  await writePolicy(acme, categories)
})

const read = async (id: string) => (await answerOf(olga.call('GET', `/expenses/${id}`))).body
const readReport = async (id: string, who: Colleague) => (await answerOf(who.call('GET', `/reports/${id}`))).body
const versionOf = async (table: typeof expense | typeof report, id: string) =>
  (await superDb.select({ version: table.version }).from(table).where(eq(table.id, id)))[0]?.version ?? 0
/** Sends one expense on its own, and gives the report that was made for it, or why it was not sent. */
async function sendAlone(id: string, text?: string, who = olga) {
  const explanations = text === undefined ? [] : [{ expenseId: id, kind: 'policy-amount', text }]
  const body = { expenses: [{ id, version: await versionOf(expense, id) }], explanations }
  const sent = await answerOf(who.call('POST', '/expenses/submit', body))
  expect(sent.status).toBe(200)
  return sent.body.results[0]
}
const sent = async (input: ExpenseInput) => {
  const id = await acme.expense(input)
  const { reportId, code } = await sendAlone(id)
  expect(code).toBeNull()
  return { id, reportId: reportId as string }
}
async function draftOf(...expenseIds: string[]): Promise<string> {
  const id = randomUUID()
  expect((await olga.call('POST', '/reports', { id, title: 'Lyon', expenseIds })).statusCode).toBe(201)
  return id
}
const submit = async (id: string) =>
  answerOf(olga.call('POST', `/reports/${id}/submit`, { version: await versionOf(report, id), explanations: [] }))
const findingsOf = (...ids: string[]) =>
  superDb
    .select()
    .from(ruleFinding)
    .where(and(inArray(ruleFinding.expenseId, ids), inArray(ruleFinding.kind, ['policy-amount', 'policy-booking'])))

const meal = (kind: 'breakfast' | 'lunch' | 'dinner', amount: number, more: ExpenseInput = {}) =>
  costs(amount, { categoryId: categories.meals, meal: kind, people: 1, merchant: `The ${kind}`, ...more })
const hotel = (amount: number, more: ExpenseInput = {}) =>
  costs(amount, { categoryId: categories.hotels, ...ZURICH, nights: 1, ...more })
const taxi = (amount: number, more: ExpenseInput = {}) => costs(amount, { categoryId: categories.taxi, ...more })
const phone = (amount: number, more: ExpenseInput = {}) => costs(amount, { categoryId: categories.phone, ...more })
/** The day that is this many days from now, in Zurich. */
const inDays = (days: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich' }).format(new Date(Date.now() + days * 86_400_000))

describe('the approved form', () => {
  test('a hotel within the limit, and one above it', async () => {
    const within = await read(await acme.expense(hotel(20_500)))
    expect(within.policy).toMatchObject({
      currency: 'CHF',
      booking: null,
      amounts: [
        {
          ...{ rule: 'hotels', level: 'warn', missing: [], above: null },
          allowed: [{ unit: 'night', amount: 22_000, times: 1, limit: 22_000, by: 'city', city: 'Zurich' }],
        },
      ],
    })
    expect(within.findings).toEqual([])
    const id = await acme.expense(hotel(25_800))
    const above = await read(id)
    // 258.00 is 38.00 above 220.00, which is 17.3%.
    expect(above.policy.amounts).toMatchObject([
      { above: { unit: 'night', excess: 3_800, percent: 17 }, allowed: [{ counted: 25_800 }] },
    ])
    expect(above.policy.amounts[0].allowed[0].parts).toEqual([
      { expenseId: id, name: 'Café du Port', spentOn: '2026-12-09', meal: null, amount: 25_800 },
    ])
    expect(above.findings).toMatchObject([
      {
        ...{ kind: 'policy-amount', level: 'warn', explanation: null },
        detail: { fields: [], policy: { city: 'Zurich', limit: 22_000, counted: 25_800, excess: 3_800, percent: 17 } },
      },
    ])
    expect(above.ask).toBeNull()
  })

  test('a dinner with which the whole day is above, and how the sum is made', async () => {
    const breakfast = await acme.expense(meal('breakfast', 1_700))
    const { id: lunch } = await sent(meal('lunch', 2_900))
    const dinner = await acme.expense(meal('dinner', 4_300))
    // 17.00 + 29.00 + 43.00 = 89.00, which is 9.00 above 80.00, or 11.25%.
    const { policy, findings } = await read(dinner)
    expect(policy.amounts).toMatchObject([
      {
        ...{ rule: 'meals', above: { unit: 'day', excess: 900, percent: 11 } },
        allowed: [
          { unit: 'meal', meal: 'dinner', limit: 4_500, counted: 4_300 },
          { unit: 'day', limit: 8_000, counted: 8_900 },
        ],
      },
    ])
    expect(policy.amounts[0].allowed[1].parts).toEqual([
      { expenseId: breakfast, name: 'The breakfast', spentOn: '2026-12-09', meal: 'breakfast', amount: 1_700 },
      { expenseId: lunch, name: 'The lunch', spentOn: '2026-12-09', meal: 'lunch', amount: 2_900 },
      { expenseId: dinner, name: 'The dinner', spentOn: '2026-12-09', meal: 'dinner', amount: 4_300 },
    ])
    expect(findings).toMatchObject([{ kind: 'policy-amount', detail: { policy: { others: 2, excess: 900 } } }])
    // Those before it are not asked about.
    expect((await read(breakfast)).findings).toEqual([])
  })

  test('a flight that was booked late, and one of which that is not certain', async () => {
    const way = { travelsBy: 'flight', fromCity: 'Genève', fromCityId: 2660646, toCity: 'New York', toCityId: 5128581 }
    const flight = async (body: object) => {
      const id = randomUUID()
      const made = await answerOf(
        olga.call('POST', '/expenses', { id, categoryId: categories.journeys, ...way, departsOn: inDays(12), ...body }),
      )
      expect(made.status).toBe(201)
      return made.body
    }
    const late = await flight({ bookedOn: inDays(0) })
    expect(late).toMatchObject({ distanceKm: 6_218, fromCity: 'Genève', departsOn: inDays(12) })
    expect(late.policy.booking).toEqual({
      ...{ level: 'warn', flight: 'long', asked: 30, days: 12, lastDay: inDays(-18), late: true, missing: [] },
    })
    expect(late.findings).toMatchObject([
      { kind: 'policy-booking', detail: { policy: { from: 'Genève', to: 'New York', distanceKm: 6_218, days: 12 } } },
    ])
    const unsure = await flight({ spentOn: inDays(0) })
    expect(unsure.policy.booking).toMatchObject({ late: false, days: null, missing: ['booking-day'] })
    expect(unsure.findings).toEqual([])
    const early = await flight({ spentOn: inDays(-20) })
    expect(early.policy.booking).toMatchObject({ late: false, days: 32, missing: [] })
  })

  test('a taxi that a rule stops, with the names of whom to ask', async () => {
    const id = await acme.expense(taxi(7_200))
    const stopped = await read(id)
    expect(stopped.policy.amounts).toMatchObject([
      {
        rule: 'limit',
        level: 'block',
        category: categories.taxi,
        above: { unit: 'expense', excess: 2_200, percent: 44 },
      },
    ])
    expect(stopped.ask).toEqual({ manager: 'Marc', administrators: ['Adam'] })
    expect(await sendAlone(id)).toMatchObject({
      ...{ reportId: null, code: 'RULE_BLOCKS' },
      findings: [
        {
          kind: 'policy-amount',
          level: 'block',
          rule: { rule: 'limit', max: 5_000 },
          detail: { policy: { excess: 2_200 } },
        },
      ],
    })
    // Nothing of it stays.
    expect(await findingsOf(id)).toEqual([])
    expect((await superDb.select().from(expense).where(eq(expense.id, id)))[0]?.policyAnswers).toBeNull()
    expect((await sendAlone(await acme.expense(taxi(5_000)))).code).toBeNull()
  })
})

describe('whoever approves', () => {
  test('reads the sum and the reason, and not what else is in the sum', async () => {
    await sent(meal('breakfast', 1_700))
    await sent(meal('lunch', 2_900))
    const dinner = await acme.expense(meal('dinner', 4_300))
    const { reportId } = await sendAlone(dinner, 'The last table in town')
    const [seen] = (await readReport(reportId, acme.marc)).expenses
    expect(seen.findings).toEqual([
      {
        ...{ kind: 'policy-amount', level: 'warn', otherExpenseId: null, explanation: 'The last table in town' },
        rule: {
          ...{ kind: 'policy-amount', rule: 'meals', category: null, unit: 'day', meal: null, max: 8_000 },
          ...{ currency: 'CHF', by: 'everywhere', country: null, isOfTeam: false },
        },
        detail: {
          fields: [],
          policy: { city: null, times: 1, limit: 8_000, counted: 8_900, excess: 900, percent: 11, others: 2 },
        },
      },
    ])
    expect(seen.policy.amounts[0].allowed[1]).toMatchObject({ unit: 'day', counted: 8_900, limit: 8_000 })
    expect(JSON.stringify(seen)).not.toMatch(/The breakfast|The lunch|"parts"/)

    // The owner still does.
    const own = (await readReport(reportId, olga)).expenses[0]
    expect(own.policy.amounts[0].allowed[1].parts).toMatchObject([
      { name: 'The breakfast' },
      { name: 'The lunch' },
      { name: 'The dinner' },
    ])
    expect((await read(dinner)).policy).toEqual(own.policy)

    await acme.marc.call('POST', `/approvals/${reportId}/approve`, { version: await versionOf(report, reportId) })
    const { expenses } = (await answerOf(acme.alan.call('GET', '/review?limit=10&state=approved'))).body
    expect(expenses).toMatchObject([{ id: dinner, policy: { amounts: [{ above: { excess: 900 } }] } }])
    expect(expenses[0].findings).toMatchObject([{ rule: { max: 8_000 }, detail: { policy: { counted: 8_900 } } }])
    expect(JSON.stringify(expenses)).not.toContain('"parts"')
  })

  test('reads that a limit was not checked, without a mark', async () => {
    const { reportId } = await sent(hotel(90_000, { city: null, cityId: null, nights: null }))
    const { expenses } = await readReport(reportId, acme.marc)
    expect(expenses[0]).toMatchObject({
      findings: [],
      policy: { amounts: [{ rule: 'hotels', missing: ['city', 'nights'], allowed: [], above: null }] },
    })
  })

  test('does not approve an expense together with others when its limit was not checked', async () => {
    const way = {
      travelsBy: 'flight' as const,
      fromCity: 'Genève',
      fromCityId: 2660646,
      toCity: 'New York',
      toCityId: 5128581,
    }
    const { reportId: checked } = await sent(hotel(10_000))
    const { reportId: noNights } = await sent(hotel(90_000, { nights: null }))
    const { reportId: noDeparture } = await sent(costs(60_000, { categoryId: categories.flights, ...way }))
    const { reportId: noRule } = await sent(costs(1_000, {}))
    const { body } = await answerOf(acme.marc.call('GET', '/approvals'))
    // Nothing is held against anybody: there is no finding, and no mark.
    expect(body.reports).toMatchObject([
      { id: noRule, findings: [], flagged: false, notChecked: false },
      { id: noDeparture, findings: [], flagged: false, notChecked: true },
      { id: noNights, findings: [], flagged: false, notChecked: true },
      { id: checked, findings: [], flagged: false, notChecked: false },
    ])
    const seen = async (id: string) => ({ id, version: await versionOf(report, id) })
    const reports = [await seen(checked), await seen(noNights), await seen(noDeparture), await seen(noRule)]
    expect((await answerOf(acme.marc.call('POST', '/approvals/approve', { reports }))).body.results).toEqual([
      { id: checked, code: null },
      { id: noNights, code: 'OPEN_IT_FIRST' },
      { id: noDeparture, code: 'OPEN_IT_FIRST' },
      { id: noRule, code: null },
    ])
    // Whoever opened it can.
    const { version } = await seen(noNights)
    expect((await acme.marc.call('POST', `/approvals/${noNights}/approve`, { version })).statusCode).toBe(200)
  })

  test('is told nothing of a rule that only informs, and nothing of it is kept', async () => {
    const course = await acme.expense(costs(120_000, { categoryId: categories.training }))
    expect((await read(course)).policy.amounts).toMatchObject([{ level: 'inform', above: { excess: 20_000 } }])
    expect((await read(course)).findings).toEqual([])
    const { reportId } = await sendAlone(course)
    expect((await readReport(reportId, acme.marc)).expenses[0]).toMatchObject({ findings: [], policy: null })
    const [kept] = await superDb.select().from(reportSubmission).where(eq(reportSubmission.reportId, reportId))
    expect(JSON.stringify(kept?.content)).not.toContain('inform')
  })

  test('still reads what was said on the day of sending, whatever the rules are since', async () => {
    const { id, reportId } = await sent(hotel(25_800))
    await writePolicy(acme, categories, (sheet) => ({ ...sheet, hotels: { level: null } }))
    const [seen] = (await readReport(reportId, acme.marc)).expenses
    expect(seen).toMatchObject({ findings: [{ level: 'warn' }], policy: { amounts: [{ above: { excess: 3_800 } }] } })
    expect((await read(id)).policy.amounts).toMatchObject([{ rule: 'hotels', allowed: [{ city: 'Zurich' }] }])

    // It comes back and is changed, and whoever decided on it sees the first round as it was.
    const version = await versionOf(report, reportId)
    const back = await acme.marc.call('POST', `/approvals/${reportId}/refuse`, { version, reason: 'Why?' })
    expect(back.statusCode).toBe(200)
    expect(await read(id)).toMatchObject({ policy: null, findings: [] })
    expect((await sendAlone(id)).code).toBeNull()
    expect((await readReport(reportId, acme.marc)).expenses[0]).toMatchObject({ policy: null, findings: [] })
  })
})

describe('a fact that a rule needs', () => {
  const withLevel = (level: 'inform' | 'warn' | 'block') =>
    writePolicy(acme, categories, (sheet) => ({
      ...sheet,
      ...{ meals: { ...sheet.meals, level }, guests: { ...sheet.guests, level }, hotels: { level } },
      limits: [{ categoryId: categories.taxi, unit: 'person', amount: 5_000, level }],
    }))
  const unsaid = (): [ExpenseInput, string[]][] => [
    [hotel(90_000, { nights: null }), ['nights']],
    [hotel(90_000, { city: null, cityId: null }), ['city']],
    [meal('dinner', 90_000, { people: null }), ['people']],
    [meal('dinner', 90_000, { meal: null, people: null }), ['meal', 'people']],
    [meal('dinner', 90_000, { meal: null }), ['meal']],
    [taxi(90_000), ['people']],
  ]

  test('is asked for before sending where the rule blocks, and is no finding', async () => {
    await withLevel('block')
    for (const [input, missing] of unsaid()) {
      const id = await acme.expense(input)
      expect(await read(id)).toMatchObject({ missing, findings: [], ask: null, policy: { amounts: [{ missing }] } })
      expect(await sendAlone(id)).toEqual({ id, reportId: null, code: 'EXPENSES_INCOMPLETE', missing })
    }
    // Once it is given, the limit counts.
    const id = await acme.expense(hotel(90_000, { nights: null }))
    const change = async (body: object) =>
      (await answerOf(olga.call('PATCH', `/expenses/${id}`, { version: await versionOf(expense, id), ...body }))).body
    expect(await change({ nights: 1 })).toMatchObject({ missing: [], findings: [{ level: 'block' }] })
    expect((await sendAlone(id)).code).toBe('RULE_BLOCKS')
    expect(await change({ nights: 5 })).toMatchObject({ missing: [], findings: [] })
    expect((await sendAlone(id)).code).toBeNull()
  })

  test('is asked for and not needed where the rule warns, and leaves no trace where it only informs', async () => {
    for (const level of ['warn', 'inform'] as const) {
      await withLevel(level)
      for (const [input, missing] of unsaid()) {
        const id = await acme.expense(input)
        expect(await read(id)).toMatchObject({ missing: [], findings: [], policy: { amounts: [{ level, missing }] } })
        const { code, reportId } = await sendAlone(id)
        expect(code).toBeNull()
        const [seen] = (await readReport(reportId, acme.marc)).expenses
        expect(seen.findings).toEqual([])
        if (level === 'warn') expect(seen.policy.amounts).toMatchObject([{ level, missing, above: null }])
        else expect(seen.policy).toBeNull()
      }
    }
    const { body } = await answerOf(acme.marc.call('GET', '/approvals'))
    const said = body.reports.map(({ notChecked }: { notChecked: boolean }) => notChecked)
    // From the latest: those of the rule that informs, and then those of the one that warns.
    expect(said).toEqual([...Array(6).fill(false), ...Array(6).fill(true)])
  })

  test('is also needed when only the rule for guests blocks', async () => {
    await writePolicy(acme, categories, (sheet) => ({ ...sheet, guests: { ...sheet.guests, level: 'block' } }))
    const id = await acme.expense(meal('dinner', 90_000, { people: null }))
    expect(await read(id)).toMatchObject({ missing: ['people'] })
    expect(await sendAlone(id)).toMatchObject({ code: 'EXPENSES_INCOMPLETE', missing: ['people'] })
  })

  test('stops a whole report, which names the expense and nothing of the others', async () => {
    await withLevel('block')
    const [good, noNights, noMeal] = [
      await acme.expense(hotel(20_000)),
      await acme.expense(hotel(90_000, { nights: null })),
      await acme.expense(meal('lunch', 2_000, { meal: null, spentOn: '2026-12-10' })),
    ]
    const id = await draftOf(good, noNights, noMeal)
    expect((await readReport(id, olga)).expenses).toMatchObject([
      { missing: [] },
      { missing: ['nights'] },
      { missing: ['meal'] },
    ])
    expect(await submit(id)).toMatchObject({
      status: 422,
      body: {
        code: 'EXPENSES_INCOMPLETE',
        expenses: [
          { id: noNights, missing: ['nights'] },
          { id: noMeal, missing: ['meal'] },
        ],
      },
    })
    expect((await readReport(id, olga)).state).toBe('draft')
  })

  test('is not asked of a trip by car', async () => {
    await withLevel('block')
    for (const categoryId of [categories.hotels, categories.meals, categories.taxi]) {
      const id = await acme.expense(costs(4_200, { kind: 'mileage', merchant: null, tripMetres: 60_000, categoryId }))
      expect(await read(id)).toMatchObject({ missing: [], policy: null })
      expect((await sendAlone(id)).code).toBeNull()
    }
  })
})

describe('several expenses that are sent on their own in one request', () => {
  /** As the list shows them: the newest first. */
  async function unsent(): Promise<{ id: string; version: number; findings: { level: string }[] }[]> {
    return (await answerOf(olga.call('GET', '/expenses?report=none'))).body.expenses
  }
  const sendAll = async (ids: readonly string[], explanations: object[] = []) => {
    const expenses = await Promise.all(ids.map(async (id) => ({ id, version: await versionOf(expense, id) })))
    return (await answerOf(olga.call('POST', '/expenses/submit', { expenses, explanations }))).body.results
  }

  test('keep the finding and the reason where they were shown', async () => {
    const day = [
      await acme.expense(meal('breakfast', 1_700)),
      await acme.expense(meal('lunch', 2_900)),
      await acme.expense(meal('dinner', 4_300)),
    ]
    const [, , dinner = ''] = day
    const shown = await unsent()
    const ids = shown.map(({ id }) => id)
    expect(ids).toEqual(day.toReversed())
    expect(shown.filter(({ findings }) => findings.length > 0).map(({ id }) => id)).toEqual([dinner])
    const text = 'The last table in town'
    const results = await sendAll(ids, [{ expenseId: dinner, kind: 'policy-amount', text }])
    // The answer is in the order of the request.
    expect(results).toMatchObject(ids.map((id) => ({ id, code: null })))
    expect(await findingsOf(...ids)).toMatchObject([
      { expenseId: dinner, explanation: text, detail: { policy: { counted: 8_900, excess: 900 } } },
    ])
  })

  test('are stopped by a rule that blocks where it was shown', async () => {
    await writePolicy(acme, categories, (sheet) => ({
      ...sheet,
      limits: [{ categoryId: categories.phone, unit: 'month', amount: 5_000, level: 'block' }],
    }))
    const ids = [
      await acme.expense(phone(1_000, { spentOn: '2026-12-03' })),
      await acme.expense(phone(2_500, { spentOn: '2026-12-02' })),
      await acme.expense(phone(2_000, { spentOn: '2026-12-01' })),
    ]
    const unknown = randomUUID()
    const expenses = [...ids.map((id) => ({ id, version: 1 })), { id: unknown, version: 1 }]
    const sent = await answerOf(olga.call('POST', '/expenses/submit', { expenses, explanations: [] }))
    expect(sent.body.results).toMatchObject([
      { id: ids[0], code: 'RULE_BLOCKS', findings: [{ detail: { policy: { counted: 5_500, excess: 500 } } }] },
      { id: ids[1], code: null },
      { id: ids[2], code: null },
      { id: unknown, code: 'UNKNOWN_EXPENSE' },
    ])
  })
})

describe('a limit', () => {
  test('of a category is said once, with the amount of the team', async () => {
    const teamId = randomUUID()
    await superDb.insert(team).values({ id: teamId, companyId: acme.id, name: 'Night shift' })
    await superDb.update(personSettings).set({ teamId }).where(eq(personSettings.userId, olga.id))
    await makeException(acme, teamId, { subject: 'limit', categoryId: categories.taxi, unit: 'expense', amount: 9_000 })
    const within = await read(await acme.expense(taxi(8_000)))
    expect(within).toMatchObject({
      findings: [],
      policy: { amounts: [{ allowed: [{ limit: 9_000, isOfTeam: true }] }] },
    })
    const above = await read(await acme.expense(taxi(9_100)))
    expect(above.findings).toMatchObject([{ kind: 'policy-amount', level: 'block' }])
  })

  test('keeps the reason that was given before the company had a policy', async () => {
    const other = await reportCompany(superDb, server.call)
    const theirs = await categoriesOf(superDb, other.id)
    const limit = { categoryId: theirs.taxi, amount: 5_000, level: 'warn' }
    const made = await other.adam.call('POST', '/rules', { id: randomUUID(), kind: 'limit', ...limit })
    expect(made.statusCode).toBe(201)
    const id = await other.expense({ ...costs(7_200, { categoryId: theirs.taxi }), spentOn: inDays(-1) })
    const body = { expenses: [{ id, version: 1 }], explanations: [{ expenseId: id, kind: 'limit', text: 'No bus' }] }
    const [{ reportId }] = (await answerOf(other.olga.call('POST', '/expenses/submit', body))).body.results
    const back = { version: await versionOf(report, reportId), reason: 'Which client?' }
    expect((await other.marc.call('POST', `/approvals/${reportId}/refuse`, back)).statusCode).toBe(200)
    const said = async () => {
      const { findings } = (await answerOf(other.olga.call('GET', `/expenses/${id}`))).body
      return findings.flatMap(({ kind, explanation }: { kind: string; explanation: string | null }) =>
        kind === 'limit' || kind === 'policy-amount' ? [[kind, explanation]] : [],
      )
    }
    expect(await said()).toEqual([['limit', 'No bus']])
    const meals = { level: 'warn', amounts: [{ country: null, breakfast: 1, lunch: 1, dinner: 1, day: 1 }] }
    await writePolicy(other, theirs, (sheet) => ({ ...sheet, meals, limits: [{ ...limit, unit: 'expense' }] }))
    expect(await said()).toEqual([['policy-amount', 'No bus']])
    // It was not said of a meal.
    await superDb.update(expense).set({ categoryId: theirs.meals, meal: 'lunch', people: 1 }).where(eq(expense.id, id))
    expect(await said()).toEqual([['policy-amount', null]])
  })

  test('without a policy is the rule of before, and stops with the names too', async () => {
    const other = await reportCompany(superDb, server.call)
    const category = (await categoriesOf(superDb, other.id)).taxi
    const made = await other.adam.call('POST', '/rules', {
      ...{ id: randomUUID(), kind: 'limit', categoryId: category, amount: 5_000, level: 'block' },
    })
    expect(made.statusCode).toBe(201)
    const id = await other.expense(costs(6_200, { categoryId: category, spentOn: inDays(-1) }))
    const { body } = await answerOf(other.olga.call('GET', `/expenses/${id}`))
    expect(body.findings.filter(({ level }: { level: string }) => level === 'block')).toMatchObject([{ kind: 'limit' }])
    expect(body).toMatchObject({ policy: null, ask: { manager: 'Marc', administrators: ['Adam'] } })
  })

  test('of a category with a trip by car asks the trip for nothing', async () => {
    await writePolicy(acme, categories, (sheet) => ({
      ...sheet,
      limits: [
        { categoryId: categories.meals, unit: 'person', amount: 1_000, level: 'warn' },
        { categoryId: categories.meals, unit: 'expense', amount: 4_000, level: 'warn' },
      ],
    }))
    const trip = { kind: 'mileage', merchant: null, tripMetres: 60_000, categoryId: categories.meals } as const
    const id = await acme.expense(costs(4_500, trip))
    const { policy, findings } = await read(id)
    expect(policy.amounts).toMatchObject([{ rule: 'limit', above: { excess: 500 }, allowed: [{ unit: 'expense' }] }])
    expect(policy.amounts[0].allowed[0].parts).toMatchObject([{ name: 'Geneva – Lausanne' }])
    expect(findings).toMatchObject([{ kind: 'policy-amount' }])
  })

  test('names at most the last twenty expenses of a sum', async () => {
    const ids: string[] = []
    for (let day = 1; day <= 25; day++) {
      ids.push(await acme.expense(phone(300, { spentOn: `2026-12-${String(day).padStart(2, '0')}` })))
    }
    const [answer] = (await read(ids.at(-1) ?? '')).policy.amounts
    // 25 x 3.00 = 75.00, which is 25.00 above 50.00.
    expect(answer).toMatchObject({ above: { excess: 2_500, percent: 50 }, allowed: [{ counted: 7_500 }] })
    const named = answer.allowed[0].parts.map(({ expenseId }: { expenseId: string }) => expenseId)
    expect(named).toEqual(ids.slice(-20))
  })
})

describe('the city', () => {
  test('of a hotel counts before the country of the purchase, in every language and also when it was typed', async () => {
    const night = async (input: ExpenseInput) => {
      const { policy } = await read(await acme.expense(hotel(10_000, input)))
      const [{ amount, by, country }] = policy.amounts[0].allowed
      return [amount, by, country]
    }
    // Paid to an agency in the Netherlands.
    expect(await night({ country: 'NL' })).toEqual([22_000, 'city', 'CH'])
    expect(await night({ country: 'CH', city: 'Zurigo', cityId: null })).toEqual([22_000, 'city', 'CH'])
    expect(await night({ country: 'US', ...NEW_YORK })).toEqual([32_000, 'city', 'US'])
    expect(await night({ country: 'CH', city: 'Nowhere at all', cityId: null })).toEqual([18_000, 'everywhere', null])
  })

  describe('that was typed, with a name that the list only knows in another country,', () => {
    const typed = (amount: number, country: string, city: string) => hotel(amount, { country, city, cityId: null })
    const hotelsBlock = () => writePolicy(acme, categories, (sheet) => ({ ...sheet, hotels: { level: 'block' } }))

    test('can be sent within the limit where the rule blocks, and not above it', async () => {
      await hotelsBlock()
      // Towns in Virginia and in Flanders. A night may cost 180.00 in both, and in the cities of these names.
      for (const [country, city] of [
        ['US', 'Vienna'],
        ['BE', 'Essen'],
      ] as const) {
        const good = await acme.expense(typed(18_000, country, city))
        expect(await read(good)).toMatchObject({
          ...{ city, missing: [], findings: [] },
          policy: { amounts: [{ level: 'block', missing: [], allowed: [{ amount: 18_000 }], above: null }] },
        })
        expect((await sendAlone(good)).code).toBeNull()
        const dear = await acme.expense(typed(18_001, country, city))
        const { missing, findings, ask } = await read(dear)
        expect({ missing, findings }).toMatchObject({ missing: [], findings: [{ level: 'block' }] })
        expect(ask).not.toBeNull()
        expect((await sendAlone(dear)).code).toBe('RULE_BLOCKS')
      }
    })

    test('has the more generous amount of the two', async () => {
      // 220.00 in Zurich, sold by an agency in the Netherlands, or 180.00 in a village there.
      expect(await read(await acme.expense(typed(22_000, 'NL', 'Zürich')))).toMatchObject({
        findings: [],
        policy: {
          amounts: [{ missing: [], allowed: [{ amount: 22_000, by: 'city', country: 'CH', city: 'Zürich' }] }],
        },
      })
      expect(await read(await acme.expense(typed(22_001, 'NL', 'Zürich')))).toMatchObject({
        findings: [{ kind: 'policy-amount' }],
        policy: { amounts: [{ above: { excess: 1 } }] },
      })
    })

    test('has the amount that the company entered for the town itself', async () => {
      const places = [{ country: 'US', city: 'Vienna', cityId: null, amount: 12_000 }]
      expect((await acme.adam.call('PUT', '/policy/places', { mode: 'add', places })).statusCode).toBe(200)
      const { policy } = await read(await acme.expense(typed(12_000, 'US', 'Vienna')))
      expect(policy.amounts).toMatchObject([{ allowed: [{ amount: 12_000, by: 'city', country: 'US' }] }])
    })

    test('can be sent when only one of the two has an amount, and is said to be not checked', async () => {
      await hotelsBlock()
      // What is left is for Zurich and New York.
      await superDb
        .delete(policyAmount)
        .where(
          and(eq(policyAmount.companyId, acme.id), eq(policyAmount.subject, 'night'), isNull(policyAmount.country)),
        )
      const id = await acme.expense(typed(90_000, 'NL', 'Zürich'))
      const unsure = { findings: [], policy: { amounts: [{ missing: ['city'], allowed: [], above: null }] } }
      expect(await read(id)).toMatchObject({ missing: [], ...unsure })
      const { code, reportId } = await sendAlone(id)
      expect(code).toBeNull()
      expect((await readReport(reportId, acme.marc)).expenses).toMatchObject([unsure])
      const { body } = await answerOf(acme.marc.call('GET', '/approvals'))
      expect(body.reports).toMatchObject([{ notChecked: true }])
    })
  })

  test('is not asked for when it was typed and only the country is missing', async () => {
    await writePolicy(acme, categories, (sheet) => ({ ...sheet, hotels: { level: 'block' } }))
    const missingOf = async (city: string | null) =>
      (await read(await acme.expense(hotel(10_000, { country: null, city, cityId: null })))).missing
    expect(await missingOf('Nowhere at all')).toEqual(['country'])
    expect(await missingOf(null)).toEqual(['country', 'city'])
  })
})

describe('a sum', () => {
  test('counts what was sent, and no longer what was taken back, refused or withdrawn', async () => {
    // It was made before the lunch, which counts only as long as it is sent.
    const dinner = await acme.expense(meal('dinner', 4_500, { createdAt: new Date('2026-12-01') }))
    const countedWith = async () => (await read(dinner)).policy.amounts[0].allowed[1].counted - 4_500
    const { id, reportId } = await sent(meal('lunch', 2_900))
    expect(await countedWith()).toBe(2_900)
    const takeBack = await olga.call('POST', `/reports/${reportId}/withdraw`, {
      version: await versionOf(report, reportId),
    })
    expect(takeBack.statusCode).toBe(200)
    expect(await countedWith()).toBe(0)

    expect((await sendAlone(id)).code).toBeNull()
    expect(await countedWith()).toBe(2_900)
    const version = await versionOf(report, reportId)
    await acme.marc.call('POST', `/approvals/${reportId}/refuse`, { version, reason: 'Which client?' })
    expect(await countedWith()).toBe(0)
    expect((await olga.call('DELETE', `/expenses/${id}`)).statusCode).toBe(204)
    expect(await countedWith()).toBe(0)
  })

  test('counts neither an expense that was reversed nor its reversal', async () => {
    const { id, reportId } = await sent(meal('lunch', 2_900, { spentOn: inDays(0) }))
    await acme.marc.call('POST', `/approvals/${reportId}/approve`, { version: await versionOf(report, reportId) })
    const review = { reports: [{ id: reportId, version: await versionOf(report, reportId) }] }
    expect((await answerOf(acme.alan.call('POST', '/review/complete', review))).body.results).toMatchObject([
      { code: null },
    ])
    const today = { spentOn: inDays(0), createdAt: new Date('2026-01-01') }
    const dinner = await acme.expense(meal('dinner', 4_500, today))
    const counted = async () => (await read(dinner)).policy.amounts[0].allowed[1].counted
    expect(await counted()).toBe(7_400)
    const reversed = await acme.alan.call('POST', `/review/${reportId}/reverse`, { id: randomUUID(), reason: 'Twice' })
    expect(reversed.statusCode).toBe(201)
    expect(await counted()).toBe(4_500)
    const rows = await superDb.select().from(expense).where(eq(expense.reversesId, id))
    expect(rows).toMatchObject([{ kind: 'reversal', meal: 'lunch', policyAnswers: null }])
  })

  test('follows the category that accounting chose, and the day that the owner chose', async () => {
    const { id, reportId } = await sent(phone(3_000))
    await acme.marc.call('POST', `/approvals/${reportId}/approve`, { version: await versionOf(report, reportId) })
    const another = await acme.expense(phone(2_500, { spentOn: '2026-12-20' }))
    const counted = async () => (await read(another)).policy.amounts[0].allowed[0].counted
    // 30.00 + 25.00 in December.
    expect(await counted()).toBe(5_500)
    const correct = async (categoryId: string) => {
      const answer = await acme.alan.call('PATCH', `/review/expenses/${id}`, {
        version: await versionOf(expense, id),
        categoryId,
      })
      expect(answer.statusCode).toBe(200)
      return answer.json()
    }
    await correct(categories.training)
    expect(await counted()).toBe(2_500)
    // What was said when it was sent names the category of then.
    const [kept] = (await readReport(reportId, acme.marc)).expenses
    expect(kept).toMatchObject({
      categoryId: categories.training,
      policy: { amounts: [{ category: categories.phone }] },
    })
    await correct(categories.phone)
    expect(await counted()).toBe(5_500)

    const change = { version: await versionOf(expense, another), spentOn: '2026-11-30' }
    const moved = (await answerOf(olga.call('PATCH', `/expenses/${another}`, change))).body
    expect(moved.policy.amounts[0].allowed[0].counted).toBe(2_500)
  })

  test('of one report names the expense that goes above the limit, and none before it', async () => {
    const [second, first, third] = [
      await acme.expense(phone(3_000, { spentOn: '2026-12-10' })),
      await acme.expense(phone(1_500, { spentOn: '2026-12-02' })),
      await acme.expense(phone(1_000, { spentOn: '2026-12-31' })),
    ]
    const other = await acme.expense(phone(4_900, { spentOn: '2027-01-01' }))
    expect((await submit(await draftOf(second, first, third, other))).status).toBe(200)
    // 15.00 + 30.00 + 10.00 = 55.00, and January starts again.
    expect(await findingsOf(first, second, third, other)).toMatchObject([
      { expenseId: third, detail: { policy: { counted: 5_500, excess: 500, others: 2 } } },
    ])
  })

  test('counts an older expense that is sent later against what was sent before', async () => {
    const { id: later } = await sent(phone(4_000, { spentOn: '2026-12-20' }))
    const { id: older } = await sent(phone(2_000, { spentOn: '2026-12-02' }))
    expect(await findingsOf(later, older)).toMatchObject([{ expenseId: older, detail: { policy: { excess: 1_000 } } }])
  })

  test('of a day leaves out a meal with guests, and counts two categories for meals', async () => {
    const entertainment = await seedCategory(superDb, acme.id, { kind: 'entertainment' })
    await acme.expense(meal('breakfast', 1_700, { categoryId: entertainment }))
    await sent(meal('lunch', 20_000, { people: 4 }))
    await sent(meal('lunch', 2_900, { categoryId: entertainment }))
    const { policy, findings } = await read(await acme.expense(meal('dinner', 4_300)))
    expect(policy.amounts[0].allowed[1]).toMatchObject({ unit: 'day', counted: 8_900 })
    expect(findings).toMatchObject([{ detail: { policy: { excess: 900, others: 2 } } }])
  })

  test('is in the amount that the rate of the day of sending gives', async () => {
    await seedRates(superDb, 'ecb', '2026-12-08', { CHF: '0.9' })
    const paid = {
      currency: 'EUR',
      companyAmount: 3_600,
      rate: '0.9',
      rateSource: 'ecb',
      rateDay: '2026-12-08',
    } as const
    const first = await acme.expense(meal('lunch', 2_500, { companyAmount: 2_500 }))
    const dinner = await acme.expense(meal('dinner', 4_000, paid))
    // 25.00 + EUR 40.00 at 0.90 = 61.00.
    expect(await read(dinner)).toMatchObject({
      findings: [],
      policy: { amounts: [{ allowed: [{}, { counted: 6_100 }] }] },
    })
    await seedRates(superDb, 'ecb', '2026-12-09', { CHF: '1.4' })
    const id = await draftOf(first, dinner)
    expect((await submit(id)).body).toMatchObject({ changedAmounts: [{ expenseId: dinner, from: 3_600, to: 5_600 }] })
    // EUR 40.00 at 1.40 = 56.00: 11.00 above 45.00 for a dinner, and 1.00 above 80.00 for the day.
    const [seen] = (await readReport(id, acme.marc)).expenses.slice(1)
    expect(seen.policy.amounts).toMatchObject([
      { above: { unit: 'meal', excess: 1_100 }, allowed: [{ counted: 5_600 }, { counted: 8_100 }] },
    ])
  })

  test('is judged by the policy of the moment of sending, and not by that of the preview', async () => {
    const id = await acme.expense(phone(4_500))
    expect((await read(id)).findings).toEqual([])
    await writePolicy(acme, categories, (sheet) => ({
      ...sheet,
      limits: [{ categoryId: categories.phone, unit: 'month', amount: 4_000, level: 'warn' }],
    }))
    expect((await sendAlone(id)).code).toBeNull()
    expect(await findingsOf(id)).toMatchObject([{ rule: { max: 4_000 }, detail: { policy: { excess: 500 } } }])
  })

  test('has the amount of a team only as long as the person is in it', async () => {
    const teamId = randomUUID()
    const into = (team: string | null) =>
      superDb.update(personSettings).set({ teamId: team }).where(eq(personSettings.userId, olga.id))
    await superDb.insert(team).values({ id: teamId, companyId: acme.id, name: 'Night shift' })
    await into(teamId)
    await makeException(acme, teamId, { subject: 'limit', categoryId: categories.phone, unit: 'month', amount: 9_000 })
    const { id, reportId } = await sent(phone(8_000))
    expect(await findingsOf(id)).toEqual([])
    await into(null)
    const version = await versionOf(report, reportId)
    await acme.marc.call('POST', `/approvals/${reportId}/refuse`, { version, reason: 'Which number?' })
    expect((await sendAlone(id)).code).toBeNull()
    expect(await findingsOf(id)).toMatchObject([
      { round: 2, rule: { max: 5_000, isOfTeam: false }, detail: { policy: { excess: 3_000 } } },
    ])
  })

  test('that was sent keeps the day and the amount of each part, whatever becomes of it', async () => {
    const { id: lunch, reportId } = await sent(meal('lunch', 2_900))
    const { reportId: later } = await sent(meal('dinner', 5_200))
    const part = async () =>
      (await readReport(later, olga)).expenses[0].policy.amounts[0].allowed[1].parts.find(
        ({ expenseId }: { expenseId: string }) => expenseId === lunch,
      )
    const asCounted = { expenseId: lunch, spentOn: '2026-12-09', meal: 'lunch', amount: 2_900 }
    expect(await part()).toEqual({ ...asCounted, name: 'The lunch' })
    const version = await versionOf(report, reportId)
    await acme.marc.call('POST', `/approvals/${reportId}/refuse`, { version, reason: 'Which client?' })
    expect(await part()).toEqual({ ...asCounted, name: 'The lunch' })
    for (const change of [{ spentOn: '2026-12-10' }, { spentOn: '2026-12-09', companyAmount: 999, amount: 999 }]) {
      await superDb
        .update(expense)
        .set({ ...change, merchant: 'Renamed' })
        .where(eq(expense.id, lunch))
      expect(await part()).toEqual({ ...asCounted, name: null })
    }
  })

  test('does not count the expenses of anybody else', async () => {
    await seedManager(superDb, acme.id, acme.eli.id, acme.marc.id)
    await sent(phone(4_000))
    await superDb
      .update(expense)
      .set({ ownerId: acme.eli.id })
      .where(eq(expense.id, await acme.expense(phone(4_000))))
    const { policy } = await read(await acme.expense(phone(1_000)))
    expect(policy.amounts[0].allowed[0].counted).toBe(5_000)
  })
})

test('the expenses of a person in another company are in no sum here, and its policy judges nothing', async () => {
  const other = await reportCompany(superDb, server.call)
  const theirs = await categoriesOf(superDb, other.id)
  await writePolicy(other, theirs, (sheet) => ({ ...sheet, guests: { level: 'block', amount: 1 } }))
  await seedMember(superDb, other.id, olga.id, ['employee'])
  const there = { ...phone(4_900), categoryId: theirs.phone }
  await seedReport(superDb, other.id, olga.id, { state: 'submitted', expenses: [there] })
  await seedExpense(superDb, other.id, olga.id, there)
  const here = await acme.expense(phone(1_000, { people: 2 }))
  expect((await read(here)).policy.amounts).toMatchObject([{ above: null, allowed: [{ counted: 1_000 }] }])
  const table = await read(await acme.expense(meal('dinner', 17_000, { people: 2 })))
  expect(table.policy.amounts).toMatchObject([{ rule: 'guests', level: 'warn', above: { excess: 1_000 } }])
})

describe('two submissions of one person at the same moment', () => {
  /** Neither ends before both have gone as far as they can. */
  async function together(...requests: (() => Promise<unknown>)[]) {
    const answers: Promise<unknown>[] = []
    await superDb.transaction(async (tx) => {
      // Every submission is written there, last of all.
      await lockLog(tx, acme.id)
      for (const request of requests) {
        answers.push(request())
        await untilWaiting(superDb, answers.length)
      }
    })
    return Promise.all(answers)
  }

  test('never both pass the limit for a day: the second one is marked', async () => {
    const [lunch, dinner] = [await acme.expense(meal('lunch', 3_000)), await acme.expense(meal('dinner', 4_500))]
    const breakfast = await acme.expense(meal('breakfast', 1_900))
    const [one, two] = [await draftOf(lunch, breakfast), await draftOf(dinner)]
    expect(
      await together(
        () => submit(one),
        () => submit(two),
      ),
    ).toMatchObject([{ status: 200 }, { status: 200 }])
    // 30.00 + 19.00 + 45.00 = 94.00.
    expect(await findingsOf(lunch, breakfast, dinner)).toMatchObject([
      { expenseId: dinner, detail: { policy: { counted: 9_400, excess: 1_400, others: 2 } } },
    ])
  })

  test('the second one is stopped by a rule that blocks', async () => {
    await writePolicy(acme, categories, (sheet) => ({ ...sheet, meals: { ...sheet.meals, level: 'block' } }))
    const ids = [await acme.expense(meal('lunch', 2_900)), await acme.expense(meal('dinner', 4_500))]
    ids.push(await acme.expense(meal('breakfast', 1_700)))
    const answers = await together(...ids.map((id) => () => sendAlone(id)))
    expect(answers).toMatchObject([{ code: null }, { code: null }, { code: 'RULE_BLOCKS' }])
  })

  test('nor do many: the sum rises by one expense at a time', async () => {
    const ids: string[] = []
    for (let count = 0; count < 7; count++) ids.push(await acme.expense(phone(1_500)))
    const [one = '', two = '', ...alone] = ids
    const both = await draftOf(one, two)
    const answers = await together(() => submit(both), ...alone.map((id) => () => sendAlone(id)))
    expect(answers).toMatchObject([{ status: 200 }, ...alone.map(() => ({ code: null }))])
    const rows = await superDb.select().from(expense).where(inArray(expense.id, ids))
    const sums = rows.map(({ policyAnswers }) => policyAnswers?.amounts[0]?.allowed[0]?.counted ?? 0)
    expect(sums.toSorted((a, b) => a - b)).toEqual([1_500, 3_000, 4_500, 6_000, 7_500, 9_000, 10_500])
    // Those above 50.00.
    expect(await findingsOf(...ids)).toHaveLength(4)
  })

  test('holds up nobody where no sum is limited', async () => {
    const ids = [await acme.expense(hotel(20_000)), await acme.expense(hotel(21_000))]
    expect(await together(...ids.map((id) => () => sendAlone(id)))).toMatchObject([{ code: null }, { code: null }])
  })
})

describe('what an expense says of itself', () => {
  const create = async (body: object) => answerOf(olga.call('POST', '/expenses', { id: randomUUID(), ...body }))
  const change = async (id: string, body: object) =>
    answerOf(olga.call('PATCH', `/expenses/${id}`, { version: await versionOf(expense, id), ...body }))
  const facts = {
    ...{ meal: 'dinner', people: 3, nights: 2, ...ZURICH, travelsBy: 'flight' },
    ...{ fromCity: 'Genf', fromCityId: 2660646, toCity: 'Lisbon', toCityId: 2267057 },
    ...{ bookedOn: '2026-11-02', departsOn: '2027-06-01' },
  }

  test('is stored and given back, and stays when a request does not name it', async () => {
    const made = await create(facts)
    expect(made).toMatchObject({ status: 201, body: { ...facts, distanceKm: 1_501 } })
    const { id } = made.body
    // An older client knows nothing of it.
    expect((await change(id, { note: 'Fair' })).body).toMatchObject({ ...facts, distanceKm: 1_501 })
    const none = { meal: null, people: null, nights: null, city: null, travelsBy: null, bookedOn: null }
    expect((await change(id, none)).body).toMatchObject({ ...none, cityId: null, toCityId: 2267057 })
    expect((await create({})).body).toMatchObject({ ...none, distanceKm: null, policy: null, ask: null })
  })

  test('a city keeps its number only with its name, and the distance follows the two cities', async () => {
    const { id } = (await create(facts)).body
    expect((await change(id, { city: 'Winterthur' })).body).toMatchObject({ city: 'Winterthur', cityId: null })
    expect((await change(id, { toCity: 'New York' })).body).toMatchObject({ toCityId: null, distanceKm: 6_218 })
    expect((await change(id, { toCity: 'A village' })).body).toMatchObject({ toCityId: null, distanceKm: null })
    expect((await change(id, { toCity: 'Dubaï', toCityId: 292223 })).body).toMatchObject({ distanceKm: 4_924 })
  })

  test.each([
    ['a city of another number', { city: 'Singapore', cityId: 2657896 }, refused(422, 'UNKNOWN_CITY')],
    ['a number of no city', { city: 'Zurich', cityId: 1 }, refused(422, 'UNKNOWN_CITY')],
    ['a booking to come', { bookedOn: inDays(2) }, refused(422, 'DATE_IN_FUTURE')],
    ['a number without a city', { cityId: 2657896 }, { status: 400 }],
    ['a distance', { distanceKm: 1 }, { status: 400 }],
    ['half a person', { people: 1.5 }, { status: 400 }],
    ['no night', { nights: 0 }, { status: 400 }],
    ['another meal', { meal: 'brunch' }, { status: 400 }],
  ])('%s is refused', async (_, body, answer) => {
    expect(await create(body)).toMatchObject(answer)
  })

  test('is refused by a trip by car', async () => {
    const trip = { kind: 'mileage', merchant: null, tripMetres: 60_000 } as const
    const id = await acme.expense(trip)
    for (const body of [{ meal: 'lunch' }, { city: 'Bern' }, { departsOn: null }]) {
      expect((await change(id, body)).status).toBe(400)
    }
  })

  test('asks whether a journey was a flight only where the category leaves it open', async () => {
    const bookingIn = async (categoryId: string, more: object = {}) =>
      (await create({ categoryId, ...more })).body.policy?.booking ?? null
    expect(await bookingIn(categories.journeys)).toMatchObject({ level: 'warn', missing: ['travels-by'] })
    expect(await bookingIn(categories.journeys, { travelsBy: 'train' })).toBeNull()
    expect(await bookingIn(categories.flights)).toMatchObject({ missing: ['departure', 'cities'] })
    expect(await bookingIn(categories.taxi)).toBeNull()
  })
})

test('a report that was sent by version 1.0.0 is read, approved, reviewed and reversed', async () => {
  const { id, reportId } = await sent(hotel(25_800))
  // As that version kept it: without a word of a policy.
  const [kept] = await superDb.select().from(reportSubmission).where(eq(reportSubmission.reportId, reportId))
  const content = kept?.content as { expenses: { row: Record<string, unknown>; findings: object[] }[] }
  const news = [
    ...['meal', 'people', 'nights', 'city', 'cityId', 'travelsBy', 'fromCity', 'fromCityId', 'toCity', 'toCityId'],
    ...['bookedOn', 'departsOn', 'distanceKm', 'policyAnswers'],
  ]
  for (const each of content.expenses) {
    for (const name of news) delete each.row[name]
    each.findings = []
  }
  await superDb.transaction(async (tx) => {
    await tx.execute('set local session_replication_role = replica')
    await tx.update(reportSubmission).set({ content }).where(eq(reportSubmission.reportId, reportId))
    await tx
      .update(expense)
      .set({ policyAnswers: null, city: null, cityId: null, nights: null })
      .where(eq(expense.id, id))
    await tx.delete(ruleFinding).where(eq(ruleFinding.expenseId, id))
  })
  const empty = { city: null, nights: null, distanceKm: null, policy: null, ask: null, findings: [] }
  expect((await readReport(reportId, acme.marc)).expenses).toMatchObject([empty])

  const seen = { version: await versionOf(report, reportId) }
  await acme.marc.call('POST', `/approvals/${reportId}/refuse`, { ...seen, reason: 'Which fair?' })
  // The round that was decided on, from what was kept.
  const round = await readReport(reportId, acme.marc)
  expect(round).toMatchObject({ asSentInRound: 1, expenses: [empty] })
  // It is sent again, by the rules of today.
  expect((await sendAlone(id)).code).toBeNull()
  const again = { version: await versionOf(report, reportId) }
  expect((await acme.marc.call('POST', `/approvals/${reportId}/approve`, again)).statusCode).toBe(200)
  const review = { reports: [{ id: reportId, version: await versionOf(report, reportId) }] }
  expect((await answerOf(acme.alan.call('POST', '/review/complete', review))).body.results).toMatchObject([
    { code: null },
  ])
  const reversal = await answerOf(
    acme.alan.call('POST', `/review/${reportId}/reverse`, { id: randomUUID(), reason: 'Twice' }),
  )
  expect(reversal.status).toBe(201)
  expect((await readReport(reversal.body.reportId, olga)).expenses).toMatchObject([{ policy: null, findings: [] }])
})
