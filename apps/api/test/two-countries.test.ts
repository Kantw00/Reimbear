import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { expect, test } from 'vitest'
import openapi from '../../../packages/api-types/openapi.json' with { type: 'json' }
import { withCompany } from '../src/db/with-company.ts'
import { type Journey, journeyIn, type Place } from './support/journey.ts'

// Two companies in two countries of one installation, with one administrator. Neither reads a word of the other.

const DENVER: Place = { country: 'US', currency: 'USD', timeZone: 'America/Denver', locale: 'en' }
const KYOTO: Place = { country: 'JP', currency: 'JPY', timeZone: 'Asia/Tokyo', locale: 'en', taxMode: 'rates' }

/** Gives a company something of each kind, all of it named after the place. */
async function fill(company: Journey, place: Place, word: string) {
  const { olga, ada, alan, marc, spend, drive, today } = company
  const isPrinted = place.taxMode !== 'rates'
  const taxed = (amount: number) =>
    isPrinted
      ? { taxes: [{ label: `Tax of ${word}`, rate: null, amount: 80 }] }
      : { lines: [{ vatRate: 1_000, gross: amount }] }
  await company.setUpBooks()
  await alan.must('PATCH', '/accounting-settings', { journalName: `Journal of ${word}` })
  if (!isPrinted) {
    await alan.must('POST', '/vat-rates', { id: randomUUID(), rate: 1_000, label: `Rate of ${word}`, from: today() })
  }
  const unit = place.country === 'US' ? { perMile: '0.765' } : { perKm: '21' }
  await alan.must('PUT', '/mileage/rates', { vehicleKind: 'car', fromDay: today(), ...unit })
  const teamId = randomUUID()
  await ada.must('POST', '/teams', { id: teamId, name: `Team of ${word}` })
  const projectId = randomUUID()
  await ada.must('POST', '/projects', { id: projectId, name: `Fair of ${word}` })

  const night = { id: randomUUID(), country: place.country, city: `${word} City`, cityId: null, amount: 18_000 }
  await ada.must('POST', '/policy/places', night)
  const guests = { id: randomUUID(), teamId, subject: 'guests', amount: 9_000 }
  await ada.must('POST', '/policy/exceptions', guests)
  const policy = await ada.must('GET', '/policy')
  const meal = await company.categoryOf('meal')
  const limits = [{ categoryId: meal.id, unit: 'day', amount: 1_000_000, level: 'warn' }]
  const rules = { ...policy.rules, limits, words: `Words of ${word}`, neverPaid: [`Fines of ${word}`] }
  await ada.must('PUT', '/policy', { ...rules, version: policy.version })

  const bank =
    place.country === 'US' ? { bankCode: '021000021', branchCode: '' } : { bankCode: '0005', branchCode: '012' }
  const account = (accountNumber: string) => ({
    national: { country: place.country, ...bank, accountNumber, bankName: `Bank of ${word}` },
  })
  await company.payFrom(account('7654321'))
  await company.payOlgaTo(account('0123456'))
  const lunch = await spend({ merchant: `Lunch in ${word}`, amount: 1_100, projectId, ...taxed(1_100) })
  const trip = await drive({ from: `${word} North`, to: `${word} South`, metres: 50_000 })
  const paid = await company.approved(lunch, trip)
  await olga.must('POST', `/reports/${paid}/comments`, { body: `Seen in ${word}`, expenseId: lunch.id })
  await company.reviewed(paid)
  await company.exported(paid)
  await company.paid([paid])
  // One that waits for its payment, one for its approval, and one for its owner.
  const waiting = await company.approved(await spend({ merchant: `Supper in ${word}`, amount: 2_200, ...taxed(2_200) }))
  await company.reviewed(waiting)
  await company.exported(waiting)
  const sent = await spend({ merchant: `Tea in ${word}`, amount: 3_300, ...taxed(3_300) })
  const expense = { id: sent.id, version: sent.version }
  await olga.must('POST', '/expenses/submit', { expenses: [expense], explanations: [] })
  const draft = await spend({ merchant: `Cake in ${word}`, amount: 4_400, ...taxed(4_400) })
  return { word, teamId, projectId, paid, waiting, draft, lunch, categoryId: meal.id, people: [olga, marc, alan] }
}

