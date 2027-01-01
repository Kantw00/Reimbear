import type { Browser, Locator, Page, Response } from '@playwright/test'
import { EXPENSE_PATHS } from '../apps/web/src/app/expense-paths.ts'
import type { Role } from '../packages/core/src/index.ts'
import { deviations, EURO } from '../packages/payments/test/structure.ts'
import { readXml, texts } from '../packages/payments/test/xml.ts'
import { fillCompany, timeOf } from './support/crowd.ts'
import * as steps from './support/expenses.ts'
import { PLACES } from './support/maps.ts'
import { addressOf, LEFT_OUT, makeTheRest, objectsOf, REQUESTS, requestsOfApi } from './support/other-company.ts'
import {
  checkedPaths,
  checkPage,
  confirmed,
  emailFor,
  emailsFor,
  fillInSignIn,
  openFromMenu,
  reach,
  settle,
  sidewaysOverflow,
} from './support/pages.ts'
import { answerOf, foundAnother, foundCompany, join, newId, type Person } from './support/people.ts'
import { pictureOf, SPENT_ON } from './support/receipts.ts'
import { expect, test } from './support/test.ts'
import { isFor, leadsSomewhere, linksOf, MENU, walkMenu } from './support/walk.ts'

/** Everybody, with the roles that decide what they see. */
const everybody = (): [Person, Role[]][] => [
  [eve, ['admin']],
  [max, ['employee', 'manager']],
  [ana, ['employee', 'accountant']],
  [emma, ['employee']],
]

const CLOSED = 'Your roles do not allow this. Ask an administrator of your company.'

/** What the frame around each page asks for by itself: who is there, in which company, and how much waits for them. */
const ASKED_BY_THE_FRAME = [
  ...['/api/setup', '/api/session', '/api/companies', '/api/companies/current', '/api/look'],
  ...['/api/notices', '/api/approvals', '/api/review'],
]

// Each test goes on with the company that the first one makes.
test.describe.configure({ mode: 'serial' })

let eve: Person
let max: Person
let ana: Person
let emma: Person
/** Another company, which Emma has besides. */
let abeille: string
/** A company of Eve that keeps its accounts in euros. A person founds five companies a day at most, so tests share it. */
let inEuros: string

test('an administrator prepares the company', async ({ browser }) => {
  eve = await foundCompany(browser, { company: 'Boréal', country: 'FR', name: 'Eve Admin', email: 'eve@boreal.test' })
  max = await join(browser, eve, { name: 'Max Manager', email: 'max@boreal.test', roles: ['employee', 'manager'] })
  ana = await join(browser, eve, { name: 'Ana Books', email: 'ana@boreal.test', roles: ['employee', 'accountant'] })
  emma = await join(browser, eve, { name: 'Emma Traveller', email: 'emma@boreal.test', roles: ['employee'] })

  await eve.page.goto('/')
  await steps.addReadingKey(eve)
  await steps.limitCategory(eve, 'Hotel', '100')
  await steps.chooseManager(eve, 'Max Manager', ['Emma Traveller', 'Ana Books', 'Eve Admin'])
})

const COMPANY_IBAN = 'FR14 2004 1010 0505 0001 3M02 606'
const FIRST_IBAN = 'FR76 3000 6000 0112 3456 7890 189'
const SECOND_IBAN = 'FR76 3000 4000 0312 3456 7890 143'

test('an accountant prepares the accounts, and an administrator confirms the one of the company', async () => {
  await ana.page.goto('/')
  await steps.setUpAccounting(ana, [
    { category: 'Meals', number: '6257', name: 'Réceptions' },
    { category: 'Hotel', number: '6251', name: 'Voyages et déplacements' },
    { category: 'Taxi and public transport', number: '6251', name: 'Voyages et déplacements' },
    { category: 'Mileage', number: '6251', name: 'Voyages et déplacements' },
  ])
  await steps.enterCompanyAccount(ana, COMPANY_IBAN)
  await steps.confirmAsAdministrator(eve, 'Boréal')
})

test('somebody enters the account that they are paid to, and accounting confirms it', async () => {
  await emma.page.goto('/')
  await steps.enterBankAccount(emma, FIRST_IBAN)
  await steps.answerIban(ana, 'Emma Traveller', true)
})

test('somebody sends one expense alone, three in a report, and a trip', async ({ browser }) => {
  const { page } = emma
  // Read without a doubt, and then changed by hand.
  await steps.addReceipt(browser, emma, 'lunch')
  await page.getByLabel('Amount', { exact: true }).fill('46.00')
  await expect(page.getByText('Changed by hand. On the receipt: EUR 44.00')).toBeVisible()
  await checkPage(page, 'New expense')
  await steps.sendAlone(emma, 'Max Manager')

  // Read with a doubt, which waits for an answer.
  await steps.addReceipt(browser, emma, 'taxi')
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeDisabled()
  await page.getByRole('button', { name: 'Confirm the amount' }).click()
  await steps.saveForLater(emma)

  // Not read at all, so typed.
  await steps.addReceipt(browser, emma, 'hotel')
  await page.getByLabel('Merchant', { exact: true }).fill('Hôtel Bellecour')
  await page.getByLabel('Date').fill(SPENT_ON)
  await page.getByLabel('Amount', { exact: true }).fill('132.00')
  await page.getByLabel('Rate 1').selectOption('10%')
  await page.getByLabel('Category').selectOption({ label: 'Hotel' })
  await steps.saveForLater(emma)

  // From a country with another currency, another alphabet and taxes of its own.
  await steps.addReceipt(browser, emma, 'osaka')
  await expect(page.getByRole('status', { name: 'Amount in EUR' })).toHaveText('EUR 30.00')
  await expect(page.getByLabel('Name in Latin letters')).toHaveValue('Takoyaki Dotonbori')
  await steps.saveForLater(emma)
  await checkPage(page, 'My expenses')

  await steps.putInReport(emma, ['Taxi Lumière', 'Hôtel Bellecour', 'Takoyaki Dotonbori'], 'Lyon and Osaka')
  await checkPage(page, 'Lyon and Osaka')
  await page.getByRole('button', { name: 'Send report' }).click()
  const dialog = page.getByRole('dialog', { name: 'Explain before you send' })
  await dialog.getByLabel('Hôtel Bellecour: Above the limit').fill('Everything else was full.')
  await dialog.getByRole('button', { name: 'Send report' }).click()
  await expect(page.getByText('Sent to Max Manager.')).toBeVisible()

  await steps.enterTrip(emma, { from: 'Lyon', to: 'Grenoble', km: '100' })
  // The official scale of France for 5 CV: 0.636 for each of the first 5,000 km.
  await expect(page.getByRole('status', { name: 'Amount' })).toHaveText('EUR 63.60')
  await steps.sendAlone(emma, 'Max Manager')
})

