import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { AnyCountry, DistanceUnit, Role, TaxMode, TimeZone } from '@reimbear/core'
import type { NationalAccount } from '@reimbear/payments'
import type { LightMyRequestResponse } from 'fastify'
import { onTestFinished } from 'vitest'
import { base32Decode, hotp } from '../../src/auth/totp.ts'
import { createDb } from '../../src/db/client.ts'
import type { EmailTemplate, Locale } from '../../src/jobs/email.ts'
import { renderEmail } from '../../src/jobs/render.ts'
import { ratesFetcher } from '../../src/rates/fetch.ts'
import { valid } from '../valid-env.ts'
import { queuedEmails } from './identity.ts'
import { createTestDatabase } from './postgres.ts'
import { photo } from './receipts.ts'
import { startTestServer } from './server.ts'

// A company from its setup to "paid", on an installation of its own. Everything is done by requests, as the web app
// makes them, and nothing is written into the database behind the product.

export const PASSWORD = 'a long password for the journeys'
const MONTHLY_RATES = new URL('../fixtures/inforeuro/2026-12-all.json', import.meta.url)
const ADDRESS = { street: 'Main Street', buildingNumber: '12', postCode: '10001', town: 'Hometown' }

export type Place = {
  country: AnyCountry
  currency: string
  timeZone: TimeZone
  locale: Locale
  distanceUnit?: DistanceUnit
  taxMode?: TaxMode
}

type Body = ReturnType<typeof JSON.parse>
type Answer = { status: number; body: Body }

