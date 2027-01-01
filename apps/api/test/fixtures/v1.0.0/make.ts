import { createHash, randomUUID } from 'node:crypto'
import { cpSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Country, Role } from '@reimbear/core'
import { sql } from 'drizzle-orm'
import { expect, test } from 'vitest'
import openapi from '../../../../../packages/api-types/openapi.json' with { type: 'json' }
import { createDb } from '../../../src/db/client.ts'
import { pdf } from '../../support/hostile-files.ts'
import { seedMember, seedPerson, seedSession } from '../../support/identity.ts'
import { createTestDatabase } from '../../support/postgres.ts'
import { photo, sendReceipt } from '../../support/receipts.ts'
import { startTestServer } from '../../support/server.ts'

// Makes what is in this folder. It runs in the code of version 1.0.0 and never here: SOURCE.md says how.

const HERE = import.meta.dirname
const PASSWORD = 'correct horse battery staple'

type Body = ReturnType<typeof JSON.parse>

/** What differs from one country to the next. The amounts are in the smallest unit of its currency. */
const COMPANIES = [
  {
    ...{ country: 'CH', currency: 'CHF', locale: 'de' as const, rates: [810, 260], optionId: null },
    ...{ company: 'CH5604835012345678009', olga: 'CH9300762011623852957', later: 'CH7280005000088877766' },
  },
  {
    ...{ country: 'FR', currency: 'EUR', locale: 'fr' as const, rates: [1000, 550], optionId: 'car-5-cv' },
    ...{ company: 'FR7630006000011234567890189', olga: 'FR1420041010050500013M02606' },
    later: 'FR7630004000031234567890143',
  },
  {
    ...{ country: 'DE', currency: 'EUR', locale: 'de' as const, rates: [1900, 700], optionId: null },
    ...{ company: 'DE89370400440532013000', olga: 'DE02120300000000202051' },
    later: 'DE02500105170137075030',
  },
] as const satisfies readonly { country: Country; [field: string]: unknown }[]

