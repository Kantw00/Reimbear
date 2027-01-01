import type { Browser } from '@playwright/test'
import pg from 'pg'
import { sharedEnvironment } from './environment.ts'
import { openFromMenu, reach } from './pages.ts'
import { answerOf, foundCompany, join, newId, PASSWORD, type Person } from './people.ts'
import { daysAgo, YEN_PER_EURO } from './receipts.ts'
import { photoOf, type ShownReceiptName } from './shown-receipts.ts'
import { expect } from './test.ts'

// An invented company in Hamburg with some life in it, for the pictures of the documentation.

export type Studio = { clara: Person; jonas: Person; nadia: Person; mara: Person; tomas: Person; priya: Person }

type Category = { id: string; name: string }

const MANAGER = 'Jonas Brandt'
/** What a euro is worth in the pictures: near the truth, and round. */
const RATES = { DKK: '7.46', CHF: '0.93', JPY: YEN_PER_EURO }
const HOTEL_LIMIT = 150_00

/** The accounts of the categories, as an accountant could name them. */
const ACCOUNTS: Record<string, readonly [number: string, name: string]> = {
  Meals: ['4664', 'Travel: meals'],
  Hotel: ['4666', 'Travel: hotels'],
  'Office supplies': ['4930', 'Office supplies'],
  'Software and phone': ['4964', 'Software'],
  Training: ['4945', 'Training'],
}
const TRANSPORT = ['4663', 'Travel: transport'] as const
const ADDRESS = { street: 'Lindenstieg', buildingNumber: '20', postCode: '20095', town: 'Hamburg', country: 'DE' }

/** Sends a request that has to succeed, and that answers nothing worth reading. */
async function done(person: Person, method: string, path: string, body?: object): Promise<void> {
  const answer = await person.ask(method, path, body)
  if (!answer.ok()) throw new Error(`${method} ${path} answered ${answer.status()}: ${await answer.text()}`)
}

/** Makes the company with its people, its accounts and its rules. Everybody has the first page open. */
export async function foundStudio(browser: Browser): Promise<Studio> {
  await storeRates()
  const at = (name: string) => `${name}@nordfeld.example`
  const clara = await foundCompany(browser, {
    ...{ company: 'Nordfeld Studio', country: 'DE' },
    ...{ name: 'Clara Winter', email: at('clara') },
  })
  const employ = (name: string, email: string, role?: 'manager' | 'accountant') =>
    join(browser, clara, { name, email: at(email), roles: role ? ['employee', role] : ['employee'] })
  const jonas = await employ(MANAGER, 'jonas', 'manager')
  const nadia = await employ('Nadia Roth', 'nadia', 'accountant')
  const mara = await employ('Mara Lindqvist', 'mara')
  const tomas = await employ('Tomás Vidal', 'tomas')
  const priya = await employ('Priya Menon', 'priya')

  const { people } = await answerOf<{ people: { userId: string; name: string }[] }>(clara.ask('GET', '/api/people'))
  const managerId = people.find(({ name }) => name === MANAGER)?.userId
  for (const { userId } of people) {
    if (userId !== managerId) await done(clara, 'PATCH', `/api/people/${userId}`, { managerId })
  }
  await done(clara, 'PUT', '/api/reading/key', { key: 'sk-ant-the-key-of-the-browser-tests' })
  await setUpAccounts(clara, nadia)
  await setUpPayments(clara, nadia, mara)
  for (const { page } of [jonas, nadia, mara, tomas, priya]) await page.goto('/')
  return { clara, jonas, nadia, mara, tomas, priya }
}

/** Stores rates for every day that a receipt can have. The product fetches none in the tests. */
async function storeRates(): Promise<void> {
  const database = new pg.Client({ connectionString: sharedEnvironment().installations.expenses.superuserUrl })
  await database.connect()
  try {
    for (const [currency, perEuro] of Object.entries(RATES)) {
      for (let days = 0; days <= 30; days++) {
        await database.query(
          `insert into ref.exchange_rate (source, day, currency, per_euro) values ('ecb', $1, $2, $3)
             on conflict do nothing`,
          [daysAgo(days), currency, perEuro],
        )
      }
    }
  } finally {
    await database.end()
  }
}