test('two companies in two countries read nothing of each other', { timeout: 180_000 }, async () => {
  const denver = await journeyIn(DENVER)
  const kyoto = await journeyIn(KYOTO, denver)
  expect(kyoto.ada.id).toBe(denver.ada.id)
  const [inDenver, inKyoto] = [await fill(denver, DENVER, 'Denver'), await fill(kyoto, KYOTO, 'Kyoto')]
  const { superDb, server } = denver

  /** The tables and views of the schema `app` with this column. */
  const withColumn = async (column: string) => {
    const { rows } = await superDb.execute<{ name: string }>(
      sql`select table_name as name from information_schema.columns
          where table_schema = 'app' and column_name = ${column} order by table_name`,
    )
    return rows.map(({ name }) => name)
  }
  const tables = await withColumn('company_id')
  const identified = (await withColumn('id')).filter((name) => tables.includes(name))
  const idsIn = async (companyId: string) => {
    const ids: string[] = []
    for (const table of identified) {
      const { rows } = await superDb.execute<{ id: string }>(
        sql`select id::text from app.${sql.raw(table)} where company_id = ${companyId}`,
      )
      ids.push(...rows.map(({ id }) => id))
    }
    return ids
  }
  const sides = [
    { own: denver, filled: inDenver, other: kyoto, others: inKyoto },
    { own: kyoto, filled: inKyoto, other: denver, others: inDenver },
  ]
  for (const { own, filled, other, others } of sides) {
    const theirIds = [...(await idsIn(other.companyId)), ...others.people.map(({ id }) => id)]
    expect(theirIds.length).toBeGreaterThan(50)
    const secrets = [others.word, ...theirIds]
    const everybody = [own.ada, own.olga, own.marc, own.alan]
    const leaks = (text: string) => secrets.filter((secret) => text.includes(secret))

    // Every list, for every role. The database has the settings, the policy and the places among them.
    const day = own.today()
    const values: Record<string, string> = { day, from: 'EUR', to: 'USD', currency: 'EUR' }
    type Parameter = { name: string; in: string; required?: boolean }
    const reading = Object.entries(openapi.paths as Record<string, { get?: { parameters?: Parameter[] } }>).flatMap(
      ([path, { get }]) => (get ? [{ path: path.replace('/api', ''), parameters: get.parameters ?? [] }] : []),
    )
    let seen = ''
    for (const { path, parameters } of reading.filter(({ path }) => !path.includes('{'))) {
      const needed = parameters.filter((each) => each.in === 'query' && each.required)
      const query = new URLSearchParams(needed.map(({ name }) => [name, values[name] ?? '']))
      // Ada has both companies, and the list of hers says so.
      for (const person of path === '/companies' ? everybody.slice(1) : everybody) {
        const answer = await person.ask('GET', `${path}?${query}`)
        expect(answer.statusCode, path).toBeLessThan(500)
        expect(leaks(answer.body), path).toEqual([])
        seen += answer.body
      }
    }
    // The same words are there for whoever has them, so the lists were not empty.
    for (const text of ['Team', 'Fair', 'Journal', 'Lunch in', 'Words', 'Fines', 'Tea in']) {
      expect(seen).toMatch(new RegExp(`${text}( of)? ${filled.word}`))
    }

    // Each object by its id, for everybody, as somebody who knows the ids of the others would ask.
    const known = [others.paid, others.waiting, others.draft.id, others.lunch.id, others.lunch.receiptId]
    const files = await superDb.execute<{ id: string }>(
      sql`select id from app.export where company_id = ${other.companyId}
          union all select id from app.payment_batch where company_id = ${other.companyId}`,
    )
    for (const { path } of reading.filter(({ path }) => path.includes('{id}'))) {
      for (const id of [...known, ...files.rows.map((row) => row.id)]) {
        const query = path === '/exports/{id}/file' ? '?format=csv' : ''
        const url = `${path.replace('{id}', id).replace('{page}', '1')}${query}`
        for (const person of everybody) {
          const answer = await person.ask('GET', url)
          expect([403, 404], `${url}: ${answer.body}`).toContain(answer.statusCode)
        }
      }
    }

    // Nothing of the others can be named in what is written either.
    const { draft } = filled
    const expense = { version: draft.version }
    const trip = { id: randomUUID(), spentOn: day, from: 'Here', to: 'There', metres: 10_000 }
    const { vehicles } = await other.olga.must('GET', '/vehicles')
    const policy = await own.ada.must('GET', '/policy')
    const limits = [{ categoryId: others.categoryId, unit: 'day', amount: 100, level: 'warn' }]
    const guests = { id: randomUUID(), teamId: others.teamId, subject: 'guests', amount: 100 }
    const payment = { id: randomUUID(), executeOn: day, reportIds: [others.waiting], byHand: [] }
    const ownDraft = `/expenses/${draft.id}`
    for (const [person, method, url, body] of [
      [own.olga, 'PATCH', ownDraft, { ...expense, categoryId: others.categoryId }],
      [own.olga, 'PATCH', ownDraft, { ...expense, projectId: others.projectId }],
      [own.olga, 'PATCH', ownDraft, { ...expense, receiptId: others.draft.receiptId }],
      [own.olga, 'POST', '/mileage', { ...trip, vehicleId: vehicles[0].id }],
      [own.olga, 'POST', '/reports', { id: randomUUID(), title: 'Ours', expenseIds: [others.draft.id] }],
      [own.ada, 'PUT', '/policy', { ...policy.rules, limits, version: policy.version }],
      [own.ada, 'POST', '/policy/exceptions', guests],
      [own.ada, 'PATCH', `/people/${own.olga.id}`, { managerId: other.marc.id }],
      [own.alan, 'POST', '/exports', { id: randomUUID(), reportIds: [others.waiting] }],
      [own.alan, 'POST', '/payments', payment],
    ] as const) {
      const answer = await person.send(method, url, body)
      const said = JSON.stringify(answer)
      expect([404, 422], `${method} ${url} ${said}`).toContain(answer.status)
      // A refusal can repeat the id that it is about, and nothing else of the others.
      expect(leaks(said).filter((secret) => !JSON.stringify(body).includes(secret))).toEqual([])
    }

    // And the role of the application sees in each table the rows of one company, whatever it asks.
    for (const table of tables) {
      const { rows } = await withCompany(server.deps.db, own.companyId, (tx) =>
        tx.execute<{ id: string }>(sql`select distinct company_id as id from app.${sql.raw(table)}`),
      )
      expect(
        rows.filter(({ id }) => id !== own.companyId),
        table,
      ).toEqual([])
    }
  }
  // What is new since version 1.0 has rows of both, or there would be nothing to keep apart.
  for (const table of ['policy', 'policy_amount', 'mileage_rate', 'bank_account', 'payment_batch']) {
    const { rows } = await superDb.execute(sql`select distinct company_id from app.${sql.raw(table)}`)
    expect(rows, table).toHaveLength(2)
  }
  // Each kept its own of everything, whatever the other one has.
  expect(await denver.olga.must('GET', '/companies/current')).toMatchObject({ currency: 'USD', taxMode: 'printed' })
  expect(await kyoto.olga.must('GET', '/companies/current')).toMatchObject({ currency: 'JPY', taxMode: 'rates' })
})
