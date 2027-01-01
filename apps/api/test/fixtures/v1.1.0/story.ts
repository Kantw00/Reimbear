import { randomUUID } from 'node:crypto'
import { isCountry, type Role } from '@reimbear/core'
import type { KeptReading, ReadFacts } from '@reimbear/reading'
import { expect } from 'vitest'
import { reading, readingUse } from '../../../src/db/accounting-schema.ts'
import type { Db } from '../../../src/db/client.ts'
import { pdf } from '../../support/hostile-files.ts'
import { seedMember, seedPerson, seedSession } from '../../support/identity.ts'
import { photo, sendReceipt } from '../../support/receipts.ts'
import type { startTestServer } from '../../support/server.ts'
import type { Company } from './companies.ts'
import { TOWN, writePolicy } from './policy.ts'

// What happened in each company, by requests as the web app makes them. Only the people, and what was read on a receipt,
// are written into the database: the one has an email in between, and the other a provider.

const PASSWORD = 'correct horse battery staple'

type Server = Awaited<ReturnType<typeof startTestServer>>
type Body = ReturnType<typeof JSON.parse>
export type Filled = { companyId: string; people: { who: string; id: string; cookie: string }[] }

let clients = 0
/** Each request comes from another address, so that the limits of the routes stay out of the way. */
export const nextAddress = () => {
  clients += 1
  return `10.9.${clients >> 8}.${clients & 255}`
}

