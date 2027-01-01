import type { Browser, Page } from '@playwright/test'
import * as steps from './support/expenses.ts'
import {
  checkPage,
  confirmed,
  emailFor,
  enrolSecondFactor,
  openFromMenu,
  reach,
  setUpCompany,
} from './support/pages.ts'
import { answerOf, foundAnother, join, PASSWORD, type Person, visitor } from './support/people.ts'
import { pictureOf } from './support/receipts.ts'
import { expect, test } from './support/test.ts'

// Companies in countries that Reimbear has no rules for, from their setup to "paid". What they need is typed by them.

// The second company is made by the administrator of the first one.
test.describe.configure({ mode: 'serial' })

/** The day that it is in a zone now. */
const todayIn = (timeZone: string) => new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date())

let ada: Person

const fill = (page: Page, label: string, value: string) => page.getByLabel(label, { exact: true }).fill(value)

/** Starts an expense from the photo of a receipt, which nothing reads here: no company has a key. */
async function photographed(browser: Browser, { page }: Person): Promise<void> {
  await openFromMenu(page, 'New expense')
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles(await pictureOf(browser, 'hotel'))
  await expect(page.getByLabel('Merchant', { exact: true })).toBeVisible()
}

/** Gives the categories that are used their accounts, and says where the entries go. */
async function fillInBooks(page: Page, categories: readonly [name: string, account: string][]): Promise<void> {
  for (const [name, account] of categories) {
    await fill(page, `Expense account of ${name}`, account)
    await fill(page, `Name of the expense account of ${name}`, name)
  }
  await fill(page, 'Employees’ account', '2000')
  await fill(page, 'Name of the employees’ account', 'Staff')
  await fill(page, 'Journal', 'EXP')
  await fill(page, 'Name of the journal', 'Expenses')
}

/** Exports everything that is reviewed, and gives the lines of the file: account, rate, debit and credit. */
async function exported(page: Page, entries: string): Promise<(string | undefined)[][]> {
  await openFromMenu(page, 'Exports')
  await page.getByLabel('Add the receipts, as a ZIP file').uncheck()
  const { text } = await steps.downloaded(page, () => page.getByRole('button', { name: entries }).click())
  return steps.rowsOf(text, ',').map((row) => [row.Account, row['VAT rate'], row.Debit, row.Credit])
}

async function markAsReimbursed(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Mark as reimbursed' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('checkbox').check()
  await dialog.getByRole('button', { name: 'Mark as reimbursed' }).click()
  await expect(page.getByText('Payment 1 is marked as reimbursed. 1 person is told.')).toBeVisible()
}