async function setUpAccounts(administrator: Person, accountant: Person): Promise<void> {
  const { categories } = await answerOf<{ categories: Category[] }>(accountant.ask('GET', '/api/categories'))
  for (const { id, name } of categories) {
    const [account, accountName] = ACCOUNTS[name] ?? TRANSPORT
    const vat = { vatAccount: '1570', vatAccountName: 'Input VAT' }
    await done(accountant, 'PATCH', `/api/categories/${id}`, { account, accountName, ...vat })
  }
  const employees = { employeesAccount: '1740', employeesAccountName: 'Owed to employees' }
  await done(accountant, 'PATCH', '/api/accounting-settings', { ...employees, journal: 'EXP', journalName: 'Expenses' })
  const categoryId = categories.find(({ name }) => name === 'Hotel')?.id
  const limit = { id: newId(), kind: 'limit', level: 'warn', categoryId, amount: HOTEL_LIMIT }
  await done(administrator, 'POST', '/api/rules', limit)
}

/** What a night may cost, in euros. The numbers of the cities are those of GeoNames. */
const NIGHTS = [
  { country: 'FR', city: 'Paris', cityId: 2_988_507, amount: 170_00 },
  { country: 'GB', city: 'London', cityId: 2_643_743, amount: 210_00 },
  { country: 'PT', city: 'Lisbon', cityId: 2_267_057, amount: 120_00 },
  { country: 'JP', city: 'Tokyo', cityId: 1_850_147, amount: 180_00 },
  { country: 'CH', city: 'Zurich', cityId: 2_657_896, amount: 200_00 },
  { country: null, city: null, cityId: null, amount: 110_00 },
]

/** Writes the expense policy of the company. What a night may cost takes the place of the one limit for hotels. */
export async function writePolicy(administrator: Person): Promise<void> {
  const { version, rules } = await answerOf<{ version: number; rules: object }>(administrator.ask('GET', '/api/policy'))
  const everywhere = { country: null, breakfast: 10_00, lunch: 20_00, dinner: 30_00, day: 60_00 }
  const japan = { country: 'JP', breakfast: 15_00, lunch: 25_00, dinner: 35_00, day: 75_00 }
  await done(administrator, 'PUT', '/api/policy', {
    ...{ version, ...rules, limits: [] },
    ...{ meals: { level: 'warn', amounts: [everywhere, japan] }, hotels: { level: 'warn' } },
    shortFlight: { level: 'inform', days: 7, travelClass: 'economy' },
    longFlight: { level: 'inform', days: 30, travelClass: 'premium-economy' },
    train: { level: 'inform', travelClass: 'second' },
    city: { country: 'DE', city: 'Hamburg', cityId: 2_911_298 },
  })
  await done(administrator, 'PUT', '/api/policy/places', { mode: 'add', places: NIGHTS })
}

/** Enters the account of the company and that of an employee. Somebody else confirms each. */
async function setUpPayments(administrator: Person, accountant: Person, employee: Person): Promise<void> {
  const enter = (person: Person, path: string, name: string, iban: string) =>
    done(person, 'PUT', path, { iban, name, address: ADDRESS, password: PASSWORD })
  const confirm = async (person: Person) => {
    const { accounts } = await answerOf<{ accounts: { id: string }[] }>(person.ask('GET', '/api/bank-accounts/pending'))
    for (const { id } of accounts)
      await done(person, 'POST', `/api/bank-accounts/${id}/confirm`, { password: PASSWORD })
  }
  await enter(accountant, '/api/company-account', 'Nordfeld Studio', 'DE02120300000000202051')
  await confirm(administrator)
  await enter(employee, '/api/bank-account', employee.name, 'DE02500105170137075030')
  await confirm(accountant)
}

/** Starts an expense from the photo of a receipt, and waits until it is read. */
export async function photograph(browser: Browser, { page }: Person, receipt: ShownReceiptName): Promise<void> {
  await openFromMenu(page, 'New expense')
  await expect(page.getByRole('button', { name: 'Choose a file' })).toBeVisible()
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles(await photoOf(browser, receipt))
  await expect(page.getByText('The receipt is read and the fields are filled in.')).toBeVisible({ timeout: 30_000 })
}

/** Sends the expense on screen on its own. */
export async function send({ page }: Person): Promise<void> {
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Expense sent' })).toBeVisible()
}

/** Lets the addresses of trips be found and their distances measured. */
export const measureTrips = (administrator: Person): Promise<void> =>
  done(administrator, 'PUT', '/api/maps/key', { key: 'a-key-made-up-for-the-browser-tests' })