export async function fill(superDb: Db, server: Server, place: Company): Promise<Filled> {
  const { country, currency, locale, home, far, rates, printed, accounts } = place
  /** Where there is a file for the bank, and where the whole story of version 1.0 is told too. */
  const isLong = isCountry(country)
  const people: Filled['people'] = []
  const person = async (name: string) => {
    const email = `${name.toLowerCase()}@${country.toLowerCase()}.test`
    const seeded = await seedPerson(superDb, {
      ...{ email, name: `${name} ${country}`, password: PASSWORD, secondFactor: true, locale },
    })
    return { who: name, id: seeded.id, cookie: (await seedSession(superDb, seeded.id, 'password+totp')).cookie }
  }
  const founder = await person('Ada')
  const made = await server.call('POST', '/api/companies', {
    ...{ cookie: founder.cookie, ip: nextAddress() },
    body: { name: `Acme ${country}`, country, locale, ...place.start },
  })
  const companyId: string = made.json().id
  const actor = (someone: Filled['people'][number]) => {
    people.push(someone)
    const { id, cookie } = someone
    const must = async (method: string, url: string, body?: unknown): Promise<Body> => {
      const answer = await server.call(method, `/api${url}`, { cookie, company: companyId, body, ip: nextAddress() })
      if (answer.statusCode >= 300) throw new Error(`${country} ${method} ${url} ${answer.statusCode} ${answer.body}`)
      return String(answer.headers['content-type']).includes('json') ? answer.json() : answer.rawPayload
    }
    return { id, cookie, company: companyId, must }
  }
  const join = async (who: string, roles: Role[]) => {
    const someone = await person(who)
    await seedMember(superDb, companyId, someone.id, roles)
    return actor(someone)
  }
  const ada = actor(founder)
  const olga = await join('Olga', ['employee'])
  const marc = await join('Marc', ['manager'])
  const alan = await join('Alan', ['accountant'])
  const lena = await join('Lena', ['employee'])
  const rosa = await join('Rosa', ['manager'])
  for (const { id } of [olga, lena]) await ada.must('PATCH', `/people/${id}`, { managerId: marc.id })

  // -------------------------------------------------------------------------------------------------- the settings
  if (place.movesTo) await ada.must('PATCH', '/companies/current/settings', { timeZone: place.movesTo })
  const { categories } = await alan.must('GET', '/categories')
  const categoryOf = (kind: string | null): string =>
    categories.find((each: { kind: string | null }) => each.kind === kind).id
  const isFrench = country === 'FR'
  for (const { id, kind } of categories) {
    const numbers = isFrench
      ? { account: kind === null ? '625100' : '625700', accountName: 'Frais', vatAccount: '445660' }
      : { account: kind === null ? '6200' : '5820', accountName: 'Spesen', vatAccount: '1171' }
    await alan.must('PATCH', `/categories/${id}`, { ...numbers, vatAccountName: 'Input VAT' })
  }
  if (rates.length > 0) {
    // Nothing comes back in a country without rules until the accounting says so.
    await alan.must('PATCH', `/categories/${categoryOf('meal')}`, { vatRecoveryPercent: 100 })
    await alan.must('PATCH', `/categories/${categoryOf('hotel')}`, { vatRecoveryPercent: 50 })
  }
  await alan.must('PATCH', '/accounting-settings', {
    ...{ employeesAccount: isFrench ? '421000' : '2000', employeesAccountName: 'Staff' },
    ...{ journal: 'EXP', journalName: 'Expenses', ...(isFrench && { siren: '732829320' }) },
  })
  await ada.must('PATCH', '/accounting-settings', { secondApprovalAbove: 1_000_000, secondApproverId: rosa.id })
  if (place.retentionYears !== null) {
    await ada.must('PATCH', '/accounting-settings', { retentionYears: place.retentionYears })
  }
  for (const own of place.ownRates) await alan.must('POST', '/vat-rates', { id: randomUUID(), ...own, from: FIRST })
  const motorcycle = { vehicleKind: 'motorcycle', fromDay: '2026-06-01', perKm: '0.41' }
  await ada.must('PUT', '/mileage/rates', motorcycle)
  if (place.carRate) await ada.must('PUT', '/mileage/rates', { vehicleKind: 'car', fromDay: FIRST, ...place.carRate })
  const projectId = randomUUID()
  await ada.must('POST', '/projects', { id: projectId, name: 'Trade fair', code: 'F-1' })
  const teamId = randomUUID()
  await ada.must('POST', '/teams', { id: teamId, name: 'Sales', managerId: marc.id })
  await ada.must('PUT', `/teams/${teamId}/members`, { add: [olga.id], remove: [] })
  await writePolicy(ada.must, place, teamId, categoryOf)

  // -------------------------------------------------------------------------------------------------- the accounts
  const address = { street: 'Main Street', buildingNumber: '4', postCode: '8036', town: 'Hometown', country }
  const entry = (name: string, account: object) => ({ ...account, name, address, password: PASSWORD })
  const ofCompany = await alan.must('PUT', '/company-account', entry('Acme', accounts.company))
  await ada.must('POST', `/bank-accounts/${ofCompany.pending.id}/confirm`, { password: PASSWORD })
  const ofOlga = await olga.must('PUT', '/bank-account', entry('Olga Nowak', accounts.olga))
  await alan.must('POST', `/bank-accounts/${ofOlga.pending.id}/confirm`, { password: PASSWORD })
  const ofLena = await lena.must('PUT', '/bank-account', entry('Lena Roth', accounts.lena))
  // In Switzerland she is paid from a list beside the file for the bank. Elsewhere her account still waits.
  const isLenaPaid = country === 'CH'
  if (isLenaPaid) await alan.must('POST', `/bank-accounts/${ofLena.pending.id}/confirm`, { password: PASSWORD })

  // -------------------------------------------------------------------------------------------------- the expenses
  /** The taxes of a purchase at home, as the company writes them down. */
  const taxed = (amount: number, rate = rates[0]) => {
    if (rate !== undefined) return { lines: [{ vatRate: rate, gross: amount }] }
    return { taxes: printed ? [{ ...printed, amount: taxIn(amount, printed.rate) }] : [] }
  }
  /** A purchase with its receipt, on which these facts were read if there are any. */
  const spend = async (who: typeof olga, input: Spent, { file, facts }: { file?: Buffer; facts?: ReadFacts } = {}) => {
    const { kind = 'meal', ...fields } = input
    const name = file ? 'Invoice.pdf' : 'lunch.jpg'
    const receipt = await sendReceipt(server.call, who, file ?? (await photo(40, 30)), { name })
    expect(receipt.answer.statusCode).toBe(201)
    const expense = {
      spentOn: '2026-12-10',
      country,
      currency,
      ...(fields.country ? {} : taxed(input.amount)),
      ...fields,
    }
    if (facts) await storeReading(who.id, receipt.id, expense, facts)
    const id = randomUUID()
    await who.must('POST', '/expenses', { id, receiptId: receipt.id, categoryId: categoryOf(kind), ...expense })
    return who.must('GET', `/expenses/${id}`)
  }
  async function storeReading(
    personId: string,
    receiptId: string,
    { merchant, spentOn, amount }: Spent & { spentOn: string },
    facts: ReadFacts,
  ): Promise<void> {
    const rate = rates[0] ?? printed?.rate
    const taxes = rate === undefined ? [] : [{ label: 'VAT', rate, amount: taxIn(amount, rate) }]
    const fields: KeptReading = {
      ...{ merchant: sure(merchant), merchantLatin: null, country: sure(country), date: sure(spentOn) },
      ...{ datePrinted: '10.12.2026', total: sure(amount), currency: sure(currency), taxes: sure(taxes) },
      ...{ tip: sure(0), kind: sure('hotel'), language: 'en', categoryId: categoryOf('hotel'), facts },
    }
    const [row] = await superDb
      .insert(reading)
      .values({ companyId, receiptId, state: 'done', provider: 'anthropic', fields, finishedAt: new Date() })
      .returning()
    const used = { reservedTokens: 9_000, inputTokens: 1_300, outputTokens: 180 }
    await superDb.insert(readingUse).values({ companyId, personId, readingId: row?.id ?? '', ...used })
  }
  const vehicleId = randomUUID()
  const car = { id: vehicleId, kind: 'car', name: 'My car', registration: 'AB 123', optionId: place.optionId }
  await olga.must('POST', '/vehicles', car)
  const drive = (way: Company['trip'], to: string) =>
    olga.must('POST', '/mileage', {
      ...{ id: randomUUID(), vehicleId, spentOn: '2026-12-11', ...way, from: 'Here', to },
      ...{ categoryId: categoryOf(null), note: 'To a customer' },
    })

  const versionOf = async (who: typeof olga, id: string) => (await who.must('GET', `/reports/${id}`)).version
  const sendAs = async (who: typeof olga, title: string, ...expenses: { id: string }[]): Promise<string> => {
    const id = randomUUID()
    await who.must('POST', '/reports', { id, title, expenseIds: expenses.map((each) => each.id) })
    const { expenses: shown } = await who.must('GET', `/reports/${id}`)
    const explanations = shown.flatMap((each: Body) =>
      [...new Set(each.findings.map(({ kind }: Body) => kind))].map((kind) => ({
        ...{ expenseId: each.id, kind, text: 'It was so.' },
      })),
    )
    await who.must('POST', `/reports/${id}/submit`, { version: await versionOf(who, id), explanations })
    return id
  }
  const send = (title: string, ...expenses: { id: string }[]) => sendAs(olga, title, ...expenses)
  const approve = async (id: string) =>
    marc.must('POST', `/approvals/${id}/approve`, { version: await versionOf(marc, id) })
  const review = async (id: string) => {
    const reports = [{ id, version: await versionOf(alan, id) }]
    expect((await alan.must('POST', '/review/complete', { reports })).results).toMatchObject([{ code: null }])
  }
  const inExport = async (...reportIds: string[]): Promise<string> => {
    const id = randomUUID()
    await alan.must('POST', '/exports', { id, reportIds })
    return id
  }
  const pay = async (...reportIds: string[]): Promise<string> => {
    const id = randomUUID()
    const executeOn = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10)
    await alan.must('POST', '/payments', { id, executeOn, reportIds, byHand: [] })
    await alan.must('GET', `/payments/${id}/file`)
    return id
  }
  const plain = (merchant: string, amount: number) => spend(olga, { merchant, amount })
  const inHome = { city: home.city, cityId: home.cityId }

  // One that was paid: above the limits of a night and of a table, and with a hotel that could not be checked.
  const [, reduced] = rates
  const lunch = await spend(olga, {
    ...{ merchant: 'Café du Port', amount: 14_650, projectId, attendees: ['Paul Client'], note: 'With a client' },
    ...{ meal: 'lunch', people: 2 },
    ...(rates[0] !== undefined && {
      lines: [
        { vatRate: rates[0], gross: 13_450 },
        { vatRate: reduced, gross: 1_200 },
      ],
    }),
  })
  const city = sure({ name: home.city, id: home.cityId })
  // 600.00 for two nights: 300.00 each, where the team may spend 240.00.
  const hotel = await spend(
    olga,
    { kind: 'hotel', merchant: 'Hotel Terminus', amount: 60_000, ...inHome, nights: 2 },
    { file: pdf([{ width: 120, height: 160 }]), facts: { city, nights: sure(2) } },
  )
  const noNights = await spend(
    olga,
    { kind: 'hotel', merchant: 'Hotel Bristol', amount: 18_900, ...inHome },
    { facts: { city, nights: sure(1) } },
  )
  const abroad = []
  for (const purchase of place.abroad) abroad.push(await spend(olga, purchase as Spent))
  const paid = await send('Above the limits', lunch, hotel, noNights, ...abroad, await drive(place.trip, 'Lyon'))
  await olga.must('POST', `/reports/${paid}/comments`, { body: 'The train was full.', expenseId: hotel.id })
  await approve(paid)
  if (rates.length > 0) {
    // Accounting corrects a VAT: 20 less on the first line.
    const { expenses: waiting } = await alan.must('GET', '/review')
    const row = waiting.find((each: Body) => each.id === lunch.id)
    await alan.must('PATCH', `/review/expenses/${lunch.id}`, {
      version: row.version,
      lines: row.lines.map(({ vatRate, gross, vat }: Body, index: number) => ({
        ...{ vatRate, gross, vat: index === 0 ? vat - 20 : vat },
      })),
    })
  }
  await review(paid)
  const firstExport = await inExport(paid)
  await alan.must('GET', `/exports/${firstExport}/file?format=${isFrench ? 'fec&closingDate=2026-12-31' : 'csv'}`)
  await alan.must('POST', `/payments/${await pay(paid)}/reimbursed`)

  if (isLong) {
    const taken = await send('Taken back', await plain('Kiosk', 2_000))
    await approve(taken)
    await review(taken)
    await alan.must('POST', `/review/${taken}/reverse`, { id: randomUUID(), reason: 'Paid twice' })
  }
  const prepared = [await send('Prepared', await plain('Bistro', 5_500), await drive(place.trip, 'Basel'))]
  if (isLenaPaid) prepared.push(await sendAs(lena, 'Of Lena', await spend(lena, { merchant: 'Deli', amount: 2_500 })))
  for (const id of prepared) {
    await approve(id)
    await review(id)
  }
  await inExport(...prepared)
  if (isLong) {
    const cancelled = await pay(...prepared)
    await alan.must('POST', `/payments/${cancelled}/cancel`, { notSent: true, reason: 'The wrong day' })
  }
  await pay(...prepared)
  const exported = await send('Exported', await plain('Buffet', 3_300))
  await approve(exported)
  await review(exported)
  await inExport(exported)

  // One that was approved: each meal is within its limit, and the day is above. So is the month of the phone.
  const ofDay = (meal: string, amount: number) =>
    spend(olga, { merchant: `The ${meal}`, amount, meal, people: 1, spentOn: '2026-12-12' })
  const phone = (merchant: string) => spend(olga, { kind: 'software', merchant, amount: 3_000 })
  const day = [await ofDay('breakfast', 1_900), await ofDay('lunch', 2_900), await ofDay('dinner', 4_300)]
  const taxi = await spend(olga, { kind: 'taxi', merchant: 'City Cab', amount: 5_500 })
  const approved = await send('Approved', ...day, taxi, await phone('Mobile One'), await phone('Mobile Two'))
  await approve(approved)
  const reviewed = await send('Reviewed', await plain('Trattoria', 7_100))
  await approve(reviewed)
  await review(reviewed)

  // One that waits for its approval: a flight that was booked ten days before it left, where 30 are asked for.
  const flight = await spend(olga, {
    ...{ kind: 'train', merchant: 'Airline', amount: 120_000, travelsBy: 'flight' },
    ...{ fromCity: home.city, fromCityId: home.cityId, toCity: far.city, toCityId: far.cityId },
    ...{ bookedOn: '2026-12-10', departsOn: '2026-12-20' },
  })
  const inTown = await spend(olga, { kind: 'hotel', merchant: 'Inn', amount: 15_500, city: TOWN, nights: 1 })
  await send('Submitted', flight, inTown)
  const back = await send('Sent back', await plain('Imbiss', 1_150))
  const reason = { version: await versionOf(marc, back), reason: 'Who was there?' }
  await marc.must('POST', `/approvals/${back}/ask-correction`, reason)

  // What its owner still has: a draft, which is above a limit, and a taxi that no report can hold.
  const pension = { kind: 'hotel', merchant: 'Pension', amount: 30_000, ...inHome, nights: 1 }
  const inDraft = [await plain('Confiserie', 1_081), await spend(olga, pension)]
  await olga.must('POST', '/reports', { id: randomUUID(), title: 'Draft', expenseIds: inDraft.map(({ id }) => id) })
  await spend(olga, { kind: 'taxi', merchant: 'Night Cab', amount: 7_200 })
  await plain('Loose', 2_162)
  await drive(place.trip, 'Home')

  // Somebody who has left, with something that was never sent.
  const nora = await join('Nora', ['employee'])
  await spend(nora, { merchant: 'Nowhere', amount: 900 })
  const { members } = await ada.must('GET', '/members')
  await ada.must('DELETE', `/members/${members.find((each: Body) => each.userId === nora.id).id}`)
  return { companyId, people }
}

const FIRST = '2026-01-01'

/** A purchase: a meal at home on the usual day, unless said. */
type Spent = { merchant: string; amount: number; kind?: string; [field: string]: unknown }

const sure = <T>(value: T) => ({ value, certain: true })

/** The tax at this rate, in hundredths of a percent, that is in an amount. */
const taxIn = (amount: number, rate: number) => Math.round((amount * rate) / (10_000 + rate))