test('a company in Los Angeles pays a receipt of New York and a hundred miles', async ({ browser }) => {
  // The place is proposed from the device, and shown before anything is made of it.
  const device = { timezoneId: 'America/Los_Angeles', locale: 'en-US' }
  ada = await visitor(browser, 'Ada Admin', 'ada@lakeside.test', device)
  await ada.page.goto('/')
  await reach(ada.page, 'Set up Reimbear')
  await expect(ada.page.getByLabel('Country')).toHaveValue('US')
  await expect(ada.page.getByLabel('Currency')).toHaveValue('USD')
  await expect(ada.page.getByLabel('Time zone')).toHaveValue('America/Los_Angeles')
  await expect(ada.page.getByLabel('No, or I do not know yet')).toBeChecked()
  const { name, email } = ada
  await setUpCompany(ada.page, { company: 'Lakeside', country: null, name, email, password: PASSWORD })
  ada.secret = await enrolSecondFactor(ada.page)
  const { companies } = await answerOf<{ companies: { id: string }[] }>(ada.ask('GET', '/api/companies'))
  ada.companyId = companies[0]?.id ?? ''
  const [olga, marc, alan] = [
    await join(browser, ada, { name: 'Olga Owner', email: 'olga@lakeside.test', roles: ['employee'] }),
    await join(browser, ada, { name: 'Marc Manager', email: 'marc@lakeside.test', roles: ['manager'] }),
    await join(browser, ada, { name: 'Alan Books', email: 'alan@lakeside.test', roles: ['accountant'] }),
  ]
  await ada.page.reload()
  await steps.chooseManager(ada, 'Marc Manager', ['Olga Owner'])

  await test.step('accounting says what Reimbear does not know', async () => {
    const { page } = alan
    await page.goto('/')
    await openFromMenu(page, 'Accounting')
    await expect(page.getByText('As the receipt prints them, by name and amount.')).toBeVisible()
    await fillInBooks(page, [
      ['Meals', '6000'],
      ['Mileage', '6200'],
    ])
    await page.getByRole('button', { name: 'Save settings' }).click()
    await confirmed(page, 'Saved')
    await checkPage(page, 'Accounting')
    await openFromMenu(page, 'Mileage rates')
    await page.getByRole('button', { name: 'Set a rate: Car' }).click()
    await fill(page, 'Amount per mile, in USD', '0.765')
    await fill(page, 'First day', todayIn(device.timezoneId))
    await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByText('USD 0.765 per mile').first()).toBeVisible()
    await checkPage(page, 'Mileage rates')
  })

  await test.step('the company and Olga enter accounts that have no IBAN', async () => {
    const { page } = alan
    await openFromMenu(page, 'Payments')
    await page.getByRole('button', { name: 'Enter the account' }).click()
    await enterNumbers(page, { routing: '026009593', account: '900100200' })
    await steps.proveAndPress(page, PASSWORD, 'Save the account')
    await steps.confirmAsAdministrator(ada, 'Lakeside', 'Confirm the account')

    await olga.page.goto('/')
    await openFromMenu(olga.page, 'Account')
    await enterNumbers(olga.page, { routing: '021000021', account: '00123456789' })
    await olga.page.getByRole('button', { name: 'Save the account' }).click()
    await steps.proveAndPress(olga.page, PASSWORD, 'Save the account')
    await expect(olga.page.getByText('Waits for confirmation')).toBeVisible()
    await checkPage(olga.page, 'Account')
    await page.reload()
    await page.getByRole('button', { name: 'Confirm the account of Olga Owner' }).click()
    await steps.proveAndPress(page, PASSWORD, 'Confirm the account')
  })

  await test.step('Olga sends a meal with its tax as printed, and a trip in miles', async () => {
    const { page } = olga
    await photographed(browser, olga)
    await fill(page, 'Merchant', 'Lantern Street Diner')
    await fill(page, 'Date', todayIn(device.timezoneId))
    await fill(page, 'Amount', '46.90')
    // 8.875% of USD 43.08, and 43.08 + 3.82 = 46.90.
    await fill(page, 'Name of tax 1', 'Sales Tax')
    await fill(page, 'Amount of tax 1', '3.82')
    await page.getByLabel('Category').selectOption({ label: 'Meals' })
    await checkPage(page, 'New expense')
    await steps.sendAlone(olga, 'Marc Manager')

    await openFromMenu(page, 'Mileage')
    await fill(page, 'From', 'Pasadena')
    await fill(page, 'To', 'San Diego')
    await page.getByRole('button', { name: 'Add a vehicle' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Name', { exact: true }).fill('Blue estate car')
    await dialog.getByLabel('Registration number').fill('8ABC123')
    await dialog.getByRole('button', { name: 'Save the vehicle' }).click()
    await expect(dialog).toHaveCount(0)
    const amount = page.getByRole('status', { name: 'Amount' })
    // More than a thousand miles, or a little more than one: the page asks, and pays neither meanwhile.
    await fill(page, 'Distance, in miles', '1,284')
    await expect(page.getByRole('group', { name: 'Which distance do you mean?' })).toBeVisible()
    await checkPage(page, 'Trip by car')
    await page.getByRole('button', { name: '1284 mi', exact: true }).click()
    await expect(amount).toHaveText('USD 982.26')
    await fill(page, 'Distance, in miles', '100')
    await expect(amount).toHaveText('USD 76.50')
    await steps.sendAlone(olga, 'Marc Manager')
  })

  await test.step('Marc approves, and Alan reviews, exports and pays from the list', async () => {
    await marc.page.goto('/')
    await steps.approveTogether(marc, ['Lantern Street Diner', 'Pasadena – San Diego'])
    const { page } = alan
    await openFromMenu(page, 'Review')
    await expect(page.getByText('Tax as printed').first()).toBeVisible()
    await steps.reviewAll(alan)
    expect((await exported(page, 'Export 2 entries')).toSorted()).toEqual([
      ['2000', '', '', '46.90'],
      ['2000', '', '', '76.50'],
      ['6000', '', '46.90', ''],
      ['6200', '', '76.50', ''],
    ])
    await openFromMenu(page, 'Payments')
    const download = page.getByRole('button', { name: 'Download the payment list' })
    const list = await steps.downloaded(page, () => download.click())
    // 46.90 + 76.50 = 123.40. Every cell is in quotes, and the numbers of the two reports stand in one of them.
    const [, line = ''] = list.text.split('\r\n')
    const cells: string[] = JSON.parse(`[${line}]`)
    expect(cells.slice(0, 5)).toEqual(['Olga Owner', '', '123.40', 'USD', '1, 2'])
    const numbers = [
      'Account number',
      "'00123456789",
      'Checking',
      'Routing number',
      "'021000021",
      '',
      'First Bank',
      'US',
    ]
    expect(cells.slice(6, 14)).toEqual(numbers)
    await checkPage(page, 'Payments')
    await markAsReimbursed(page)
  })
  await emailFor(olga.email, /123\.40/)
  await olga.page.goto('/')
  await expect(olga.page.getByText('Reimbursed').first()).toBeVisible()
})

/** Fills in an account of the United States, in a form that starts with its numbers. */
async function enterNumbers(page: Page, { routing, account }: { routing: string; account: string }): Promise<void> {
  await fill(page, 'Name of the bank', 'First Bank')
  await fill(page, 'Routing number', routing)
  await fill(page, 'Account number', account)
  await fill(page, 'Account number once more', account)
  await page.getByLabel('Kind of account').selectOption({ label: 'Checking' })
  await page.getByLabel(/^Street/).fill('Main Street')
  await page.getByLabel(/^(House number|Number)( |$)/).fill('12')
  await page.getByLabel(/^Postcode/).fill('90001')
  await page.getByLabel(/^Town/).fill('Los Angeles')
}

test('a company in Tokyo pays a receipt with two rates, without decimals and without an account', async ({
  browser,
}) => {
  const timeZone = 'Asia/Tokyo'
  const company = await foundAnother(ada, 'Sakura', 'JP', 'JPY', { timeZone, taxMode: 'rates' })
  // One person has all the roles here, as in a small company. Somebody else has the expenses.
  const { members } = await answerOf<{ members: { id: string }[] }>(ada.ask('GET', '/api/members', undefined, company))
  const roles = ['admin', 'manager', 'accountant']
  await answerOf(ada.ask('PATCH', `/api/members/${members[0]?.id}`, { roles }, company))
  const there = { ...ada, companyId: company }
  const yuki = await join(browser, there, { name: 'Yuki Mori', email: 'yuki@sakura.test', roles: ['employee'] })

  await test.step('its own rates and its own years are entered', async () => {
    const { page } = ada
    await page.goto(`/?company=${company}`)
    await openFromMenu(page, 'Accounting')
    for (const rate of ['8', '10']) {
      await page.getByRole('button', { name: 'Add a rate' }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByLabel(/^Name/).fill('Consumption tax')
      await dialog.getByLabel('Rate, in percent').fill(rate)
      await dialog.getByLabel('First day').fill(todayIn(timeZone))
      await dialog.getByRole('button', { name: 'Add a rate' }).click()
      await expect(page.getByRole('cell', { name: `${rate}%`, exact: true })).toBeVisible()
    }
    await fillInBooks(page, [['Meals', '6000']])
    await fill(page, 'Share of the tax of Meals, in percent', '100')
    await fill(page, 'Tax account of Meals', '1560')
    await fill(page, 'Name of tax account 1560', 'Consumption tax')
    await page.getByRole('button', { name: 'Save settings' }).click()
    await confirmed(page, 'Saved')
    await checkPage(page, 'Accounting')
    // Longer than the ten years that are usual elsewhere.
    await openFromMenu(page, 'Policy and rules')
    await page.getByRole('button', { name: 'Change: How long receipts are kept' }).click()
    await fill(page, 'Number of years', '11')
    await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
    await confirmed(page, 'Saved. Receipts are kept for 11 years.')
    await checkPage(page, 'Policy and rules')
  })

  await test.step('Yuki types a receipt with food to take away at 8% and a meal at 10%', async () => {
    const { page } = yuki
    await page.goto('/')
    await photographed(browser, yuki)
    await fill(page, 'Merchant', 'Takoyaki Dotonbori')
    await fill(page, 'Date', todayIn(timeZone))
    // A comma can only group thousands in yen, so nothing is asked.
    await fill(page, 'Amount', '2,180')
    await expect(page.getByText('Understood as JPY 2,180', { exact: true })).toBeVisible()
    await page.getByLabel('Category').selectOption({ label: 'Meals' })
    await page.getByLabel('Rate 1', { exact: true }).selectOption({ label: '8%, Consumption tax' })
    await page.getByRole('button', { name: 'Add a rate' }).click()
    await fill(page, 'Amount 1, with tax', '1,080')
    await page.getByLabel('Rate 2', { exact: true }).selectOption({ label: '10%, Consumption tax' })
    await checkPage(page, 'New expense')
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Expense sent' })).toBeVisible()
  })

  await test.step('it is approved, reviewed, exported, and paid another way', async () => {
    const { page } = ada
    await steps.approveTogether(ada, ['Takoyaki Dotonbori'])
    await openFromMenu(page, 'Review')
    await steps.reviewAll(ada)
    // JPY 1,080 at 8% hold 80, and JPY 1,100 at 10% hold 100.
    expect(await exported(page, 'Export 1 entry')).toEqual([
      ['6000', '8.00', '1000', ''],
      ['1560', '8.00', '80', ''],
      ['6000', '10.00', '1000', ''],
      ['1560', '10.00', '100', ''],
      ['2000', '', '', '2180'],
    ])
    await openFromMenu(page, 'Payments')
    await page.getByRole('button', { name: 'Pay everyone another way' }).click()
    await page.getByRole('button', { name: 'Prepare the payment' }).click()
    await markAsReimbursed(page)
  })
  await emailFor(yuki.email, /2,180/)
})