/** Gives somebody a car, and answers its id. */
export async function giveCar(person: Person, day: string): Promise<string> {
  const { options } = await answerOf<{ options: { id: string | null; vehicle: string }[] }>(
    person.ask('GET', `/api/mileage/options?day=${day}`),
  )
  const optionId = options.find(({ vehicle }) => vehicle === 'car')?.id
  const id = newId()
  await done(person, 'POST', '/api/vehicles', {
    ...{ id, kind: 'car', name: 'Blue estate car', registration: 'HH-RB 214' },
    ...(optionId && { optionId }),
  })
  return id
}

/** Sends a trip by car, there and back. */
export async function drive(
  person: Person,
  trip: { from: string; to: string; km: number; day: string },
): Promise<void> {
  const { categories } = await answerOf<{ categories: Category[] }>(person.ask('GET', '/api/categories'))
  const categoryId = categories.find(({ name }) => name === 'Mileage')?.id
  const vehicleId = await giveCar(person, trip.day)
  const { id, version } = await answerOf<{ id: string; version: number }>(
    person.ask('POST', '/api/mileage', {
      ...{ id: newId(), vehicleId, categoryId, spentOn: trip.day, roundTrip: true },
      ...{ from: trip.from, to: trip.to, metres: trip.km * 1000 },
    }),
  )
  const { results } = await answerOf<{ results: { code: string | null }[] }>(
    person.ask('POST', '/api/expenses/submit', { expenses: [{ id, version }], explanations: [] }),
  )
  if (results.some(({ code }) => code !== null)) throw new Error(`The trip is not sent: ${JSON.stringify(results)}`)
}

/** Approves everything that waits. */
export async function approveAll(manager: Person): Promise<void> {
  const { reports } = await answerOf<{ reports: { id: string; version: number }[] }>(
    manager.ask('GET', '/api/approvals'),
  )
  for (const { id, version } of reports) await done(manager, 'POST', `/api/approvals/${id}/approve`, { version })
}

/** Sends back the only expense that waits. */
export async function sendBack(manager: Person, reason: string): Promise<void> {
  const { reports } = await answerOf<{ reports: { id: string; version: number }[] }>(
    manager.ask('GET', '/api/approvals'),
  )
  const [report] = reports
  if (!report || reports.length > 1) throw new Error(`${reports.length} expenses wait, and not one`)
  await done(manager, 'POST', `/api/approvals/${report.id}/ask-correction`, { version: report.version, reason })
}

/** Reviews and exports all that is approved, and pays the first of it back. */
export async function closeTheBooks(accountant: Person): Promise<void> {
  const { page } = accountant
  await page.goto('/review')
  await page.getByLabel('Select all').check()
  await page.getByRole('button', { name: 'Mark as reviewed' }).click()
  await expect(page.getByRole('heading', { name: 'Everything is reviewed' })).toBeVisible()

  const { months } = await answerOf<{ months: { reports: { id: string }[] }[] }>(
    accountant.ask('GET', '/api/exports/ready'),
  )
  const reportIds = months.flatMap(({ reports }) => reports.map(({ id }) => id))
  await done(accountant, 'POST', '/api/exports', { id: newId(), reportIds })
  const id = newId()
  const payment = { id, executeOn: daysAgo(0), reportIds: reportIds.slice(0, 1), byHand: [] }
  await done(accountant, 'POST', '/api/payments', payment)
  await done(accountant, 'GET', `/api/payments/${id}/file`)
  await done(accountant, 'POST', `/api/payments/${id}/reimbursed`)
}

/** Sends a report of two expenses that are not sent, with a reason for the one above its limit. */
export async function sendReport(
  { page }: Person,
  title: string,
  { expenses, aboveLimit, reason }: { expenses: readonly string[]; aboveLimit: string; reason: string },
): Promise<void> {
  await openFromMenu(page, 'My expenses')
  for (const name of expenses) await page.getByLabel(`Select ${name}`).check()
  await page.getByRole('button', { name: 'Put in a report' }).click()
  const creation = page.getByRole('dialog')
  await creation.getByLabel('Name of the new report').fill(title)
  await creation.getByRole('button', { name: 'Create report' }).click()
  await page.getByRole('link', { name: title, exact: true }).click()
  await reach(page, title)
  await page.getByRole('button', { name: 'Send report' }).click()
  const question = page.getByRole('dialog', { name: 'Explain before you send' })
  await question.getByLabel(`${aboveLimit}: Above the limit`).fill(reason)
  await question.getByRole('button', { name: 'Send report' }).click()
  await expect(page.getByText(`Sent to ${MANAGER}.`)).toBeVisible()
}
