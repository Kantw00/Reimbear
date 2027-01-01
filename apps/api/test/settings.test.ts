import { randomUUID } from 'node:crypto'
import type { Country, Role } from '@reimbear/core'
import { and, asc, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { CSV_FORMATS, ENTRY_FIELDS } from '../../../packages/exports/src/index.ts'
import { membership } from '../src/db/auth-schema.ts'
import { createDb, type Db, type Tx } from '../src/db/client.ts'
import {
  accountingSettings,
  category,
  expenseRule,
  notice,
  receipt,
  report,
  settingChange,
  vatRate,
} from '../src/db/expense-schema.ts'
import { companySettings } from '../src/db/schema.ts'
import { withCompany } from '../src/db/with-company.ts'
import type { Locale } from '../src/jobs/email.ts'
import { accountingOf, categoryOfKind, companyRules, vatRatesFor } from '../src/settings/service.ts'
import { seedReport } from './support/expenses.ts'
import { seedCompany, seedMember, seedPerson, seedSession } from './support/identity.ts'
import { untilWaiting } from './support/locks.ts'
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

/** Adds a company, and gives what sends a request as one of its people. */
async function company(input: { country?: Country; locale?: Locale } = {}) {
  const { id } = await seedCompany(superDb, { locale: input.locale ?? 'en' })
  if (input.country) {
    await superDb.update(companySettings).set({ country: input.country }).where(eq(companySettings.companyId, id))
  }
  const person = async (roles: Role[], name = 'Someone') => {
    const { id: userId } = await seedPerson(superDb, { email: `${randomUUID()}@acme.test`, name, secondFactor: true })
    await seedMember(superDb, id, userId, roles)
    const { cookie } = await seedSession(superDb, userId, 'password+totp')
    const send = async (method: string, url: string, body?: object) => {
      const answer = await server.call(method, `/api${url}`, { cookie, company: id, body })
      return { status: answer.statusCode, body: answer.body === '' ? null : answer.json() }
    }
    return {
      userId,
      send,
      /** The status, and the code of a refusal. */
      outcome: async (method: string, url: string, body?: object) => {
        const answer = await send(method, url, body)
        return answer.body?.code === undefined ? [answer.status] : [answer.status, answer.body.code]
      },
      get: async (url: string) => (await send('GET', url)).body,
    }
  }
  return {
    id,
    person,
    inside: <T>(fn: (tx: Tx) => Promise<T>) => withCompany(server.deps.db, id, fn),
    changes: () =>
      superDb.select().from(settingChange).where(eq(settingChange.companyId, id)).orderBy(asc(settingChange.at)),
    noticesOf: async () =>
      (await superDb.select().from(notice).where(eq(notice.companyId, id))).map(({ userId, kind }) => ({
        userId,
        kind,
      })),
  }
}

const settingsOf = (acme: { id: string; inside: <T>(fn: (tx: Tx) => Promise<T>) => Promise<T> }) =>
  acme.inside((tx) => accountingOf(tx, server.deps, acme.id))

const named = (list: { name: string }[], name: string) => {
  const found = list.find((each) => each.name === name)
  if (!found) throw new Error(`${name} is missing`)
  return found as { id: string; name: string } & Record<string, unknown>
}

describe('what a company starts with', () => {
  test('twenty first reads at once make one set of categories and of rules', async () => {
    const acme = await company()
    const admin = await acme.person(['admin'])
    await Promise.all(
      Array.from({ length: 20 }, (_, index) =>
        index % 2 === 0 ? settingsOf(acme) : admin.send('GET', index % 4 === 1 ? '/categories' : '/rules'),
      ),
    )
    const { categories } = await admin.get('/categories')
    expect(categories.map(({ name, kind }: { name: string; kind: string | null }) => [name, kind])).toEqual([
      ['Meals', 'meal'],
      ['Hotel', 'hotel'],
      ['Train and flight', 'train'],
      ['Taxi and public transport', 'taxi'],
      ['Fuel', 'fuel'],
      ['Parking and tolls', 'parking'],
      ['Mileage', null],
      ['Office supplies', 'office'],
      ['Software and phone', 'software'],
      ['Training', 'training'],
      ['Other', null],
    ])
    for (const each of categories) {
      expect(each).toMatchObject({ account: null, vatAccount: null, vatRecoveryPercent: 100, archived: false })
    }
    const rules = await acme.inside((tx) => companyRules(tx))
    expect(rules.map(({ rule }) => rule)).toHaveLength(3)
    expect(rules.map(({ rule }) => rule)).toEqual(
      expect.arrayContaining([
        { kind: 'duplicate', level: 'warn' },
        { kind: 'receipt-required', above: 0, currency: 'CHF', level: 'warn' },
        { kind: 'max-delay', days: 90, level: 'warn' },
      ]),
    )
  })

  test('the rules are there for whoever asks for them first', async () => {
    const acme = await company()
    expect(await acme.inside((tx) => companyRules(tx))).toHaveLength(3)
  })

  test.each([
    ['fr', 'Repas'],
    ['de', 'Verpflegung'],
    ['it', 'Pasti'],
  ] as const)('the categories are in the language of the company: %s', async (locale, meals) => {
    const acme = await company({ locale })
    const { categories } = await (await acme.person(['employee'])).get('/categories')
    expect(categories).toHaveLength(11)
    expect(categories[0].name).toBe(meals)
  })

  // Article 206 of annex II to the French tax code, IV, 2: 2° for the lodging of the staff, 5° for the transport of
  // persons. https://bofip.impots.gouv.fr/doctrine/BOI-TVA-DED-30-30-10
  // https://bofip.impots.gouv.fr/doctrine/BOI-TVA-DED-30-30-20 (§ 480)
  test('in France, the VAT of hotels and of the transport of persons is not recovered', async () => {
    const acme = await company({ country: 'FR' })
    const { categories } = await (await acme.person(['accountant'])).get('/categories')
    const without = categories.filter((each: { vatRecoveryPercent: number }) => each.vatRecoveryPercent === 0)
    expect(without.map(({ name }: { name: string }) => name)).toEqual([
      'Hotel',
      'Train and flight',
      'Taxi and public transport',
    ])
    expect(categories.filter((each: { vatRecoveryPercent: number }) => each.vatRecoveryPercent === 100)).toHaveLength(8)
  })

  test('what a company chose before is left as it is', async () => {
    const acme = await company()
    await superDb.insert(expenseRule).values({ companyId: acme.id, kind: 'duplicate', level: 'block' })
    const rules = await acme.inside((tx) => companyRules(tx))
    expect(rules.filter(({ rule }) => rule.kind === 'duplicate')).toMatchObject([{ rule: { level: 'block' } }])
    expect(rules).toHaveLength(3)
  })
})

describe('the accounting settings', () => {
  test('say what goes for the country, with its sources', async () => {
    const acme = await company()
    const accountant = await acme.person(['accountant'])
    const settings = await accountant.get('/accounting-settings')
    expect(settings).toMatchObject({
      country: 'CH',
      currency: 'CHF',
      vatRegistered: true,
      retentionYears: 10,
      secondApprovalAbove: null,
      secondApproverId: null,
      employeesAccount: null,
      exportFormat: null,
      countryRules: { checked: false, retentionYears: 10 },
    })
    expect(settings.countryRules.sources[0]).toEqual({
      topic: expect.any(String),
      url: expect.stringMatching(/^https:/),
      readOn: expect.any(String),
      confirmed: expect.any(Boolean),
    })
  })

  test('an accountant changes accounts and not the approval threshold, an administrator the reverse', async () => {
    const acme = await company()
    const [accountant, admin, employee] = [
      await acme.person(['accountant']),
      await acme.person(['admin']),
      await acme.person(['employee']),
    ]
    const accounts = { employeesAccount: '2000', employeesAccountName: 'Owed to staff', journal: 'NDF' }
    const approval = { secondApprovalAbove: 100_000 }
    const url = '/accounting-settings'
    expect(await admin.outcome('PATCH', url, accounts)).toEqual([403, 'FORBIDDEN'])
    expect(await accountant.outcome('PATCH', url, approval)).toEqual([403, 'FORBIDDEN'])
    expect(await accountant.outcome('PATCH', url, { retentionYears: 12 })).toEqual([403, 'FORBIDDEN'])
    // One field that is not allowed refuses the others too.
    expect(await accountant.outcome('PATCH', url, { ...accounts, ...approval })).toEqual([403, 'FORBIDDEN'])
    for (const body of [accounts, approval]) {
      expect(await employee.outcome('PATCH', url, body)).toEqual([403, 'FORBIDDEN'])
    }
    expect(await settingsOf(acme)).toMatchObject({ employeesAccount: null, secondApprovalAbove: null })

    expect((await accountant.send('PATCH', url, accounts)).body).toMatchObject(accounts)
    expect((await admin.send('PATCH', url, approval)).body).toMatchObject({ ...accounts, ...approval })
    expect(await settingsOf(acme)).toMatchObject({ ...accounts, ...approval })
  })

  test('an employee sees no accounts', async () => {
    const acme = await company()
    const settings = await (await acme.person(['employee', 'manager'])).get('/accounting-settings')
    expect(settings).toMatchObject({ currency: 'CHF', vatRegistered: true, retentionYears: 10 })
    for (const hidden of ['employeesAccount', 'journal', 'exportFormat', 'siren']) {
      expect(settings).not.toHaveProperty(hidden)
    }
  })

  test('the second approver is someone who can approve, now', async () => {
    const acme = await company()
    const admin = await acme.person(['admin'])
    const [manager, employee, gone] = [
      await acme.person(['manager']),
      await acme.person(['employee']),
      await acme.person(['manager']),
    ]
    await superDb.update(membership).set({ removedAt: new Date() }).where(eq(membership.userId, gone.userId))
    const elsewhere = await (await company()).person(['manager'])
    const choose = (secondApproverId: string | null) =>
      admin.outcome('PATCH', '/accounting-settings', { secondApproverId })
    for (const { userId } of [employee, gone, elsewhere, { userId: randomUUID() }]) {
      expect(await choose(userId)).toEqual([422, 'APPROVER_NOT_ALLOWED'])
    }
    expect(await choose(manager.userId)).toEqual([200])
    expect(await choose(null)).toEqual([200])
  })

  // Eight years for vouchers, § 147 (3) AO: https://www.gesetze-im-internet.de/ao_1977/__147.html
  // Nothing is confirmed for Greece, so ten years are kept there.
  test.each([
    ['DE', 7, 8],
    ['GR', 9, 10],
  ] as const)('in %s, %i years of retention are refused and %i are not', async (country, tooShort, enough) => {
    const acme = await company({ country })
    const admin = await acme.person(['admin'])
    const keep = (retentionYears: number) => admin.outcome('PATCH', '/accounting-settings', { retentionYears })
    expect(await keep(tooShort)).toEqual([422, 'RETENTION_TOO_SHORT'])
    expect(await keep(31)).toEqual([400, 'INVALID_REQUEST'])
    expect(await keep(enough)).toEqual([200])
    expect((await settingsOf(acme)).retentionYears).toBe(enough)
    // What the page names as the least does not follow what the company chose.
    await keep(20)
    expect((await admin.get('/accounting-settings')).countryRules.retentionYears).toBe(enough)
  })

  test('a longer retention keeps the receipts that are kept longer, and a shorter one changes none', async () => {
    const acme = await company()
    const admin = await acme.person(['admin'])
    const add = async (columns: Partial<typeof receipt.$inferInsert>) => {
      const id = randomUUID()
      await superDb.insert(receipt).values({
        id,
        companyId: acme.id,
        ownerId: admin.userId,
        originalName: 'lunch.jpg',
        mediaType: 'image/jpeg',
        byteSize: 9,
        sha256: Buffer.alloc(32),
        objectKey: id,
        ...columns,
      })
      return id
    }
    const until = async (id: string) =>
      (await superDb.select({ day: receipt.retainUntil }).from(receipt).where(eq(receipt.id, id)))[0]?.day
    const loose = await add({})
    // Already 2026 in Zurich.
    const sent = await add({ lockedAt: new Date('2025-12-31T23:30:00Z'), retainUntil: '2036-12-31' })
    const longer = await add({ lockedAt: new Date('2025-06-01T10:00:00Z'), retainUntil: '2050-12-31' })
    // Submitted in one year and reviewed in the next, from which its period counts.
    const reviewed = await add({ lockedAt: new Date('2024-12-20T10:00:00Z'), retainUntil: '2035-12-31' })
    const { id: reportId } = await seedReport(superDb, acme.id, admin.userId, {
      state: 'reviewed',
      expenses: [{ receiptId: reviewed }],
    })
    await superDb
      .update(report)
      .set({ reviewedAt: new Date('2025-01-10T10:00:00Z') })
      .where(eq(report.id, reportId))

    const keep = (retentionYears: number) => admin.outcome('PATCH', '/accounting-settings', { retentionYears })
    const days = () => Promise.all([loose, sent, longer, reviewed].map(until))
    expect(await keep(12)).toEqual([200])
    expect(await days()).toEqual([null, '2038-12-31', '2050-12-31', '2037-12-31'])
    expect(await keep(10)).toEqual([200])
    expect(await days()).toEqual([null, '2038-12-31', '2050-12-31', '2037-12-31'])
    // Counted from the submission or the review, and not from the day that was there.
    expect(await keep(13)).toEqual([200])
    expect(await days()).toEqual([null, '2039-12-31', '2050-12-31', '2038-12-31'])
  })

  test('raise the threshold, submit, lower it: every change with its values, and the others are told', async () => {
    const acme = await company()
    const admin = await acme.person(['admin', 'manager'], 'Ada')
    const [other, accountant, employee] = [
      await acme.person(['admin']),
      await acme.person(['accountant']),
      await acme.person(['employee']),
    ]
    const raise = (secondApprovalAbove: number) => admin.send('PATCH', '/accounting-settings', { secondApprovalAbove })
    await raise(50_000)
    await raise(900_000)
    await seedReport(superDb, acme.id, employee.userId, { state: 'submitted', expenses: [{ amount: 600_000 }] })
    await raise(50_000)

    const { changes, next } = await accountant.get('/setting-changes?area=approval')
    expect(next).toBeNull()
    expect(changes.map(({ actor, before, after }: Record<string, unknown>) => ({ actor, before, after }))).toEqual(
      [
        [null, 50_000],
        [50_000, 900_000],
        [900_000, 50_000],
      ]
        .map(([before, after]) => ({
          actor: { userId: admin.userId, name: 'Ada' },
          before: { secondApprovalAbove: before },
          after: { secondApprovalAbove: after },
        }))
        .toReversed(),
    )
    expect(await countEvents(superDb, acme.id, 'settings.changed')).toBe(3)
    const told = await acme.noticesOf()
    expect(told).toHaveLength(6)
    for (const { userId } of [other, accountant]) {
      expect(told.filter((each) => each.userId === userId)).toEqual(
        Array(3).fill({ userId, kind: 'approval-rules-changed' }),
      )
    }
  })

  test('each area of a change is kept apart, and what stays the same is not a change', async () => {
    const acme = await company()
    const both = await acme.person(['admin', 'accountant'])
    const manager = await acme.person(['manager'])
    const body = { retentionYears: 11, vatRegistered: false, siren: '732829320', secondApproverId: manager.userId }
    expect(await both.outcome('PATCH', '/accounting-settings', body)).toEqual([200])
    expect(await both.outcome('PATCH', '/accounting-settings', body)).toEqual([200])
    const changes = (await acme.changes()).map(({ area, before, after }) => ({ area, before, after }))
    expect(changes).toHaveLength(3)
    expect(changes).toEqual(
      expect.arrayContaining([
        { area: 'approval', before: { secondApproverId: null }, after: { secondApproverId: manager.userId } },
        { area: 'retention', before: { retentionYears: null }, after: { retentionYears: 11 } },
        {
          area: 'accounts',
          before: { vatRegistered: true, siren: null },
          after: { vatRegistered: false, siren: '732829320' },
        },
      ]),
    )
  })

  test('the format of the export is one that a file can be made with', async () => {
    const acme = await company()
    const accountant = await acme.person(['accountant'])
    const choose = (exportFormat: unknown) => accountant.send('PATCH', '/accounting-settings', { exportFormat })
    for (const format of Object.values(CSV_FORMATS)) {
      expect((await choose(format)).body.exportFormat).toEqual(format)
    }
    const { default: standard } = CSV_FORMATS
    const debitCredit = ['debit', 'credit'].map((field) => ({ header: field, field }))
    const others = ENTRY_FIELDS.filter((field) => !['debit', 'credit', 'amount'].includes(field))
    const every = others.map((field) => ({ header: field, field }))
    expect((await choose({ ...standard, columns: [...every, ...debitCredit] })).status).toBe(200)
    const signed = [...every, { header: 'Amount', field: 'amount' }]
    expect((await choose({ ...standard, columns: signed, amounts: 'signed' })).status).toBe(200)
    for (const wrong of [
      { ...standard, columns: signed },
      { ...standard, amounts: 'signed' },
      { ...standard, columns: [{ header: 'x', field: 'password' }, ...debitCredit] },
      { ...standard, columns: [{ header: 'a\u202eb', field: 'text' }, ...debitCredit] },
      { ...standard, delimiter: '|' },
      { ...standard, note: 'x' },
      {},
    ]) {
      expect((await choose(wrong)).body).toEqual({ code: 'INVALID_REQUEST' })
    }
    expect((await choose(null)).body.exportFormat).toBeNull()
  })

  test('nothing wrong gets in', async () => {
    const acme = await company()
    const both = await acme.person(['admin', 'accountant'])
    for (const body of [
      {},
      { currency: 'EUR' },
      { siren: '12345678' },
      { secondApprovalAbove: -1 },
      { secondApprovalAbove: 1.5 },
      { journal: '' },
      { employeesAccountName: 'Staff\u0007' },
      { secondApproverId: `urn:uuid:${randomUUID()}` },
    ]) {
      expect(await both.outcome('PATCH', '/accounting-settings', body), JSON.stringify(body)).toEqual([
        400,
        'INVALID_REQUEST',
      ])
    }
    expect(await acme.changes()).toEqual([])
  })

  test('a value of another type is refused, and never read as a value that was not sent', async () => {
    const acme = await company()
    const both = await acme.person(['admin', 'accountant'])
    const { id } = named((await both.get('/categories')).categories, 'Meals')
    const limit = { id: randomUUID(), kind: 'limit', categoryId: id, level: 'block' }
    for (const [method, url, body] of [
      ['PATCH', '/accounting-settings', { secondApprovalAbove: '' }],
      ['PATCH', '/accounting-settings', { vatRegistered: null }],
      ['PATCH', `/categories/${id}`, { vatRecoveryPercent: null }],
      ['PATCH', `/categories/${id}`, { account: 5820 }],
      ['POST', '/rules', { ...limit, amount: null }],
      ['POST', '/rules', { ...limit, amount: '5' }],
    ] as const) {
      expect(await both.outcome(method, url, body), JSON.stringify(body)).toEqual([400, 'INVALID_REQUEST'])
    }
    expect(await acme.changes()).toEqual([])
  })

  test.each([
    { loss: 'the role', values: { roles: ['employee' as const] }, refused: [403, 'FORBIDDEN'] },
    { loss: 'the membership', values: { removedAt: new Date() }, refused: [404, 'NOT_FOUND'] },
  ])('someone who lost $loss meanwhile no longer changes anything', async ({ values, refused }) => {
    const acme = await company()
    const admin = await acme.person(['admin'])
    await acme.person(['admin'])
    await settingsOf(acme)
    let answer: Promise<unknown[]> | undefined
    await superDb.transaction(async (tx) => {
      await tx.select().from(accountingSettings).where(eq(accountingSettings.companyId, acme.id)).for('update')
      answer = admin.outcome('PATCH', '/accounting-settings', { secondApprovalAbove: 1 })
      await untilWaiting(superDb, 1)
      await tx.update(membership).set(values).where(eq(membership.userId, admin.userId))
    })
    expect(await answer).toEqual(refused)
    expect((await settingsOf(acme)).secondApprovalAbove).toBeNull()
  })
})

describe('categories', () => {
  test('an employee sees names and no accounts', async () => {
    const acme = await company()
    const accountant = await acme.person(['accountant'])
    const { categories } = await accountant.get('/categories')
    const accounts = { account: '5820', accountName: 'Travel', vatAccount: '1171', vatAccountName: 'VAT' }
    await accountant.send('PATCH', `/categories/${named(categories, 'Meals').id}`, accounts)
    const seen = named((await accountant.get('/categories')).categories, 'Meals')
    expect(seen).toMatchObject(accounts)
    const { id, name, kind, needsAttendees, position, archived } = seen
    const employee = await (await acme.person(['employee', 'manager'])).get('/categories')
    expect(employee.categories[0]).toEqual({ id, name, kind, needsAttendees, position, archived })
  })

  test('an administrator adds one, once, under the id that was sent', async () => {
    const acme = await company()
    const admin = await acme.person(['admin'])
    const id = randomUUID()
    const body = { id, name: '  Client gifts ', kind: 'gift', needsAttendees: true, vatRecoveryPercent: 0 }
    const answers = await Promise.all(Array.from({ length: 10 }, () => admin.send('POST', '/categories', body)))
    expect(answers.map(({ status }) => status).sort()).toEqual([...Array(9).fill(200), 201])
    for (const answer of answers) expect(answer.body).toEqual({ id })
    const { categories } = await admin.get('/categories')
    expect(categories).toHaveLength(12)
    expect(categories.at(-1)).toMatchObject({ ...body, name: 'Client gifts', position: 12, account: null })
    expect(await acme.changes()).toMatchObject([
      { area: 'category', targetId: id, before: null, after: { name: 'Client gifts', kind: 'gift' } },
    ])

    const other = await acme.person(['admin'])
    expect(await other.outcome('POST', '/categories', body)).toEqual([409, 'ID_ALREADY_USED'])
    // One that the company started with was sent by nobody.
    const taken = { ...body, id: categories[0].id }
    expect(await admin.outcome('POST', '/categories', taken)).toEqual([409, 'ID_ALREADY_USED'])
    const elsewhere = await (await company()).person(['admin'])
    expect(await elsewhere.outcome('POST', '/categories', body)).toEqual([201])
  })

  test('two that are used have different names, and an archived one gives its name back', async () => {
    const acme = await company()
    const admin = await acme.person(['admin'])
    const { categories } = await admin.get('/categories')
    const [meals, hotel] = [named(categories, 'Meals'), named(categories, 'Hotel')]
    const add = (name: string) => admin.outcome('POST', '/categories', { id: randomUUID(), name })
    const change = (id: string, body: object) => admin.outcome('PATCH', `/categories/${id}`, body)
    expect(await add('mEALS')).toEqual([409, 'NAME_TAKEN'])
    expect(await change(hotel.id, { name: 'MEALS' })).toEqual([409, 'NAME_TAKEN'])
    expect(await change(meals.id, { name: 'MEALS' })).toEqual([200])
    expect(await change(meals.id, { archived: true })).toEqual([200])
    expect(await add('Meals')).toEqual([201])
    expect(await change(meals.id, { archived: false })).toEqual([409, 'NAME_TAKEN'])
    expect(await change(meals.id, { archived: false, name: 'Old meals' })).toEqual([200])
    const [, archiving, , unarchiving] = await acme.changes()
    expect(archiving).toMatchObject({ before: { archived: false }, after: { archived: true } })
    expect(unarchiving).toMatchObject({
      before: { name: 'MEALS', archived: true },
      after: { name: 'Old meals', archived: false },
    })
  })

  test('an accountant changes the accounts and the VAT, and nothing else', async () => {
    const acme = await company()
    const accountant = await acme.person(['accountant'])
    const [admin, employee] = [await acme.person(['admin']), await acme.person(['employee'])]
    const { id } = named((await admin.get('/categories')).categories, 'Other')
    const change = { account: '6640', vatRecoveryPercent: 50 }
    expect(await employee.outcome('PATCH', `/categories/${id}`, change)).toEqual([403, 'FORBIDDEN'])
    const answer = await accountant.send('PATCH', `/categories/${id}`, change)
    expect(answer).toMatchObject({ status: 200, body: { id, name: 'Other', ...change } })
    const reserved = [{ name: 'Fees' }, { kind: 'gift' }, { archived: true }, { needsAttendees: true }, { position: 1 }]
    for (const body of reserved) {
      for (const sent of [body, { ...body, account: '1' }]) {
        expect(await accountant.outcome('PATCH', `/categories/${id}`, sent)).toEqual([403, 'FORBIDDEN'])
      }
    }
    expect(named((await admin.get('/categories')).categories, 'Other')).toEqual(answer.body)
    const added = { id: randomUUID(), name: 'Fees' }
    expect(await accountant.outcome('POST', '/categories', added)).toEqual([403, 'FORBIDDEN'])
    expect(await admin.outcome('PATCH', `/categories/${id}`, { kind: 'gift', account: null })).toEqual([200])
    expect(await admin.outcome('PATCH', `/categories/${id}`, { kind: 'lunch' })).toEqual([400, 'INVALID_REQUEST'])
  })

  test('one that does not exist, or that another company has, is not found', async () => {
    const acme = await company()
    const admin = await acme.person(['admin'])
    const elsewhere = await (await company()).person(['admin'])
    const { id } = named((await elsewhere.get('/categories')).categories, 'Meals')
    for (const missing of [id, randomUUID()]) {
      expect(await admin.outcome('PATCH', `/categories/${missing}`, { name: 'x' })).toEqual([404, 'NOT_FOUND'])
    }
  })

  test('the kind of a reading finds a category, or the nearest one, or none', async () => {
    const acme = await company()
    await settingsOf(acme)
    const nameOf = (kind: Parameters<typeof categoryOfKind>[2]) =>
      acme.inside(async (tx) => {
        const id = (await categoryOfKind(tx, acme.id, kind))?.id
        if (id === undefined) return null
        const [found] = await tx.select({ name: category.name }).from(category).where(eq(category.id, id))
        return found?.name
      })
    const expected = {
      meal: 'Meals',
      flight: 'Train and flight',
      'public-transport': 'Taxi and public transport',
      'car-rental': 'Taxi and public transport',
      toll: 'Parking and tolls',
      phone: 'Software and phone',
      entertainment: 'Meals',
      gift: null,
      fee: null,
      other: null,
    } as const
    for (const [kind, name] of Object.entries(expected)) {
      expect(await nameOf(kind as keyof typeof expected), kind).toBe(name)
    }
    const admin = await acme.person(['admin'])
    await admin.send('POST', '/categories', { id: randomUUID(), name: 'Flights', kind: 'flight' })
    expect(await nameOf('flight')).toBe('Flights')
    const { categories } = await admin.get('/categories')
    await admin.send('PATCH', `/categories/${named(categories, 'Flights').id}`, { archived: true })
    expect(await nameOf('flight')).toBe('Train and flight')
    await admin.send('PATCH', `/categories/${named(categories, 'Train and flight').id}`, { archived: true })
    expect(await nameOf('flight')).toBeNull()
  })

  test('the kind of a reading finds a category in a company that has not opened its settings', async () => {
    const acme = await company()
    expect(await acme.inside((tx) => categoryOfKind(tx, acme.id, 'hotel'))).not.toBeNull()
  })
})

test('projects are added, renamed and archived by administrators, and seen by everyone', async () => {
  const acme = await company()
  const [admin, accountant] = [await acme.person(['admin']), await acme.person(['accountant'])]
  const employee = await acme.person(['employee'])
  const id = randomUUID()
  const body = { id, name: 'New office', code: 'P-12' }
  expect(await accountant.outcome('POST', '/projects', body)).toEqual([403, 'FORBIDDEN'])
  expect(await admin.send('POST', '/projects', body)).toEqual({ status: 201, body: { id } })
  expect(await admin.send('POST', '/projects', body)).toEqual({ status: 200, body: { id } })
  const second = { id: randomUUID(), name: 'new OFFICE' }
  expect(await admin.outcome('POST', '/projects', second)).toEqual([409, 'NAME_TAKEN'])
  expect(await employee.get('/projects')).toEqual({ projects: [{ ...body, archived: false }] })
  expect(await admin.outcome('PATCH', `/projects/${randomUUID()}`, { name: 'x' })).toEqual([404, 'NOT_FOUND'])
  const answer = await admin.send('PATCH', `/projects/${id}`, { archived: true, code: null })
  expect(answer).toEqual({ status: 200, body: { id, name: 'New office', code: null, archived: true } })
  expect(await admin.outcome('POST', '/projects', second)).toEqual([201])
  expect(await admin.outcome('PATCH', `/projects/${id}`, { archived: false })).toEqual([409, 'NAME_TAKEN'])
  expect((await acme.changes()).map(({ area, before, after }) => ({ area, before, after }))).toEqual([
    { area: 'project', before: null, after: { name: 'New office', code: 'P-12' } },
    {
      area: 'project',
      before: { code: 'P-12', archived: false },
      after: { code: null, archived: true },
    },
    { area: 'project', before: null, after: { name: 'new OFFICE', code: null } },
  ])
})

describe('rules', () => {
  test('there is one of each kind, and one limit for each category', async () => {
    const acme = await company()
    const admin = await acme.person(['admin'])
    const { categories } = await admin.get('/categories')
    const [meals, hotel] = [named(categories, 'Meals').id, named(categories, 'Hotel').id]
    const add = (body: object) => admin.outcome('POST', '/rules', { id: randomUUID(), level: 'warn', ...body })
    const limit = { kind: 'limit', categoryId: meals, amount: 5_000 }
    expect(await add(limit)).toEqual([201])
    expect(await add(limit)).toEqual([409, 'RULE_EXISTS'])
    expect(await add({ ...limit, categoryId: hotel })).toEqual([201])
    expect(await add({ kind: 'duplicate' })).toEqual([409, 'RULE_EXISTS'])
    const elsewhere = await (await company()).person(['admin'])
    const theirs = named((await elsewhere.get('/categories')).categories, 'Meals').id
    for (const categoryId of [randomUUID(), theirs]) {
      expect(await add({ ...limit, categoryId })).toEqual([422, 'UNKNOWN_CATEGORY'])
    }
    for (const wrong of [
      { kind: 'limit', amount: 5_000 },
      { kind: 'duplicate', days: 3 },
      { kind: 'max-delay', days: 0 },
      { kind: 'max-delay', amount: 3 },
      { kind: 'receipt-required', amount: -1 },
      { ...limit, categoryId: hotel, level: 'stop' },
    ]) {
      expect(await add(wrong), JSON.stringify(wrong)).toEqual([400, 'INVALID_REQUEST'])
    }
    const { rules } = await (await acme.person(['employee'])).get('/rules')
    expect(rules).toHaveLength(5)
    expect(rules).toContainEqual({ id: expect.any(String), ...limit, days: null, currency: 'CHF', level: 'warn' })
  })

  test('are changed and removed with what their kind has, by administrators', async () => {
    const acme = await company()
    const [admin, accountant] = [await acme.person(['admin']), await acme.person(['accountant'])]
    const { rules } = await admin.get('/rules')
    const delay = rules.find(({ kind }: { kind: string }) => kind === 'max-delay')
    const url = `/rules/${delay.id}`
    expect(await accountant.outcome('PATCH', url, { days: 30 })).toEqual([403, 'FORBIDDEN'])
    expect(await admin.outcome('PATCH', url, { amount: 30 })).toEqual([400, 'INVALID_REQUEST'])
    expect(await admin.send('PATCH', url, { days: 30 })).toEqual({ status: 200, body: { ...delay, days: 30 } })
    expect(await accountant.outcome('DELETE', url)).toEqual([403, 'FORBIDDEN'])
    expect(await admin.send('DELETE', url)).toEqual({ status: 204, body: null })
    expect(await admin.outcome('DELETE', url)).toEqual([404, 'NOT_FOUND'])
    expect(await admin.outcome('PATCH', url, { days: 30 })).toEqual([404, 'NOT_FOUND'])
    expect(await acme.changes()).toMatchObject([
      { area: 'rule', targetId: delay.id, before: { days: 90 }, after: { days: 30 } },
      { area: 'rule', targetId: delay.id, before: { kind: 'max-delay', days: 30, level: 'warn' }, after: null },
    ])
    // It is not given back to the company that did not want it.
    expect((await admin.get('/rules')).rules).toHaveLength(2)
  })

  test('of two administrators, the second does not undo what the first one decided', async () => {
    const acme = await company()
    const [first, second] = [await acme.person(['admin']), await acme.person(['admin'])]
    const { rules } = await first.get('/rules')
    const { id } = rules.find(({ kind }: { kind: string }) => kind === 'max-delay')
    const url = `/rules/${id}`
    const changed = [409, 'CHANGED_MEANWHILE']
    // Both pages show 90 days, and a warning.
    const seen = { expectedDays: 90, expectedLevel: 'warn' }
    expect(await first.outcome('PATCH', url, { days: 30, ...seen })).toEqual([200])
    expect(await second.outcome('PATCH', url, { days: 60, ...seen })).toEqual(changed)
    expect(await second.outcome('PATCH', url, { level: 'block', ...seen })).toEqual(changed)
    expect(await second.outcome('DELETE', `${url}?expectedDays=90&expectedLevel=warn`)).toEqual(changed)
    // The first one did not hear the answer, and sends it again.
    expect(await first.outcome('PATCH', url, { days: 30, ...seen })).toEqual([200])
    expect(await acme.changes()).toHaveLength(1)

    const now = { expectedDays: 30, expectedLevel: 'warn' }
    const both = await Promise.all([
      first.outcome('PATCH', url, { days: 10, ...now }),
      second.outcome('PATCH', url, { days: 20, ...now }),
    ])
    expect(both.map(([status]) => status).sort()).toEqual([200, 409])
    const { days } = (await first.get('/rules')).rules.find((rule: { id: string }) => rule.id === id)
    expect(await second.outcome('DELETE', `${url}?expectedDays=${days}&expectedLevel=warn`)).toEqual([204])
  })

  test('the others are told of one that blocks, before or after the change, and of no other', async () => {
    const acme = await company()
    const admin = await acme.person(['admin'])
    const accountant = await acme.person(['accountant'])
    await acme.person(['manager'])
    const { rules } = await admin.get('/rules')
    const url = `/rules/${rules.find(({ kind }: { kind: string }) => kind === 'receipt-required').id}`
    const steps: [string, object | undefined, number][] = [
      ['PATCH', { amount: 1_000 }, 0],
      ['PATCH', { level: 'block' }, 1],
      ['PATCH', { amount: 2_000 }, 2],
      ['PATCH', { amount: 2_000 }, 2],
      ['PATCH', { level: 'warn' }, 3],
      ['PATCH', { level: 'block' }, 4],
      ['DELETE', undefined, 5],
    ]
    for (const [method, body, count] of steps) {
      await admin.send(method, url, body)
      expect(await acme.noticesOf(), `${method} ${JSON.stringify(body)}`).toEqual(
        Array(count).fill({ userId: accountant.userId, kind: 'approval-rules-changed' }),
      )
    }
    const { id } = named((await admin.get('/categories')).categories, 'Meals')
    const limit = { id: randomUUID(), kind: 'limit', categoryId: id, amount: 1, level: 'block' }
    expect(await admin.outcome('POST', '/rules', limit)).toEqual([201])
    expect(await admin.outcome('POST', '/rules', limit)).toEqual([200])
    expect(await acme.noticesOf()).toHaveLength(6)
  })
})

describe('VAT rates', () => {
  // Swiss rates since 1 January 2024: https://www.estv.admin.ch/de/mwst-steuersaetze-schweiz
  test('of the country and of the company, on a day', async () => {
    const acme = await company()
    const [accountant, employee] = [await acme.person(['accountant']), await acme.person(['employee'])]
    const old = { id: randomUUID(), rate: 770, label: 'Old rate', from: '2018-01-01', until: '2023-12-31' }
    expect(await employee.outcome('POST', '/vat-rates', old)).toEqual([403, 'FORBIDDEN'])
    expect(await accountant.send('POST', '/vat-rates', old)).toEqual({ status: 201, body: { id: old.id } })
    expect(await accountant.outcome('POST', '/vat-rates', old)).toEqual([200])
    const open = { id: randomUUID(), rate: 500, label: 'Special', from: '2026-01-01' }
    expect(await accountant.outcome('POST', '/vat-rates', open)).toEqual([201])

    const swiss = { standard: 810, reduced: expect.arrayContaining([260, 380]) }
    expect(await employee.get('/vat-rates?day=2026-12-01')).toEqual({
      country: swiss,
      own: [{ ...open, until: null }],
      ownOnOtherDays: [old],
    })
    expect(await employee.get('/vat-rates?day=2023-12-31')).toMatchObject({ own: [old] })
    expect(await employee.get('/vat-rates?day=1990-01-01')).toMatchObject({ country: null, own: [] })
    const rates = (day: string) =>
      acme.inside(async (tx) => vatRatesFor(tx, await accountingOf(tx, server.deps, acme.id), day))
    expect(await rates('2026-01-01')).toEqual({ country: swiss, own: [{ rate: 500, label: 'Special' }] })
    expect(await rates('2025-12-31')).toEqual({ country: swiss, own: [] })
    expect(await rates('1990-01-01')).toEqual({ country: null, own: [] })
  })

  test('one is not there twice on a day, and is removed by an accountant', async () => {
    const acme = await company()
    const accountant = await acme.person(['accountant'])
    const add = (from: string, until?: string, rate = 500) =>
      accountant.outcome('POST', '/vat-rates', { id: randomUUID(), rate, label: 'Own', from, until })
    expect(await add('2026-01-01', '2026-06-30')).toEqual([201])
    expect(await add('2026-01-01', '2026-01-31')).toEqual([409, 'RATE_EXISTS'])
    expect(await add('2025-01-01')).toEqual([409, 'RATE_EXISTS'])
    expect(await add('2026-06-30')).toEqual([409, 'RATE_EXISTS'])
    expect(await add('2026-07-01')).toEqual([201])
    expect(await add('2026-01-01', undefined, 501)).toEqual([201])
    expect(await add('2026-02-01', '2026-01-31', 502)).toEqual([400, 'INVALID_REQUEST'])
    expect(await add('2026-02-30', undefined, 502)).toEqual([400, 'INVALID_REQUEST'])
    expect(await add('2026-02-01', undefined, 10_001)).toEqual([400, 'INVALID_REQUEST'])
    const [first] = await superDb
      .select()
      .from(vatRate)
      .where(and(eq(vatRate.companyId, acme.id), eq(vatRate.untilDay, '2026-06-30')))
    const admin = await acme.person(['admin'])
    expect(await admin.outcome('DELETE', `/vat-rates/${first?.id}`)).toEqual([403, 'FORBIDDEN'])
    expect(await accountant.outcome('DELETE', `/vat-rates/${first?.id}`)).toEqual([204])
    expect(await accountant.outcome('DELETE', `/vat-rates/${first?.id}`)).toEqual([404, 'NOT_FOUND'])
    expect((await acme.changes()).at(-1)).toMatchObject({
      area: 'vat-rate',
      targetId: first?.id,
      before: { rate: 500, label: 'Own', from: '2026-01-01', until: '2026-06-30' },
      after: null,
    })
  })

  test.each(['', '?day=', '?day=2026-02-30', '?day=0000-01-01', '?other=1'])(
    'a wrong day is refused: "%s"',
    async (query) => {
      const acme = await company()
      const employee = await acme.person(['employee'])
      expect(await employee.outcome('GET', `/vat-rates${query}`)).toEqual([400, 'INVALID_REQUEST'])
    },
  )
})

test('the changes are read page by page, by those who may read the activity', async () => {
  const acme = await company()
  const [admin, manager] = [await acme.person(['admin']), await acme.person(['manager'])]
  expect(await manager.outcome('GET', '/setting-changes')).toEqual([403, 'FORBIDDEN'])
  const names = ['One', 'Two', 'Three', 'Four', 'Five']
  for (const name of names) await admin.send('POST', '/projects', { id: randomUUID(), name })
  // The same moment for all, so that only the id tells them apart.
  await superDb.execute(sql`update app.setting_change set at = now() where company_id = ${acme.id}`)
  const seen: string[] = []
  let query = ''
  for (let page = 1; page <= 3; page++) {
    const { changes, next } = await admin.get(`/setting-changes?area=project&limit=2${query}`)
    seen.push(...changes.map(({ after }: { after: { name: string } }) => after.name))
    expect(next === null).toBe(page === 3)
    query = `&before=${next}`
  }
  expect(seen.sort()).toEqual(names.sort())
  expect((await admin.get('/setting-changes?area=rule')).changes).toEqual([])
  for (const wrong of ['area=salary', 'limit=0', 'limit=101', 'before=x']) {
    expect(await admin.outcome('GET', `/setting-changes?${wrong}`), wrong).toEqual([400, 'INVALID_REQUEST'])
  }
})