test('a manager sees what was read beside what was typed, asks for a correction, then approves', async () => {
  const { page } = max
  await page.goto('/')
  await steps.openFromQueue(max, 'Café du Port')
  const paid = page.locator('dt:text-is("Amount paid") + dd')
  await expect(paid).toContainText('EUR 46.00')
  await expect(paid).toContainText('Read on the receipt: EUR 44.00')
  await checkPage(page, 'Café du Port')
  await page.getByRole('button', { name: 'Ask for a correction' }).click()
  await page.getByLabel('Message to Emma Traveller').fill('The receipt says 44.00.')
  await page.getByRole('button', { name: 'Send back' }).click()
  // The next one that waits takes its place.
  await reach(page, 'Lyon – Grenoble')

  await emma.page.goto('/')
  const waiting = emma.page.getByRole('region', { name: 'Waiting for you' })
  await expect(waiting).toContainText('The receipt says 44.00.')
  await waiting.getByRole('link', { name: /^Correct/ }).click()
  await emma.page.getByRole('button', { name: 'Correct the expense' }).click()
  await emma.page.getByLabel('Amount', { exact: true }).fill('44.00')
  await steps.sendAlone(emma, 'Max Manager')

  await steps.approveTogether(max, ['Café du Port', 'Lyon – Grenoble'])
  await steps.openFromQueue(max, 'Lyon and Osaka')
  await page.getByRole('button', { name: /^Taxi Lumière/ }).click()
  await expect(page.getByRole('region', { name: 'Taxi Lumière', exact: true })).toContainText('Hard to read')
  await page.getByRole('button', { name: /^Hôtel Bellecour/ }).click()
  const hotel = page.getByRole('region', { name: 'Hôtel Bellecour', exact: true })
  await expect(hotel).toContainText('Everything else was full.')
  await expect(hotel).toContainText('every field was typed by hand')
  await page.getByRole('button', { name: 'Approve report' }).click()
  await expect(page.getByRole('heading', { name: 'Nothing left to approve' })).toBeVisible()
  await checkPage(page, 'Approvals')
})

/** What Emma is owed, in cents: 44.00 for the lunch, 63.60 for the trip and 189.50 for the report. */
const OWED = 297_10

test('accounting corrects a value, reviews and exports, and the files agree with the reports', async () => {
  const { page } = ana
  await page.goto('/review')
  await steps.correctVat(ana, 'Café du Port', '3.80')
  await checkPage(page, 'Review')
  await steps.reviewAll(ana)
  await page.getByRole('link', { name: 'Go to the exports' }).click()
  await checkPage(page, 'Exports')

  await page.getByLabel('Add the receipts, as a ZIP file').uncheck()
  await page.getByLabel('Format').selectOption({ label: 'CSV, with the columns of your settings' })
  const makeExport = page.getByRole('button', { name: 'Export 5 entries' })
  // The habit of France, which the company did not change.
  const csv = await steps.downloaded(page, () => makeExport.click(), 'windows-1252')
  await expect(page.getByText('Export 1 is made')).toBeVisible()
  const entries = steps.rowsOf(csv.text, ';')
  expect(steps.sumOf(entries, 'Debit')).toBe(OWED)
  expect(steps.sumOf(entries, 'Credit')).toBe(OWED)
  // The correction is in the accounts, and what is owed is not less for it.
  const lunch = entries.filter(({ Text }) => Text === 'Café du Port')
  expect(lunch.map((entry) => [entry.Account, entry.Debit, entry.Credit])).toEqual([
    ['6257', '40,20', ''],
    ['44566', '3,80', ''],
    ['421', '', '44,00'],
  ])

  await page.getByRole('button', { name: 'FEC of export 1' }).click()
  const fec = await steps.downloaded(page, () => page.getByRole('button', { name: 'Download the FEC' }).click())
  // The name that the law gives the file: the SIREN, then the last day of the year.
  expect(fec.name).toMatch(/^732829320FEC\d{4}1231\.txt$/)
  const lines = steps.rowsOf(fec.text, '\t')
  expect(Object.keys(lines[0] ?? {})).toHaveLength(18)
  expect(steps.sumOf(lines, 'Debit')).toBe(OWED)
  expect(steps.sumOf(lines, 'Credit')).toBe(OWED)
  const inYen = lines.filter(({ Idevise }) => Idevise !== '')
  expect(inYen.map(({ Idevise, Montantdevise, Credit }) => [Idevise, Montantdevise, Credit])).toEqual([
    ['JPY', '-4830', '30,00'],
  ])
})