test('the database that version 1.0.0 leaves, and what it answers', { timeout: 600_000 }, async () => {
  const database = await createTestDatabase()
  const superDb = createDb(database.superuserUrl)
  const server = await startTestServer(database, { env: { SIGNUPS: 'open' } })
  await storeRates()

  let clients = 0
  const ip = () => {
    clients += 1
    return `10.9.${clients >> 8}.${clients & 255}`
  }
  const answers: { company: string; who: string; url: string; status: number; type: string; body: unknown }[] = []
  const people: { company: string; who: string; id: string }[] = []
  for (const place of COMPANIES) await fill(place)
  const schemas = ['app', 'auth', 'ref']
  const tables: Record<string, unknown[]> = {}
  const { rows: names } = await superDb.execute<{ name: string }>(
    sql`select table_schema || '.' || table_name as name from information_schema.tables
        where table_type = 'BASE TABLE' and table_schema in (${sql.join(schemas, sql`, `)}) order by 1`,
  )
  for (const { name } of names) {
    // Who signs in is no matter of an update, and a session ends after some days.
    if (['auth.session', 'auth.recovery_code', 'auth.rate_limit', 'auth.outbox'].includes(name)) continue
    const { rows } = await superDb.execute<{ row: unknown }>(sql`select to_jsonb(t) as row from ${sql.raw(name)} as t`)
    if (rows.length > 0) tables[name] = rows.map(({ row }) => row)
  }
  // Only now, because some answers are written into the activity log.
  const madeAt = new Date().toISOString()
  for (const { country } of COMPANIES) await ask(country)

  // One line for each row and for each answer, so that a difference between two of these files can be read.
  const lines = (rows: readonly unknown[]) => rows.map((row) => JSON.stringify(row)).join(',\n')
  const list = Object.entries(tables).map(([name, rows]) => `${JSON.stringify(name)}: [\n${lines(rows)}\n]`)
  writeFileSync(join(HERE, 'database.json'), `{\n${list.join(',\n')}\n}\n`)
  const head = `"madeAt": ${JSON.stringify(madeAt)},\n"people": [\n${lines(people)}\n]`
  writeFileSync(join(HERE, 'answers.json'), `{\n${head},\n"answers": [\n${lines(answers)}\n]\n}\n`)
  cpSync(server.env.FILES_DIR ?? '', join(HERE, 'files'), { recursive: true })
  await server.stop()
  await superDb.$client.end()
  await database.drop()

  /** What the two sources published in December 2026, for every day and month that the expenses are of. */
  async function storeRates(): Promise<void> {
    const days = ['2026-12-10', '2026-12-24', new Date().toISOString().slice(0, 10)]
    for (const day of days) {
      await superDb.execute(sql`insert into ref.exchange_rate (source, day, currency, per_euro) values
        ('ecb', ${day}, 'CHF', 0.9249), ('ecb', ${day}, 'JPY', 173.21), ('ecb', ${day}, 'USD', 1.0695)
        on conflict do nothing`)
    }
    await superDb.execute(sql`insert into ref.exchange_rate (source, day, currency, per_euro) values
      ('ec-monthly', '2026-12-01', 'CHF', 0.9312), ('ec-monthly', '2026-12-01', 'KES', 142.985)`)
  }

  async function fill({ country, currency, locale, rates, optionId, ...ibans }: (typeof COMPANIES)[number]) {
    const at = (name: string) => `${name.toLowerCase()}@${country.toLowerCase()}.test`
    const person = async (name: string) => {
      const seeded = await seedPerson(superDb, {
        ...{ email: at(name), name: `${name} ${country}`, password: PASSWORD, secondFactor: true, locale },
      })
      return { id: seeded.id, cookie: (await seedSession(superDb, seeded.id, 'password+totp')).cookie }
    }
    const founder = await person('Ada')
    const made = await server.call('POST', '/api/companies', {
      ...{ cookie: founder.cookie, body: { name: `Acme ${country}`, country, locale }, ip: ip() },
    })
    const companyId: string = made.json().id
    const actor = (who: string, { id, cookie }: { id: string; cookie: string }) => {
      people.push({ company: country, who, id })
      const must = async (method: string, url: string, body?: unknown): Promise<Body> => {
        const answer = await server.call(method, `/api${url}`, { cookie, company: companyId, body, ip: ip() })
        if (answer.statusCode >= 300) throw new Error(`${country} ${method} ${url} ${answer.statusCode} ${answer.body}`)
        return String(answer.headers['content-type']).includes('json') ? answer.json() : answer.rawPayload
      }
      return { id, cookie, company: companyId, must }
    }
    const join = async (who: string, roles: Role[]) => {
      const someone = await person(who)
      await seedMember(superDb, companyId, someone.id, roles)
      return actor(who, someone)
    }
    const ada = actor('Ada', founder)
    const olga = await join('Olga', ['employee'])
    const marc = await join('Marc', ['manager'])
    const alan = await join('Alan', ['accountant'])
    const lena = await join('Lena', ['employee'])
    const rosa = await join('Rosa', ['manager'])
    for (const { id } of [olga, lena]) await ada.must('PATCH', `/people/${id}`, { managerId: marc.id })

    // ------------------------------------------------------------------------------------------------ the settings
    const { categories } = await alan.must('GET', '/categories')
    const categoryOf = (kind: string | null): string =>
      categories.find((each: { kind: string | null }) => each.kind === kind).id
    const isFrench = country === 'FR'
    for (const { id, kind } of categories) {
      const accounts = isFrench
        ? { account: kind === null ? '625100' : '625700', accountName: 'Frais', vatAccount: '445660' }
        : { account: kind === null ? '6200' : '5820', accountName: 'Spesen', vatAccount: '1171' }
      await alan.must('PATCH', `/categories/${id}`, { ...accounts, vatAccountName: 'Input VAT' })
    }
    await alan.must('PATCH', `/categories/${categoryOf('hotel')}`, { vatRecoveryPercent: 50 })
    await alan.must('PATCH', '/accounting-settings', {
      ...{ employeesAccount: isFrench ? '421000' : '2000', employeesAccountName: 'Staff' },
      ...{ journal: 'EXP', journalName: 'Expenses', ...(isFrench && { siren: '732829320' }) },
    })
    await ada.must('PATCH', '/accounting-settings', { secondApprovalAbove: 1_000_000, secondApproverId: rosa.id })
    await ada.must('PATCH', '/accounting-settings', { retentionYears: 12 })
    await ada.must('POST', '/rules', {
      id: randomUUID(),
      kind: 'limit',
      level: 'warn',
      categoryId: categoryOf('hotel'),
      amount: 15_000,
    })
    await alan.must('POST', '/vat-rates', { id: randomUUID(), rate: 850, label: 'Overseas', from: '2026-01-01' })
    await ada.must('PUT', '/mileage/rates', { vehicleKind: 'motorcycle', fromDay: '2026-06-01', perKm: '0.41' })
    const projectId = randomUUID()
    await ada.must('POST', '/projects', { id: projectId, name: 'Trade fair', code: 'F-1' })
    const teamId = randomUUID()
    await ada.must('POST', '/teams', { id: teamId, name: 'Sales', managerId: marc.id })
    await ada.must('PUT', `/teams/${teamId}/members`, { add: [olga.id], remove: [] })

    // ------------------------------------------------------------------------------------------------ the accounts
    const address = { street: 'Rosenauweg', buildingNumber: '4', postCode: '8036', town: 'Zurich', country }
    const entry = (name: string, iban: string) => ({ iban, name, address, password: PASSWORD })
    const ofCompany = await alan.must('PUT', '/company-account', entry('Acme', ibans.company))
    await ada.must('POST', `/bank-accounts/${ofCompany.pending.id}/confirm`, { password: PASSWORD })
    const ofOlga = await olga.must('PUT', '/bank-account', entry('Olga Nowak', ibans.olga))
    await alan.must('POST', `/bank-accounts/${ofOlga.pending.id}/confirm`, { password: PASSWORD })
    await lena.must('PUT', '/bank-account', entry('Lena Roth', ibans.later))

    // ------------------------------------------------------------------------------------------------ the expenses
    const [standard, reduced] = rates
    const spend = async (who: typeof olga, input: object, file?: Buffer) => {
      const receipt = await sendReceipt(server.call, who, file ?? (await photo(40, 30)), {
        name: file ? 'Invoice.pdf' : 'lunch.jpg',
      })
      expect(receipt.answer.statusCode).toBe(201)
      const id = randomUUID()
      await who.must('POST', '/expenses', {
        ...{ id, receiptId: receipt.id, spentOn: '2026-12-10', categoryId: categoryOf('meal'), country, currency },
        ...input,
      })
      return who.must('GET', `/expenses/${id}`)
    }
    const vehicleId = randomUUID()
    const car = { id: vehicleId, kind: 'car', name: 'My car', registration: 'AB 123', optionId }
    await olga.must('POST', '/vehicles', car)
    const drive = (metres: number, to: string) =>
      olga.must('POST', '/mileage', {
        ...{ id: randomUUID(), vehicleId, spentOn: '2026-12-11', metres, from: 'Here', to },
        ...{ categoryId: categoryOf(null), note: 'To a customer' },
      })
    const versionOf = async (who: typeof olga, id: string) => (await who.must('GET', `/reports/${id}`)).version
    const send = async (title: string, ...expenses: { id: string }[]) => {
      const id = randomUUID()
      await olga.must('POST', '/reports', { id, title, expenseIds: expenses.map((each) => each.id) })
      const { expenses: shown } = await olga.must('GET', `/reports/${id}`)
      const explanations = shown.flatMap((each: Body) =>
        each.findings
          .filter(({ level }: Body) => level !== 'info')
          .map(({ kind }: Body) => ({ expenseId: each.id, kind, text: 'It was so.' })),
      )
      await olga.must('POST', `/reports/${id}/submit`, { version: await versionOf(olga, id), explanations })
      return id
    }
    const approve = async (id: string) =>
      marc.must('POST', `/approvals/${id}/approve`, { version: await versionOf(marc, id) })
    const review = async (id: string) => {
      const reports = [{ id, version: await versionOf(alan, id) }]
      expect((await alan.must('POST', '/review/complete', { reports })).results).toMatchObject([{ code: null }])
    }
    const inExport = async (...reportIds: string[]) => alan.must('POST', '/exports', { id: randomUUID(), reportIds })
    const pay = async (...reportIds: string[]) => {
      const id = randomUUID()
      const executeOn = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10)
      await alan.must('POST', '/payments', { id, executeOn, reportIds, byHand: [] })
      await alan.must('GET', `/payments/${id}/file`)
      return id
    }

    const lunch = await spend(olga, {
      ...{ merchant: 'Café du Port', amount: 4_650, projectId, attendees: ['Paul Client'], note: 'With a client' },
      lines: [
        { vatRate: standard, gross: 3_450 },
        { vatRate: reduced, gross: 1_200 },
      ],
    })
    const invoice = pdf([{ width: 120, height: 160 }])
    const hotel = await spend(
      olga,
      {
        ...{ merchant: 'Hotel Terminus', amount: 18_900, categoryId: categoryOf('hotel') },
        lines: [{ vatRate: standard, gross: 18_900 }],
      },
      invoice,
    )
    const inJapan = { merchant: '大阪', merchantLatin: 'Osaka', country: 'JP', currency: 'JPY', amount: 4_830 }
    const osaka = await spend(olga, { ...inJapan, taxes: [{ label: '消費税', rate: 1000, amount: 439 }] })
    const inUsa = { merchant: 'Diner', country: 'US', currency: 'USD', amount: 4_690, chargedAmount: 4_120 }
    const diner = await spend(olga, { ...inUsa, taxes: [{ label: 'Sales Tax', rate: 888, amount: 382 }] })
    const paid = await send('Lyon and Osaka', lunch, hotel, osaka, diner, await drive(97_500, 'Lyon'))
    await olga.must('POST', `/reports/${paid}/comments`, { body: 'The train was full.', expenseId: hotel.id })
    await approve(paid)
    // Accounting corrects a VAT: 20 cents less on the first line.
    const { expenses: waiting } = await alan.must('GET', '/review')
    const row = waiting.find((each: Body) => each.id === lunch.id)
    await alan.must('PATCH', `/review/expenses/${lunch.id}`, {
      version: row.version,
      lines: row.lines.map(({ vatRate, gross, vat }: Body, index: number) => ({
        ...{ vatRate, gross, vat: index === 0 ? vat - 20 : vat },
      })),
    })
    await review(paid)
    await inExport(paid)
    await alan.must('POST', `/payments/${await pay(paid)}/reimbursed`)

    const plain = (merchant: string, amount: number) =>
      spend(olga, { merchant, amount, lines: [{ vatRate: standard, gross: amount }] })
    const taken = await send('Taken back', await plain('Kiosk', 2_000))
    await approve(taken)
    await review(taken)
    await alan.must('POST', `/review/${taken}/reverse`, { id: randomUUID(), reason: 'Paid twice' })
    const prepared = await send('Prepared', await plain('Bistro', 5_500), await drive(40_000, 'Basel'))
    await approve(prepared)
    await review(prepared)
    await inExport(prepared)
    const cancelled = await pay(prepared)
    await alan.must('POST', `/payments/${cancelled}/cancel`, { notSent: true, reason: 'The wrong day' })
    await pay(prepared)
    const exported = await send('Exported', await plain('Buffet', 3_300))
    await approve(exported)
    await review(exported)
    await inExport(exported)
    const reviewed = await send('Reviewed', await plain('Trattoria', 7_100))
    await approve(reviewed)
    await review(reviewed)
    await approve(await send('Approved', await plain('Gasthaus', 6_200)))
    await send('Submitted', await plain('Brasserie', 8_300))
    const back = await send('Sent back', await plain('Imbiss', 1_150))
    const reason = { version: await versionOf(marc, back), reason: 'Who was there?' }
    await marc.must('POST', `/approvals/${back}/ask-correction`, reason)
    const draft = { id: randomUUID(), title: 'Draft', expenseIds: [(await plain('Confiserie', 1_081)).id] }
    await olga.must('POST', '/reports', draft)
    await plain('Loose', 2_162)
    await drive(12_345, 'Home')

    // Somebody who has left, with something that was never sent.
    const nora = await join('Nora', ['employee'])
    await spend(nora, { merchant: 'Nowhere', amount: 900, lines: [{ vatRate: standard, gross: 900 }] })
    const { members } = await ada.must('GET', '/members')
    await ada.must('DELETE', `/members/${members.find((each: Body) => each.userId === nora.id).id}`)
    ids.set(country, companyId)
    cookies.set(country, {
      Ada: ada.cookie,
      Olga: olga.cookie,
      Marc: marc.cookie,
      Alan: alan.cookie,
      Lena: lena.cookie,
    })
  }

  /** Every question that the API answers, put by everybody of a company. */
  async function ask(country: Country): Promise<void> {
    const company = ids.get(country) ?? ''
    type Parameter = { name: string; in: string; required?: boolean }
    const routes = Object.entries(openapi.paths as Record<string, { get?: { parameters?: Parameter[] } }>)
    const values: Record<string, string> = { day: '2026-12-11', from: 'JPY', to: 'EUR', currency: 'JPY' }
    const some = async (table: string, column = 'id') =>
      (
        await superDb.execute<{ id: string }>(
          sql`select ${sql.raw(column)}::text as id from app.${sql.raw(table)} where company_id = ${company} order by 1`,
        )
      ).rows.map(({ id }) => id)
    const named: Record<string, string[]> = {
      ...{ reports: await some('report'), expenses: await some('expense'), receipts: await some('receipt') },
      ...{ exports: await some('export'), payments: await some('payment_batch'), years: ['2026'] },
    }
    for (const [path, { get }] of routes) {
      const url = path.replace('/api', '')
      // Who signs in and how, or what belongs to no company.
      if (!get || /^\/(health|about|setup|sso|session|account|look)\b/.test(url)) continue
      const needed = (get.parameters ?? []).filter((each) => each.in === 'query' && each.required)
      const query = new URLSearchParams(needed.map(({ name }) => [name, values[name] ?? '']))
      const asked = new Set<string>()
      if (!url.includes('{')) asked.add(`${url}${needed.length > 0 ? `?${query}` : ''}`)
      if (url === '/review' || url === '/reports') {
        const states = ['approved', 'reviewed', 'exported', 'reimbursed']
        for (const state of states) asked.add(`${url}?state=${state}`)
      }
      if (url.includes('{')) {
        const [, kind = ''] = url.split('/')
        for (const id of named[kind] ?? named.years ?? []) {
          const one = url.replace(/\{(id|year)\}/, id).replace('{page}', '1')
          if (!url.endsWith('exports/{id}/file')) asked.add(one)
          else for (const format of ['csv', 'fec&closingDate=2026-12-31']) asked.add(`${one}?format=${format}`)
        }
      }
      for (const one of asked) {
        for (const [who, cookie] of Object.entries(cookies.get(country) ?? {})) {
          const answer = await server.call('GET', `/api${one}`, { cookie, company, ip: ip() })
          const type = String(answer.headers['content-type'] ?? '')
          const sha256 = createHash('sha256').update(answer.rawPayload).digest('hex')
          const body = type.includes('json') ? answer.json() : { sha256 }
          answers.push({ company: country, who, url: one, status: answer.statusCode, type, body })
        }
      }
    }
  }
})

const ids = new Map<string, string>()
const cookies = new Map<string, Record<string, string>>()