/** The day that it is in a zone, moved by some days. */
export const dayIn = (timeZone: string, days = 0): string => {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date())
  return new Date(Date.parse(`${today}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
}

/** An email as it is read, without the characters that only keep a name from becoming a link or a line from breaking. */
const readable = (text: string) => text.replaceAll('\u2060', '').replaceAll(/[\u00a0\u202f]/g, ' ')

/** An installation of its own, which goes when the test ends. Whoever has an account there can add a company. */
async function install() {
  const database = await createTestDatabase()
  const superDb = createDb(database.superuserUrl)
  const server = await startTestServer(database, { env: { SIGNUPS: 'open' } })
  onTestFinished(async () => {
    await server.stop()
    await superDb.$client.end()
    await database.drop()
  })
  return { superDb, server }
}

/** What a second company needs of the first one. */
type Beside = Awaited<ReturnType<typeof install>> & { ada: { id: string; cookie: () => string | undefined } }

let clients = 0

/**
 * Sets up Reimbear for a company. Ada administers it, Olga has expenses, Marc approves them and Alan does the accounts.
 * With `beside`, the company is a second one in the installation of the first. It has the same Ada and other people.
 */
export async function journeyIn(place: Place, beside?: Beside) {
  const { superDb, server } = beside ?? (await install())
  let companyId: string | undefined
  /** Somebody at a browser of their own, whose cookies it keeps. */
  function visitor(email: string, cookie?: string) {
    const ask = async (method: string, url: string, body?: unknown, headers?: Record<string, string>) => {
      clients += 1
      // Each request comes from another address, so that the limits of the routes stay out of the way.
      const ip = `10.7.${clients >> 8}.${clients & 255}`
      const answer = await server.call(method, `/api${url}`, { cookie, company: companyId, body, ip, headers })
      const [set] = answer.cookies
      if (set) cookie = `${set.name}=${set.value}`
      return answer
    }
    const send = async (method: string, url: string, body?: unknown): Promise<Answer> => {
      const answer = await ask(method, url, body)
      return { status: answer.statusCode, body: answer.body === '' ? null : answer.json() }
    }
    /** The answer to a request that has to be taken. */
    const must = async (method: string, url: string, body?: unknown): Promise<Body> => {
      const answer = await send(method, url, body)
      if (answer.status >= 300) throw new Error(`Refused: ${method} ${url} ${JSON.stringify(answer)}`)
      return answer.body
    }
    const file = async (url: string): Promise<LightMyRequestResponse> => {
      const answer = await ask('GET', url)
      if (answer.statusCode !== 200) throw new Error(`No file: ${url} ${answer.statusCode} ${answer.body}`)
      return answer
    }
    return { email, id: '', cookie: () => cookie, ask, send, must, file }
  }
  type Person = ReturnType<typeof visitor>

  async function enrol(person: Person): Promise<void> {
    const { secret } = await person.must('POST', '/second-factor/setup')
    const code = hotp(base32Decode(secret), Math.floor(Date.now() / 30_000))
    await person.must('POST', '/second-factor/confirm', { code })
    person.id = (await person.must('GET', '/session')).user.id
  }

  const { locale, ...kept } = place
  const ada = visitor('ada@acme.test', beside?.ada.cookie())
  async function found(): Promise<string> {
    if (beside) {
      ada.id = beside.ada.id
      return (await ada.must('POST', '/companies', { name: `Acme ${place.country}`, locale, ...kept })).id
    }
    const admin = { name: 'Ada', email: ada.email, password: PASSWORD, locale }
    return (
      await ada.must('POST', '/setup', {
        ...{ token: valid.SETUP_TOKEN, companyName: 'Acme', ...kept, ...admin },
      })
    ).companyId
  }
  const company = await found()
  companyId = company
  if (!beside) await enrol(ada)

  async function join(name: string, roles: Role[]): Promise<Person> {
    const person = visitor(`${name.toLowerCase()}@${beside ? place.country.toLowerCase() : 'acme'}.test`)
    await ada.must('POST', '/invitations', { email: person.email, roles })
    const invitation = (await queuedEmails(superDb, 'invitation')).find(({ to }) => to === person.email)
    const link = new URLSearchParams(new URL(invitation?.data.link ?? '').hash.slice(1))
    const account = { email: person.email, name, password: PASSWORD, locale }
    await person.must('POST', '/invitations/accept', { companyId, token: link.get('token'), ...account })
    await enrol(person)
    return person
  }
  const olga = await join('Olga', ['employee'])
  const marc = await join('Marc', ['manager'])
  const alan = await join('Alan', ['accountant'])
  await ada.must('PATCH', `/people/${olga.id}`, { managerId: marc.id })

  /** The rates of the European Commission arrive for this month: those of December 2026. The other source is down. */
  async function publishMonth(): Promise<void> {
    const text = await readFile(MONTHLY_RATES, 'utf8')
    const pass = ratesFetcher(server.deps.db, async (url) => {
      if (url.startsWith('https://ec.europa.eu/budg/inforeuro/')) return { status: 200, text }
      throw new Error('The source is down')
    })
    // It stores what it has, and then says what failed.
    await pass().catch(() => {})
  }

  const today = () => dayIn(place.timeZone)
  const categoryOf = async (kind: string | null): Promise<{ id: string; name: string }> =>
    (await olga.must('GET', '/categories')).categories.find((one: { kind: string | null }) => one.kind === kind)

  /** Writes down a purchase of Olga with a photo of its receipt: today, at home and as a meal, unless said. */
  async function spend(input: { merchant: string; amount: number; kind?: string; [field: string]: unknown }) {
    const { kind = 'meal', ...fields } = input
    const receiptId = randomUUID()
    const headers = { 'content-type': 'application/octet-stream' }
    const query = new URLSearchParams({ id: receiptId, name: 'receipt.jpg' })
    const taken = await olga.ask('POST', `/receipts?${query}`, await photo(), headers)
    if (taken.statusCode !== 201) throw new Error(`The receipt was refused: ${taken.body}`)
    const id = randomUUID()
    await olga.must('POST', '/expenses', {
      ...{ id, receiptId, categoryId: (await categoryOf(kind)).id, spentOn: today() },
      ...{ country: place.country, currency: place.currency, ...fields },
    })
    return olga.must('GET', `/expenses/${id}`)
  }

  /** Writes down a trip of Olga, with a car of hers. */
  async function drive(input: { from: string; to: string } & ({ metres: number } | { hundredthsOfMile: number })) {
    const { vehicles } = await olga.must('GET', '/vehicles')
    const vehicleId: string = vehicles[0]?.id ?? randomUUID()
    if (vehicles.length === 0) {
      await olga.must('POST', '/vehicles', { id: vehicleId, kind: 'car', name: 'My car', registration: 'ABC 123' })
    }
    const { categories } = await olga.must('GET', '/categories')
    // The first without a kind is that of trips.
    const categoryId = categories.find((one: { kind: string | null }) => one.kind === null).id
    return olga.must('POST', '/mileage', { id: randomUUID(), vehicleId, categoryId, spentOn: today(), ...input })
  }

  const versionOf = async (person: Person, id: string) => ({
    version: (await person.must('GET', `/reports/${id}`)).version,
  })

  /** Olga puts these in a report and sends it, and Marc approves it. Gives its id. */
  async function approved(...expenses: { id: string }[]): Promise<string> {
    const id = randomUUID()
    await olga.must('POST', '/reports', { id, title: 'Visit', expenseIds: expenses.map((one) => one.id) })
    await olga.must('POST', `/reports/${id}/submit`, { ...(await versionOf(olga, id)), explanations: [] })
    await marc.must('POST', `/approvals/${id}/approve`, await versionOf(marc, id))
    return id
  }

  /** Alan gives every category an account and says where what is owed to the staff stands. */
  async function setUpBooks(): Promise<void> {
    const { categories } = await alan.must('GET', '/categories')
    for (const { id, kind } of categories) {
      const isTrip = kind === null
      const account = isTrip ? { account: '6200', accountName: 'Travel' } : { account: '6000', accountName: 'Meals' }
      await alan.must('PATCH', `/categories/${id}`, account)
    }
    const books = { employeesAccount: '2000', employeesAccountName: 'Staff', journal: 'EXP', journalName: 'Expenses' }
    await alan.must('PATCH', '/accounting-settings', books)
  }

  /** What Alan sees of a report that waits for him or that he has reviewed. */
  const inReview = async (id: string, state = 'approved'): Promise<Body[]> =>
    (await alan.must('GET', `/review?state=${state}`)).expenses.filter((one: Body) => one.report.id === id)

  async function reviewed(id: string): Promise<void> {
    const body = { reports: [{ id, ...(await versionOf(alan, id)) }] }
    const { results } = await alan.must('POST', '/review/complete', body)
    if (results[0].code !== null) throw new Error(`The review was refused: ${JSON.stringify(results)}`)
  }

  /** The lines of the file for the accounting software: account, rate, debit, credit and currency. */
  async function exported(...reportIds: string[]): Promise<string[][]> {
    const id = randomUUID()
    await alan.must('POST', '/exports', { id, reportIds })
    return cellsOf((await alan.file(`/exports/${id}/file?format=csv`)).body, [
      'Account',
      'VAT rate',
      'Debit',
      'Credit',
      'Currency',
    ])
  }

  const entry = (name: string, account: { iban: string } | { national: NationalAccount }) => ({
    ...{ ...account, name, address: { ...ADDRESS, country: place.country }, password: PASSWORD },
  })
  /** Olga enters the account that she is paid to, and Alan confirms it. */
  async function payOlgaTo(account: { iban: string } | { national: NationalAccount }): Promise<void> {
    const { pending } = await olga.must('PUT', '/bank-account', entry('Olga Nowak', account))
    await alan.must('POST', `/bank-accounts/${pending.id}/confirm`, { password: PASSWORD })
  }
  /** Alan enters the account of the company, and Ada confirms it. */
  async function payFrom(account: { iban: string } | { national: NationalAccount }): Promise<void> {
    const { pending } = await alan.must('PUT', '/company-account', entry('Acme', account))
    await ada.must('POST', `/bank-accounts/${pending.id}/confirm`, { password: PASSWORD })
  }

  /** Alan prepares the payment of exported reports, and closes it once the money has left. Gives what he had to go by. */
  async function paid(reportIds: string[], { byHand = [] }: { byHand?: string[] } = {}) {
    const id = randomUUID()
    const executeOn = dayIn(place.timeZone, 1)
    await alan.must('POST', '/payments', { id, executeOn, reportIds, byHand })
    const { batches } = await alan.must('GET', '/payments')
    const batch = batches.find((one: { id: string }) => one.id === id)
    const list = batch.hasFile ? await alan.file(`/payments/${id}/file`) : null
    await alan.must('POST', `/payments/${id}/reimbursed`)
    return { batch, list }
  }

  const stateOf = async (id: string): Promise<string> => (await olga.must('GET', `/reports/${id}`)).state

  /** The last email of a kind to somebody, as they read it. */
  async function emailTo(person: Person, template: EmailTemplate): Promise<string> {
    const message = (await queuedEmails(superDb, template)).findLast(({ to }) => to === person.email)
    if (!message) throw new Error(`No email ${template} for ${person.email}`)
    const { subject, text } = renderEmail(message)
    return readable(`${subject}\n${text}`)
  }

  return {
    ...{
      superDb,
      server,
      companyId: company,
      ada,
      olga,
      marc,
      alan,
      today,
      categoryOf,
      spend,
      drive,
      approved,
      setUpBooks,
      inReview,
    },
    ...{ versionOf, reviewed, exported, publishMonth, payOlgaTo, payFrom, paid, stateOf, emailTo },
  }
}

/** These columns of a CSV file with a header, in this order. No cell of the tests holds a separator. */
export function cellsOf(file: string, names: readonly string[]): string[][] {
  const [header = '', ...rows] = file
    .replace(/^\ufeff/, '')
    .trimEnd()
    .split('\r\n')
  const unquoted = (cell: string) => cell.replace(/^"(.*)"$/, '$1')
  const separator = header.includes(';') ? ';' : ','
  const columns = header.split(separator).map(unquoted)
  const places = names.map((name) => {
    const place = columns.indexOf(name)
    if (place < 0) throw new Error(`The file has no column ${name}: ${header}`)
    return place
  })
  return rows.map((row) => {
    const cells = row.split(separator).map(unquoted)
    return places.map((place) => cells[place] ?? '')
  })
}

export type Journey = Awaited<ReturnType<typeof journeyIn>>