test('a new IBAN that is refused stops the payment, until the one before is used again', async () => {
  const { page } = ana
  await steps.enterBankAccount(emma, SECOND_IBAN)
  await openFromMenu(page, 'Payments')
  const toPay = page.getByRole('region', { name: 'To pay' })
  await expect(toPay.getByRole('row', { name: /Emma Traveller/ })).toContainText('To confirm')
  await expect(toPay.getByRole('button', { name: 'Download the bank file' })).toBeDisabled()
  await steps.answerIban(ana, 'Emma Traveller', false)
  await expect(toPay.getByRole('row', { name: /Emma Traveller/ })).toContainText('On hold')
  await expect(toPay.getByRole('button', { name: 'Download the bank file' })).toBeDisabled()
  await checkPage(page, 'Payments')
  await page.getByRole('button', { name: 'Use the account ending in 0189 again' }).click()
  await steps.proveAndPress(page, ana.password, 'Use the account ending in 0189 again')
  await expect(toPay.getByRole('row', { name: /Emma Traveller/ })).toContainText('Ends in 0189')
})

test('the bank file pays what the reports say, and the person is told that they were reimbursed', async () => {
  const { page } = ana
  const file = await steps.downloaded(page, () => page.getByRole('button', { name: 'Download the bank file' }).click())
  const document = readXml(file.text)
  expect(deviations(document, EURO)).toEqual([])
  expect(texts(document, 'CstmrCdtTrfInitn/GrpHdr/CtrlSum')).toEqual(['297.10'])
  expect(texts(document, 'CstmrCdtTrfInitn/PmtInf/CdtTrfTxInf/CdtrAcct/Id/IBAN')).toEqual([
    FIRST_IBAN.replaceAll(' ', ''),
  ])
  await checkPage(page, 'Payments')
  await page.getByRole('button', { name: 'Mark as reimbursed' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('The bank has carried it out').check()
  await dialog.getByRole('button', { name: 'Mark as reimbursed' }).click()
  await expect(page.getByText('Payment 1 is marked as reimbursed. 1 person is told.')).toBeVisible()
  await emailFor(emma.email, /297\.10/)
  await emma.page.goto('/')
  await emma.page.getByRole('link', { name: 'Lyon and Osaka' }).click()
  await expect(emma.page.getByText(/^Reimbursed on /)).toBeVisible()
  await checkPage(emma.page, 'Lyon and Osaka')
})

test('an administrator writes what a hotel may cost, and for whom it is different', async () => {
  const { page } = eve
  await page.goto('/')
  await openFromMenu(page, 'Policy and rules')
  await page.getByRole('button', { name: /^City of the company: / }).click()
  await page.getByRole('combobox', { name: 'City' }).fill('Lyon')
  await page.getByRole('option', { name: /^Lyon/ }).first().click()
  await page.getByRole('button', { name: 'Take this city' }).click()
  // What is typed waits until the hotels are written.
  await steps.writeNights(page)
  await steps.pasteNights(page)
  await steps.tryOfficialNights(eve)
  await page.getByRole('link', { name: 'Policy and rules' }).last().click()
  await expect(page.getByText(/^2 places, everywhere else EUR.120$/)).toBeVisible()
  await expect(page.getByText('1 change is not saved yet.')).toBeVisible()
  await page.getByRole('button', { name: /^A night in a hotel: / }).click()
  await page.getByRole('radio', { name: 'Warns' }).check()
  await page.getByRole('button', { name: 'Write something: In your own words' }).click()
  await page.getByRole('textbox', { name: 'In your own words' }).fill('Ask first.\n\nThen book.')
  await page.getByRole('button', { name: 'Done' }).click()
  await steps.savePolicy(page)
  // The paragraphs of the company stay paragraphs.
  expect(await page.getByText('Then book.').innerText()).toBe('Ask first.\n\nThen book.')
  await page.getByText('History', { exact: true }).click()
  await expect(page.getByText(/^A night, Geneva: EUR.190\. New\.$/)).toBeVisible()
  await checkPage(page, 'Policy and rules')
  await page.getByRole('link', { name: /^Exceptions for a team/ }).click()
  await checkPage(page, 'Exceptions for a team')
})

test('before a trip, somebody reads what it may cost, and when to book', async () => {
  const { version, rules } = await answerOf<{ version: number; rules: object }>(eve.ask('GET', '/api/policy'))
  const meals = { country: null, breakfast: 15_00, lunch: 25_00, dinner: 40_00, day: 75_00 }
  await answerOf(
    eve.ask('PUT', '/api/policy', {
      ...{ version, ...rules },
      ...{ meals: { level: 'warn', amounts: [meals] }, hotels: { level: 'warn' } },
      guests: { level: 'warn', amount: 40_00 },
      shortFlight: { level: 'inform', days: 7, travelClass: 'economy' },
      longFlight: { level: 'inform', days: 30, travelClass: 'economy' },
      city: { country: 'FR', city: 'Lyon', cityId: 2_996_944 },
    }),
  )
  const places = [
    { country: null, city: null, cityId: null, amount: 120_00 },
    { country: 'CH', city: 'Geneva', cityId: 2_660_646, amount: 190_00 },
  ]
  await answerOf(eve.ask('PUT', '/api/policy/places', { mode: 'add', places }))

  const { page } = emma
  await page.goto('/')
  await page.getByRole('link', { name: 'See what a hotel, a flight or a dinner may cost' }).click()
  await checkPage(page, 'Expense policy')
  await page.getByLabel('Where are you going?').fill('Genf')
  await page.getByRole('option', { name: /^Geneva Switzerland/ }).click()
  const slip = page.getByRole('article', { name: 'Your slip for Geneva' })
  await expect(slip).toContainText(/up to EUR.190 a night/)
  await expect(slip).toContainText(/up to EUR.75 a day/)
  await checkPage(page, 'Expense policy')

  const year = new Date().getFullYear() + 1
  await page.getByLabel('Where are you going?').fill('Montréal')
  await page.getByLabel('Where are you going?').press('Enter')
  await page.getByLabel('When do you leave?').fill(`${year}-10-31`)
  await expect(page.getByText(`Book by 1 October ${year}`)).toBeVisible()
  await checkPage(page, 'Expense policy')
})

test('a hotel above the limit is explained, asked about and approved', async () => {
  const hotel = 'Hôtel des Canuts'
  const { page } = emma
  await page.goto('/')
  await openFromMenu(page, 'New expense')
  await page.getByRole('button', { name: 'Enter it without a receipt' }).click()
  await page.getByLabel('Merchant').fill(hotel)
  await page.getByLabel('Date').fill(SPENT_ON)
  await page.getByLabel('Amount', { exact: true }).fill('150')
  await page.getByLabel('Category').selectOption({ label: 'Hotel' })
  await expect(page.getByText('Which city? Then you see the limit.').first()).toBeVisible()
  await page.getByLabel('City').fill('Lione')
  await expect(page.getByRole('option', { name: /^Lyon/ }).first()).toBeVisible()
  await page.getByLabel('City').press('ArrowDown')
  await page.getByLabel('City').press('Enter')
  await expect(page.getByLabel('City')).toHaveValue('Lyon')
  await page.getByLabel('Nights').fill('1')
  // Everywhere but in Geneva a night may cost 120. What the company allows for one expense of the category is 100.
  const slips = page.getByRole('region', { name: 'The limit and this expense' })
  await expect(slips.getByRole('heading', { name: /^EUR.50 above the limit$/ })).toBeVisible()
  await expect(slips.getByRole('heading', { name: /^EUR.30 above the limit$/ })).toBeVisible()
  await expect(page.getByLabel('Why did it cost more?')).toHaveCount(1)
  await checkPage(page, 'New expense')
  await page.getByLabel('The receipt is lost').check()
  await page.getByLabel('What happened?').fill('The printer of the hotel was broken.')
  await steps.sendAlone(emma, 'Max Manager')

  await steps.openFromQueue(max, hotel)
  await expect(max.page.getByText('Emma gave no reason')).toBeVisible()
  await checkPage(max.page, hotel)
  await max.page.getByRole('button', { name: 'Ask Emma why' }).click()
  await expect(max.page.getByLabel('Your question to Emma')).toBeFocused()
  await max.page.getByRole('button', { name: 'Send question' }).click()
  await confirmed(max.page, 'Emma Traveller has your message.')

  await page.goto('/')
  await page.getByRole('link', { name: hotel, exact: true }).click()
  await page.getByRole('button', { name: 'Correct the expense' }).click()
  await expect(page.getByText('Why did this cost more than the limit?')).toBeVisible()
  await page.getByLabel('Why did it cost more?').fill('Trade fair week. The cheaper hotels were full.')
  await steps.sendAlone(emma, 'Max Manager')

  await steps.openFromQueue(max, hotel)
  await expect(max.page.getByRole('figure')).toContainText('“Trade fair week. The cheaper hotels were full.”')
  // Two slips and the receipt that is missing are higher than the window.
  await max.page.getByRole('button', { name: 'Show what was flagged' }).click()
  await max.page.getByRole('button', { name: 'Approve expense' }).click()
  await confirmed(max.page, 'Expense approved')

  await ana.page.goto('/')
  await openFromMenu(ana.page, 'Review')
  await ana.page.getByRole('button', { name: hotel, exact: true }).click()
  const details = ana.page.getByRole('dialog', { name: hotel })
  await expect(details).toContainText(/EUR.30\.00 above the limit \(25%\)\..*for a night in Lyon/)
  await expect(details).toContainText('Trade fair week. The cheaper hotels were full.')
  await ana.page.keyboard.press('Escape')
})

test('a dinner for two is explained when it is sent from the list, and a flight that was booked late is not asked about', async () => {
  const { page } = emma
  const begin = async (merchant: string, amount: string, category: string) => {
    await page.goto('/')
    await openFromMenu(page, 'New expense')
    await page.getByRole('button', { name: 'Enter it without a receipt' }).click()
    await page.getByLabel('Merchant').fill(merchant)
    await page.getByLabel('Date').fill(SPENT_ON)
    await page.getByLabel('Amount', { exact: true }).fill(amount)
    await page.getByLabel('Category').selectOption({ label: category })
  }
  const choose = async (field: string, typed: string, name: string) => {
    await page.getByLabel(field, { exact: true }).fill(typed)
    await expect(page.getByRole('option', { name: new RegExp(`^${name}`) }).first()).toBeVisible()
    await page.getByLabel(field, { exact: true }).press('ArrowDown')
    await page.getByLabel(field, { exact: true }).press('Enter')
    await expect(page.getByLabel(field, { exact: true })).toHaveValue(name)
  }

  const [dinner, flight] = ['Brasserie Georges', 'Nordair']
  await begin(dinner, '95', 'Meals')
  await expect(page.getByText('Which meal was it? Then you see the limit.').first()).toBeVisible()
  await page.getByRole('radio', { name: 'Dinner' }).check()
  await page.getByLabel('Add a person').fill('Nina Berg, Nordwind')
  await page.getByLabel('Add a person').press('Enter')
  // 40 for each of the two.
  const slip = page.getByRole('region', { name: 'The limit and this expense' })
  await expect(slip.getByRole('heading', { name: /^EUR.15 above the limit$/ })).toBeVisible()
  await expect(slip).toContainText('for 2 people')
  await checkPage(page, 'New expense')
  await steps.saveForLater(emma)
  await page.getByRole('button', { name: new RegExp(`^Send ?: ${dinner}$`) }).click()
  const dialog = page.getByRole('dialog', { name: 'Explain before you send' })
  await expect(dialog).toContainText(/EUR.15\.00 above the limit/)
  await dialog.getByRole('textbox').fill('A customer came along.')
  await dialog.getByRole('button', { name: 'Send' }).click()
  await confirmed(page, 'Expense sent')

  await begin(flight, '640', 'Train and flight')
  await page.getByRole('radio', { name: 'Flight' }).check()
  await choose('From', 'Lyon', 'Lyon')
  await choose('To', 'New York', 'New York')
  const inTenDays = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10)
  await page.getByLabel('Departure').fill(inTenDays)
  await page.getByLabel('Booked on').fill(SPENT_ON)
  await expect(page.getByText('Good to know for the next trip.')).toBeVisible()
  await expect(page.getByLabel('Why was it booked late?')).toHaveCount(0)
  await checkPage(page, 'New expense')
  await page.getByLabel('The receipt is lost').check()
  await page.getByLabel('What happened?').fill('The ticket is in the old phone.')
  await steps.sendAlone(emma, 'Max Manager')

  await steps.openFromQueue(max, flight)
  await expect(max.page.getByRole('main')).toContainText('Lyon – New York')
  await expect(max.page.getByText('Booked on')).toHaveCount(0)
  await steps.openFromQueue(max, dinner)
  await expect(max.page.getByRole('figure')).toContainText('“A customer came along.”')
})

test('on a small phone, no amount of the policy stands on the name of its line, in any language', async () => {
  const { page } = emma
  const { version, rules } = await answerOf<{ version: number; rules: object }>(eve.ask('GET', '/api/policy'))
  const write = (version: number, changes: object = {}) =>
    answerOf<{ version: number }>(eve.ask('PUT', '/api/policy', { version, ...rules, ...changes }))

  let last = version
  await page.setViewportSize({ width: 360, height: 740 })
  for (const day of [8_500_00, 15_000_00, 45_000_00, 450_000_00]) {
    const amounts = [{ country: null, breakfast: day, lunch: day, dinner: day, day }]
    const changes = { meals: { level: 'warn', amounts }, guests: { level: 'warn', amount: day } }
    last = (await write(last, changes)).version
    for (const locale of ['de', 'fr', 'it', 'en']) {
      await answerOf(emma.ask('PATCH', '/api/account', { locale }))
      await page.goto('/policy?city=2660646')
      await expect(page.locator('html')).toHaveAttribute('lang', locale)
      await expect(page.getByRole('article')).toContainText('EUR')
      await settle(page)
      expect(await page.evaluate(crowdedLines), `${day / 100} in ${locale}`).toEqual([])
      expect(await sidewaysOverflow(page), `pixels too wide: ${day / 100} in ${locale}`).toBe(0)
    }
  }
  await write(last)
  await page.setViewportSize({ width: 1280, height: 800 })
})

/** The lines of the page whose name and figure have no space between them. Runs in the browser. */
function crowdedLines(): string[] {
  const boxOf = (element: Element) => {
    const range = document.createRange()
    range.selectNodeContents(element)
    return range.getBoundingClientRect()
  }
  return [...document.querySelectorAll('dl > div')].flatMap((line) => {
    const [name, figure] = [line.querySelector('dt > span'), line.querySelector('dd strong')?.parentElement]
    if (!name || !figure) return []
    const [one, other] = [boxOf(name), boxOf(figure)]
    // Of large letters, the box of the text is higher than their line.
    const isBelow = figure.getBoundingClientRect().top >= name.getBoundingClientRect().bottom - 1
    return isBelow || other.left - one.right >= 8 ? [] : [line.textContent ?? '']
  })
}

test('each role finds in the menu what it is for, and no page holds a link that leads nowhere', async () => {
  for (const [person, roles] of everybody()) {
    const links = await walkMenu(person, roles)
    for (const [link, from] of links) await leadsSomewhere(person.page, link, from)
  }
})

test('“back” goes where one came from', async () => {
  await ana.page.goto('/')
  await openFromMenu(ana.page, 'Review')
  await ana.page.getByLabel('Show', { exact: true }).selectOption({ label: 'Reimbursed' })
  await ana.page.getByRole('link', { name: 'Lyon and Osaka' }).click()
  await reach(ana.page, 'Lyon and Osaka')
  await ana.page.goBack()
  await reach(ana.page, 'Review')
  await expect(ana.page.getByRole('link', { name: 'Lyon and Osaka' })).toBeVisible()

  await emma.page.goto('/')
  await emma.page.getByRole('link', { name: 'Café du Port' }).click()
  await reach(emma.page, 'Café du Port')
  await emma.page.goBack()
  await reach(emma.page, 'My expenses')
  await emma.page.goto('/notices')
  await emma.page
    .getByRole('main')
    .getByRole('link', { name: /Your report is approved/ })
    .click()
  await reach(emma.page, 'Lyon and Osaka')
  await emma.page.goBack()
  await reach(emma.page, 'Notices')
  await checkPage(emma.page, 'Notices')
})

test('the links of notices and emails lead to a page that is there, in the company that they are about', async ({
  browser,
}) => {
  // Its name puts it first in the list, so a tab that knows nothing better opens it.
  abeille = await foundAnother(emma, 'Abeille')
  for (const person of [eve, max, ana, emma]) {
    await person.page.goto('/notices')
    await expect(person.page.getByRole('main').getByRole('listitem').first()).toBeVisible()
    for (const link of await linksOf(person.page)) await leadsSomewhere(person.page, link, 'a notice')
  }

  const links = (await emailsFor(emma.email)).flatMap((text) => text.match(/^http\S+\?company=\S+$/gm) ?? [])
  expect(links.length).toBeGreaterThan(5)
  // Somebody who is signed out signs in first, and then is where the email leads.
  const page = await (await browser.newContext()).newPage()
  const toReport = links.find((link) => link.includes('/reports/')) ?? ''
  await page.goto(toReport)
  await reach(page, 'Sign in')
  await fillInSignIn(page, emma.email, emma.password, emma.secret)
  await expect(page).toHaveURL(toReport.replace(/\?company=.*/, ''))
  for (const link of new Set(links)) {
    await page.evaluate(() => sessionStorage.clear())
    await leadsSomewhere(page, link, 'an email')
    await expect(page.getByLabel('Company', { exact: true })).toHaveValue(emma.companyId)
  }
  for (const person of [eve, max, ana]) {
    for (const text of await emailsFor(person.email)) {
      for (const link of text.match(/^http\S+\?company=\S+$/gm) ?? []) {
        await leadsSomewhere(person.page, link, `an email: ${text.slice(7, 80)}`)
      }
    }
  }
})

test('a page that is not for somebody says so and shows nothing, whatever address they type', async () => {
  for (const [{ page }, roles] of everybody()) {
    for (const { path, heading } of MENU.filter((entry) => !isFor(entry, roles))) {
      const answered: string[] = []
      const listen = (response: Response) => {
        const { pathname } = new URL(response.url())
        if (pathname.startsWith('/api/') && response.ok()) answered.push(pathname)
      }
      page.on('response', listen)
      await page.goto(path)
      await expect(page.getByText(CLOSED)).toBeVisible()
      page.off('response', listen)
      const shown = (await page.getByRole('main').innerText()).split('\n').filter((line) => line.trim() !== '')
      const [title, ...rest] = shown
      expect(['This page is not open to you', heading]).toContain(title)
      expect(rest.filter((line) => line !== 'Error')).toEqual([CLOSED])
      expect(answered.filter((address) => !ASKED_BY_THE_FRAME.includes(address))).toEqual([])
    }
  }
})

test('somebody of another company asks for each object by its id, and none is there', async ({ browser }) => {
  const listed = REQUESTS.map(({ method, path }) => `${method} ${path}`)
  expect([...listed, ...LEFT_OUT].sort()).toEqual((await requestsOfApi()).sort())

  await makeTheRest(eve, ana, (await pictureOf(browser, 'lunch')).buffer)
  const ids = await objectsOf(eve.companyId)
  const omar = await join(
    browser,
    { ...emma, companyId: abeille },
    { name: 'Omar Other', email: 'omar@abeille.test', roles: ['employee', 'manager', 'accountant', 'admin'] },
  )
  const found: string[] = []
  for (const { method, path, of, body, query = '', status = 404 } of REQUESTS) {
    const answer = await omar.ask(method, addressOf(path, of, ids) + query, body)
    if (answer.status() !== status) found.push(`${method} ${path}: ${answer.status()} ${await answer.text()}`)
  }
  expect(found).toEqual([])
  // Naming the company does not open it either.
  expect((await omar.ask('GET', `/api/reports/${ids.report}`, undefined, eve.companyId)).status()).toBe(404)
  // And it is there for whoever may see it.
  expect((await ana.ask('GET', `/api/reports/${ids.report}`)).status()).toBe(200)
})

test('with 50 people and 5,000 expenses, no page takes more than a second', async () => {
  const zahnrad = await foundAnother(eve, 'Zahnrad', 'CH')
  const roles: Role[] = ['employee', 'manager', 'accountant', 'admin']
  const { members } = await answerOf<{ members: { id: string; userId: string }[] }>(
    eve.ask('GET', '/api/members', undefined, zahnrad),
  )
  const { id = '', userId = '' } = members[0] ?? {}
  await answerOf(eve.ask('PATCH', `/api/members/${id}`, { roles }, zahnrad))
  const { categories } = await answerOf<{ categories: { id: string }[] }>(
    eve.ask('GET', '/api/categories', undefined, zahnrad),
  )
  await fillCompany(zahnrad, { first: userId, categoryId: categories[0]?.id ?? '' })

  await eve.page.goto(`/?company=${zahnrad}`)
  const times: Record<string, number> = {}
  for (const entry of MENU) {
    const { name } = entry
    // The best of three: whatever else this machine does is not a fault of the page.
    for (let turn = 0; turn < 3; turn++) {
      await openFromMenu(eve.page, name === 'Account' ? 'My expenses' : 'Account')
      times[name] = Math.min(times[name] ?? Infinity, await timeOf(eve.page, entry))
    }
  }
  expect(Object.entries(times).filter(([, time]) => time > 1_000)).toEqual([])
})

test('a large amount fits on a phone, and one in dinars that can mean two is asked about', async () => {
  const { page } = eve
  const hotel = (currency: string, amount: number) =>
    ({ merchant: 'Hotel', spentOn: SPENT_ON, country: 'FR', currency, amount }) as const
  /** An expense of Eve in a company of its own, which keeps its accounts in this currency. */
  const buyIn = async (currency: string, amount: number) => {
    const company = await foundAnother(eve, `Accounts in ${currency}`, 'FR', currency)
    const body = { id: newId(), ...hotel(currency, amount) }
    const { id } = await answerOf<{ id: string }>(eve.ask('POST', '/api/expenses', body, company))
    return { id, company }
  }
  // IDR 12,345,678,901.00 on its own line, and in large figures as the total of a report.
  const { id, company } = await buyIn('IDR', 1_234_567_890_100)
  const report = { id: newId(), title: 'Jakarta', expenseIds: [id] }
  await answerOf(eve.ask('POST', '/api/reports', report, company))
  await page.goto(`/reports/${report.id}?company=${company}`)
  await reach(page, 'Jakarta')
  await expect(page.getByText('IDR 12,345,678,901.00').first()).toBeVisible()
  await checkPage(page, 'Jakarta')

  // In the list, the name has room beside the action: the amount stands under it.
  await answerOf(
    eve.ask(
      'POST',
      '/api/expenses',
      { ...hotel('IDR', 1_234_567_890_100), id: newId(), merchant: 'Hotel Borobudur' },
      company,
    ),
  )
  await page.goto(`/?company=${company}`)
  await page.setViewportSize({ width: 360, height: 740 })
  const name = page
    .getByRole('list', { name: 'What waits for you' })
    .getByRole('link', { name: 'Hotel Borobudur', exact: true })
  await expect(name).toBeVisible()
  expect(await name.evaluate(({ scrollWidth, clientWidth }) => scrollWidth - clientWidth)).toBe(0)
  await checkPage(page, 'My expenses')

  // The same for what was paid in another currency, which stands small beside an amount that is short.
  inEuros = await foundAnother(eve, 'Accounts in euros', 'FR')
  const paid = { ...hotel('IDR', 1_234_567_890_100), id: newId(), merchant: 'Hotel Majapahit', chargedAmount: 617_28 }
  await answerOf(eve.ask('POST', '/api/expenses', paid, inEuros))
  await page.goto(`/?company=${inEuros}`)
  await page.setViewportSize({ width: 360, height: 740 })
  const waiting = page.getByRole('list', { name: 'What waits for you' })
  await expect(waiting).toContainText('IDR 12,345,678,901.00')
  const beside = waiting.getByRole('link', { name: 'Hotel Majapahit', exact: true })
  expect(await beside.evaluate(({ scrollWidth, clientWidth }) => scrollWidth - clientWidth)).toBe(0)
  await checkPage(page, 'My expenses')

  const kuwait = await buyIn('KWD', 1_284)
  await page.goto(`/expenses/${kuwait.id}?company=${kuwait.company}`)
  const amount = page.getByLabel('Amount', { exact: true })
  // What the page wrote itself leaves no doubt.
  await expect(amount).toHaveValue('1.284')
  await expect(page.getByText('Which amount do you mean?')).toHaveCount(0)
  await amount.fill('1,284')
  await expect(page.getByRole('group', { name: 'Which amount do you mean?' })).toBeVisible()
  await checkPage(page, 'Edit expense')
  await amount.focus()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(amount).toBeFocused()
  await expect(amount).toHaveValue('1284.000')
  await expect(page.getByText('Understood as KWD 1,284.000')).toBeVisible()
  await expect(page.getByText(/^Saved/)).toBeVisible()
  const saved = await answerOf<{ amount: number }>(
    eve.ask('GET', `/api/expenses/${kuwait.id}`, undefined, kuwait.company),
  )
  expect(saved.amount).toBe(1_284_000)
})

test('the answers of a question on the last line of the review are not under the bar', async ({ browser }) => {
  const { page } = eve
  const company = await foundAnother(eve, 'Books in dinars', 'FR', 'KWD')
  const { members } = await answerOf<{ members: { id: string }[] }>(eve.ask('GET', '/api/members', undefined, company))
  const roles: Role[] = ['admin', 'manager', 'accountant']
  await answerOf(eve.ask('PATCH', `/api/members/${members[0]?.id}`, { roles }, company))
  const sami = await join(
    browser,
    { ...eve, companyId: company },
    { name: 'Sami Books', email: 'sami@boreal.test', roles: ['employee'] },
  )
  const { categories } = await answerOf<{ categories: { id: string; name: string }[] }>(
    sami.ask('GET', '/api/categories'),
  )
  const paid = { merchant: 'Hotel', spentOn: SPENT_ON, country: 'FR', currency: 'KWD', amount: 30_000 }
  const { id, version } = await answerOf<{ id: string; version: number }>(
    sami.ask('POST', '/api/expenses', {
      ...{ id: newId(), ...paid, categoryId: categories.find(({ name }) => name === 'Hotel')?.id },
      lines: [{ vatRate: 1000, gross: 30_000, vat: 2_727 }],
    }),
  )
  const { results } = await answerOf<{ results: { code: string | null }[] }>(
    sami.ask('POST', '/api/expenses/submit', { expenses: [{ id, version }], explanations: [] }),
  )
  expect(results.map(({ code }) => code)).toEqual([null])
  const { reports } = await answerOf<{ reports: { id: string; version: number }[] }>(
    eve.ask('GET', '/api/approvals', undefined, company),
  )
  for (const report of reports) {
    await answerOf(eve.ask('POST', `/api/approvals/${report.id}/approve`, { version: report.version }, company))
  }

  /** Whether the middle of a control is the control itself, and not something that lies over it. */
  const isOnTop = (control: Locator) =>
    control.evaluate((element) => {
      const { x, y, width, height } = element.getBoundingClientRect()
      return element.contains(document.elementFromPoint(x + width / 2, y + height / 2))
    })
  await page.goto(`/review?company=${company}`)
  for (const [width, typed, one, other] of [
    [1280, '1,284', 'KWD 1.284', 'KWD 1,284.000'],
    [360, '1,300', 'KWD 1.300', 'KWD 1,300.000'],
  ] as const) {
    await page.setViewportSize({ width, height: 740 })
    await page.getByRole('button', { name: /^VAT of Hotel/ }).click()
    await page.getByLabel('VAT of Hotel, in KWD').fill(typed)
    const answers = [one, other].map((name) => page.getByRole('button', { name, exact: true }))
    for (const answer of answers) expect(await isOnTop(answer), `${typed} at ${width} pixels`).toBe(true)
    // Also once the person went elsewhere, which adds what is wrong.
    await page.getByRole('heading', { level: 1 }).click()
    const unanswered = page.getByText(`“${typed}” can be read as two amounts`)
    await expect(unanswered).toBeVisible()
    for (const shown of [unanswered, ...answers]) expect(await isOnTop(shown), `${typed}, left`).toBe(true)
    await checkPage(page, 'Review')
    await page.setViewportSize({ width, height: 740 })
    await answers[0]?.click()
    await expect(page.getByRole('button', { name: `VAT of Hotel: ${one.replace('KWD ', '')}` })).toBeVisible()
  }
  await page.setViewportSize({ width: 1280, height: 800 })
})

/** Eve at a phone: the same session on a screen that is touched. */
async function onPhone(browser: Browser, width: number, height: number): Promise<Page> {
  const storageState = await eve.page.context().storageState()
  const context = await browser.newContext({
    storageState,
    viewport: { width, height },
    hasTouch: true,
    isMobile: true,
  })
  return context.newPage()
}

test('on a phone the camera comes first, and the home screen gets the app with its icon', async ({ browser }) => {
  const phone = await onPhone(browser, 390, 844)
  await phone.goto('/expenses/new')
  await reach(phone, 'New expense')
  const add = phone.getByRole('region', { name: 'Add a receipt' })
  await expect(add.getByRole('button')).toHaveText(['Take a photo', 'Choose a file'])
  await expect(phone.getByText(/\bdrop\b/i)).toHaveCount(0)
  await checkPage(phone, 'New expense')

  // What the browser itself says of the manifest, which it reads under the policy of the server.
  const browserItself = await phone.context().newCDPSession(phone)
  const { url, errors } = await browserItself.send('Page.getAppManifest')
  expect([new URL(url).pathname, errors]).toEqual(['/manifest.webmanifest', []])
  for (const icon of await phone.evaluate(async () => {
    const { icons } = await (await fetch('/manifest.webmanifest')).json()
    return [...icons.map(({ src }: { src: string }) => src), '/icons/apple-touch-icon-180.png'] as string[]
  })) {
    expect((await phone.request.get(icon)).headers()['content-type'], icon).toBe('image/png')
  }
  await phone.context().close()
})

test('on a small phone, no message lies on the buttons of a dialog', async ({ browser }) => {
  const company = inEuros
  for (const merchant of ['Café Un', 'Café Deux']) {
    const body = { id: newId(), merchant, spentOn: SPENT_ON, country: 'FR', currency: 'EUR', amount: 4_50 }
    await answerOf(eve.ask('POST', '/api/expenses', body, company))
  }
  const phone = await onPhone(browser, 360, 640)
  await phone.goto(`/?company=${company}`)
  const dialog = phone.getByRole('dialog')
  await phone.getByLabel('Select Café Un').check()
  await phone.getByRole('button', { name: 'Delete', exact: true }).click()
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click()
  const message = phone.getByRole('region', { name: 'Notifications' }).getByRole('listitem')
  await expect(message).toContainText('Expense deleted')
  // A finger that rests on the message keeps it there.
  await message.dispatchEvent('pointerover')

  // The bar of what is ticked comes up under the message, and the dialog opens over the bar.
  await phone.getByLabel('Select Café Deux').check()
  await phone.getByRole('button', { name: 'Delete', exact: true }).click()
  await settle(phone)
  await expect(message).toBeVisible()
  const top = (await message.boundingBox())?.y ?? 0
  const buttons = await dialog.getByRole('button').all()
  expect(buttons).toHaveLength(3)
  for (const button of buttons) {
    const box = await button.boundingBox()
    expect(box && box.y + box.height, (await button.textContent()) ?? '').toBeLessThanOrEqual(top)
  }
  await phone.context().close()
})

test('every page of the expenses has been checked', async () => {
  const paths: string[] = Object.values(EXPENSE_PATHS)
  for (const [person, name, heading] of [
    [eve, 'Policy and rules', 'Policy and rules'],
    [eve, 'Mileage rates', 'Mileage rates'],
    [eve, 'Look', 'Look'],
    [emma, 'New expense', 'New expense'],
  ] as const) {
    await person.page.goto('/')
    await openFromMenu(person.page, name)
    await checkPage(person.page, heading)
  }
  await steps.enterTrip(emma, { from: 'Lyon', to: 'Paris', km: '465' })
  await steps.saveForLater(emma)
  await emma.page.getByRole('link', { name: 'Lyon – Paris' }).click()
  await checkPage(emma.page, 'Trip by car')
  const isChecked = (path: string) => {
    const form = new RegExp(`^${path.replace(/:\w+/, '[^/]+')}$`)
    return [...checkedPaths].some((checked) => form.test(checked) && (checked === path || !paths.includes(checked)))
  }
  expect(paths.filter((path) => !isChecked(path))).toEqual([])
})

test('the distance of a trip is measured, and a manager sees it beside the one that was typed', async () => {
  // Both have another company by now, which their tab may still show.
  await eve.page.goto(`/?company=${eve.companyId}`)
  await steps.addDistanceKey(eve)

  const { page } = emma
  await page.goto(`/?company=${emma.companyId}`)
  await openFromMenu(page, 'Mileage')
  await expect(page.getByText('Your name is not sent.')).toBeVisible()
  await steps.chooseAddress(emma, 'From', 'bellecour', PLACES.bellecour.street)
  await steps.chooseAddress(emma, 'To', 'grenette', PLACES.grenette.street)
  const distance = page.getByLabel('Distance, in km')
  await expect(distance).toHaveValue('112')
  await page.getByLabel('There and back').check()
  await expect(distance).toHaveValue('224')
  await expect(page.getByText(/^Measured: 224.km by the usual road, there and back\. It has a toll\.$/)).toBeVisible()
  await checkPage(page, 'Trip by car')

  await distance.fill('240')
  await expect(page.getByText(/^You entered 240.km\./)).toBeVisible()
  await page.getByRole('button', { name: 'Use the measured distance' }).click()
  await expect(distance).toHaveValue('224')
  await distance.fill('240')
  await page.getByLabel('Reason for the trip').fill('The road through the valley was closed.')
  await steps.sendAlone(emma, 'Max Manager')

  await max.page.goto('/')
  await openFromMenu(max.page, 'Approvals')
  const flagged = max.page.getByRole('region', { name: 'Look before you approve' })
  await expect(flagged).toContainText('Distance changed')
  const way = new RegExp(`${PLACES.bellecour.street}.* – ${PLACES.grenette.street}`)
  await flagged.getByRole('link', { name: way }).click()
  const sent = max.page.locator('dt:text-is("Distance") + dd')
  await expect(sent).toContainText('240 km')
  await expect(sent).toContainText('Distance changed')
  await expect(sent).toContainText(/Measured: 224.km/)
  await expect(max.page.getByText('The road through the valley was closed.')).toBeVisible()
  await checkPage(max.page, way)
})
