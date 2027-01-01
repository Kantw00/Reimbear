import { readFile } from 'node:fs/promises'
import type { Browser, Download, Locator, Page } from '@playwright/test'
import { checkPage, confirmed, openFromMenu, reach } from './pages.ts'
import { answerOf, newId, type Person } from './people.ts'
import { pictureOf, RECEIPTS, type ReceiptName } from './receipts.ts'
import { expect } from './test.ts'

// What people do with their expenses, one function for each step.

/** The text of the file that an action downloads, and its name. */
export async function downloaded(
  page: Page,
  action: () => Promise<unknown>,
  encoding: 'utf-8' | 'windows-1252' = 'utf-8',
): Promise<{ name: string; text: string }> {
  const [download] = (await Promise.all([page.waitForEvent('download'), action()])) as [Download, unknown]
  const bytes = await readFile(await download.path())
  return { name: download.suggestedFilename(), text: new TextDecoder(encoding, { fatal: true }).decode(bytes) }
}

/** Opens a page from the menu, as it is now: it may have been open since before somebody else did something. */
async function open({ page }: Person, name: string): Promise<void> {
  await openFromMenu(page, name)
  await page.reload()
}

const regionOf = (page: Page, name: string | RegExp): Locator => page.getByRole('region', { name })

// ---------------------------------------------------------------------------------------------------------------------
// The administrator
// ---------------------------------------------------------------------------------------------------------------------

export async function addReadingKey({ page }: Person): Promise<void> {
  await openFromMenu(page, 'Receipt reading')
  await checkPage(page, 'Receipt reading')
  await page.getByLabel('AI key from Anthropic').fill('sk-ant-the-key-of-the-browser-tests')
  await page.getByRole('button', { name: 'Add the AI key' }).click()
  await confirmed(page, 'The key works. Receipts are read from now on.')
  await checkPage(page, 'Receipt reading')
}

export async function addDistanceKey({ page }: Person): Promise<void> {
  await openFromMenu(page, 'Mileage rates')
  const part = regionOf(page, 'Distance of trips')
  await part.getByLabel('Key from Geoapify').fill('a-key-made-up-for-the-browser-tests')
  await part.getByRole('button', { name: 'Add the key' }).click()
  await confirmed(page, 'The key works. Distances are measured from now on.')
  await expect(part.getByText('In use')).toBeVisible()
  await checkPage(page, 'Mileage rates')
}

/** Begins the policy of a company with the most that one expense of a category may cost, in euros. */
export async function limitCategory({ page }: Person, category: string, amount: string): Promise<void> {
  await openFromMenu(page, 'Policy and rules')
  await checkPage(page, 'Policy and rules')
  await page.getByRole('button', { name: 'Start empty' }).click()
  await page.getByRole('button', { name: 'Add a limit' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('For which category').selectOption({ label: category })
  await dialog.getByLabel('Up to, in EUR').fill(amount)
  await dialog.getByRole('button', { name: 'Add the limit' }).click()
  await checkPage(page, 'Policy and rules')
  await savePolicy(page)
  await openFromMenu(page, 'Categories')
  await checkPage(page, 'Categories')
  await expect(page.getByRole('row', { name: category })).toContainText(`${amount}.00 per expense`)
}

/** Saves the sheet of the policy, which then has nothing more to save. */
export async function savePolicy(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Save the policy' }).click()
  await confirmed(page, /^Policy saved/)
  await expect(page.getByRole('button', { name: 'Save the policy' })).toHaveCount(0)
}

/** Writes what a night may cost: everywhere else, and in one city that the list of cities finds by another name. */
export async function writeNights(page: Page): Promise<void> {
  await page.getByRole('link', { name: /^Hotels by place/ }).click()
  await checkPage(page, 'Hotels by place')
  await page.getByRole('button', { name: 'Enter an amount: Everywhere else' }).click()
  await page.getByLabel('A night, up to (EUR)').fill('120')
  await page.getByRole('button', { name: 'Save the amount' }).click()
  await page.getByRole('button', { name: 'Add a place' }).click()
  await page.getByRole('combobox', { name: 'City' }).fill('Genf')
  await page.getByRole('option', { name: /^Geneva/ }).click()
  await page.getByLabel('A night, up to (EUR)').fill('190')
  await page.getByRole('button', { name: 'Add the place' }).click()
  await confirmed(page, /^Geneva added/)
  await checkPage(page, 'Hotels by place')
}

/** Pastes a list as a spreadsheet has it, with a line that is none, and corrects it there. */
export async function pasteNights(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Paste a list' }).click()
  const rows = [
    ['Hotels 2026'],
    ['City', 'Country', 'Amount', 'Currency', 'Comment'],
    ['Genève', 'Suisse', '190,00 €', 'EUR', 'near the station'],
    ['Vienna', 'Austria', '5000', 'CZK'],
  ]
  await page.getByLabel('Your list').fill(rows.map((row) => row.join('\t')).join('\n'))
  await expect(page.getByRole('heading', { name: '1 line understood, 1 not' })).toBeVisible()
  await expect(page.getByText(/^Line 4: “5000 CZK” is an amount in another currency\./)).toBeVisible()
  await expect(page.getByText('This column is not read: Comment.')).toBeVisible()
  await checkPage(page, 'Paste a list')
  await page.getByLabel('Amount for Vienna, in EUR').fill('200')
  await page.getByRole('button', { name: 'Correct' }).click()
  await page.getByRole('button', { name: 'Add 1 place' }).click()
  await reach(page, 'Hotels by place')
  await expect(page.getByRole('row', { name: /^Vienna/ })).toContainText(/EUR.200/)
}

/** Takes the official list over, and out again. What somebody else wrote between the two stays. */
export async function tryOfficialNights({ page, ask }: Person): Promise<void> {
  await page.getByRole('button', { name: 'Official list' }).click()
  await expect(page.getByText('221 countries and 47 cities')).toBeVisible()
  await checkPage(page, 'Take over the official list')
  await page.getByRole('button', { name: 'Take over the list' }).click()
  await expect(page.getByText('The official list is taken over')).toBeVisible()
  await expect(page.getByRole('row')).toHaveCount(101)
  await page.getByLabel('Find a place').fill('Canary')
  await expect(page.getByRole('row', { name: /^Cities on the Canary Islands/ })).toContainText('42 cities')
  await page.getByRole('button', { name: 'Clear the search' }).click()
  type Places = { places: { id: string; city: string | null; amount: number }[] }
  const davos = { id: newId(), country: 'CH', city: 'Davos', cityId: null, amount: 250_00 }
  const { places } = await answerOf<Places>(ask('GET', '/api/policy/places?language=en'))
  const london = places.find(({ city }) => city === 'London')?.id ?? ''
  await answerOf(ask('POST', '/api/policy/places', davos))
  await answerOf(ask('PATCH', `/api/policy/places/${london}`, { amount: 300_00 }))
  await page.getByRole('button', { name: 'Undo' }).click()
  await confirmed(page, /^Undone\. 1 place stays as it is/)
  await expect(page.getByRole('row')).toHaveCount(5)
  await expect(page.getByRole('row', { name: /^London/ })).toContainText(/EUR.300/)
  const others = [
    { id: davos.id, expectedAmount: davos.amount },
    { id: london, expectedAmount: 300_00 },
  ]
  await answerOf(ask('POST', '/api/policy/places/remove', { places: others }))
  await page.reload()
  await expect(page.getByRole('row')).toHaveCount(3)
}

/** Says who approves for these people, who have nobody yet. */
export async function chooseManager({ page }: Person, manager: string, people: readonly string[]): Promise<void> {
  await openFromMenu(page, 'Teams')
  await checkPage(page, 'Teams')
  for (const person of people) await page.getByLabel(`Manager of ${person}`).selectOption({ label: manager })
  await page.getByRole('button', { name: /^Save (\d+ )?choices?$/ }).click()
  for (const person of people) await expect(page.getByLabel(`Manager of ${person}`)).toHaveCount(0)
  await checkPage(page, 'Teams')
}

/** Confirms the only account that waits, on the page of the administrators: no accountant can when there is one alone. */
export async function confirmAsAdministrator(
  person: Person,
  holder: string,
  button: 'Confirm the IBAN' | 'Confirm the account' = 'Confirm the IBAN',
): Promise<void> {
  const { page, password } = person
  await open(person, 'Teams')
  await page.getByRole('button', { name: 'Show the accounts that wait' }).click()
  const account = regionOf(page, `Bank account of ${holder}`)
  await account.getByRole('button', { name: button }).click()
  await proveAndPress(page, password, button)
  await expect(account).toHaveCount(0)
  await checkPage(page, 'Teams')
}

/** Types the password that a dialog asks for, and presses its button. */
export async function proveAndPress(page: Page, password: string, button: string): Promise<void> {
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Your password').fill(password)
  await dialog.getByRole('button', { name: button, exact: true }).click()
  await expect(dialog).toHaveCount(0)
}

// ---------------------------------------------------------------------------------------------------------------------
// The accountant
// ---------------------------------------------------------------------------------------------------------------------

type Account = { category: string; number: string; name: string }

/** Fills in the page "Accounting", as far as a company in France needs it. */
export async function setUpAccounting({ page }: Person, categories: readonly Account[]): Promise<void> {
  await openFromMenu(page, 'Accounting')
  await checkPage(page, 'Accounting')
  const fill = (label: string, value: string) => page.getByLabel(label, { exact: true }).fill(value)
  for (const { category, number, name } of categories) {
    await fill(`Expense account of ${category}`, number)
    await fill(`Name of the expense account of ${category}`, name)
    await fill(`VAT account of ${category}`, '44566')
  }
  await fill('Name of VAT account 44566', 'TVA déductible')
  await fill('Employees’ account', '421')
  await fill('Name of the employees’ account', 'Personnel, notes de frais')
  await fill('Journal', 'NDF')
  await fill('Name of the journal', 'Notes de frais')
  await fill('SIREN of the company', '732829320')
  await page.getByRole('button', { name: 'Save settings' }).click()
  await confirmed(page, 'Saved')
  await checkPage(page, 'Accounting')
}

const PLACE = { street: 'rue de la République', number: '12', postCode: '69002', town: 'Lyon' }

/** Enters the account that the company pays from. */
export async function enterCompanyAccount({ page, password }: Person, iban: string): Promise<void> {
  await openFromMenu(page, 'Payments')
  await checkPage(page, 'Payments')
  await page.getByRole('button', { name: 'Enter the account' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('IBAN').fill(iban)
  await dialog.getByLabel('Street').fill(PLACE.street)
  await dialog.getByLabel('House number').fill(PLACE.number)
  await dialog.getByLabel('Postcode').fill(PLACE.postCode)
  await dialog.getByLabel('Town').fill(PLACE.town)
  await proveAndPress(page, password, 'Save the account')
  await confirmed(page, 'The account is saved. Someone else has to confirm it.')
  await expect(page.getByText('The account of your company is not confirmed yet')).toBeVisible()
  await checkPage(page, 'Payments')
}

/** Answers the question whether an IBAN is right, after a call to the person. */
export async function answerIban(person: Person, holder: string, isRight: boolean): Promise<void> {
  const { page, password } = person
  await open(person, 'Payments')
  if (isRight) {
    await page.getByRole('button', { name: `Confirm the IBAN of ${holder}` }).click()
    await proveAndPress(page, password, 'Confirm the IBAN')
    return confirmed(page, 'The IBAN is confirmed.')
  }
  await page.getByRole('button', { name: `This is not right: ${holder}` }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Refuse the IBAN' }).click()
  await confirmed(page, /^The IBAN is refused/)
}

/** Corrects the VAT of an expense in the table of the review. */
export async function correctVat({ page }: Person, expense: string, vat: string): Promise<void> {
  await page.getByRole('button', { name: `VAT of ${expense}` }).click()
  await page.getByLabel(`VAT of ${expense}, in EUR`).fill(vat)
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: `VAT of ${expense}: ${vat}` })).toBeVisible()
}

/** Reviews everything that was approved. */
export async function reviewAll(person: Person): Promise<void> {
  const { page } = person
  await page.getByLabel('Select all').check()
  await page.getByRole('button', { name: 'Mark as reviewed' }).click()
  await expect(page.getByRole('heading', { name: 'Everything is reviewed' })).toBeVisible()
}

/** The rows of a table of text: the names of the columns are in the first line. */
export function rowsOf(text: string, delimiter: string): Record<string, string>[] {
  const [names = [], ...rows] = text
    .replace(/^\uFEFF/, '')
    .trim()
    .split(/\r?\n/)
    .map((line) => line.split(delimiter).map((value) => value.replace(/^"(.*)"$/, '$1')))
  return rows.map((row) => Object.fromEntries(names.map((name, index) => [name, row[index] ?? ''])))
}

/** Adds up a column in cents. The decimals follow a comma or a point. */
export const sumOf = (rows: readonly Record<string, string>[], column: string): number =>
  rows.reduce((sum, row) => sum + Math.round(Number((row[column] || '0').replace(',', '.')) * 100), 0)

// ---------------------------------------------------------------------------------------------------------------------
// The manager
// ---------------------------------------------------------------------------------------------------------------------

/** Opens what somebody sent from the queue. */
export async function openFromQueue(person: Person, name: string): Promise<void> {
  await open(person, 'Approvals')
  await person.page.getByRole('main').getByRole('link', { name, exact: true }).click()
  await reach(person.page, name)
}

/** Approves several together, from the list of what is not flagged. */
export async function approveTogether(person: Person, names: readonly string[]): Promise<void> {
  const { page } = person
  await open(person, 'Approvals')
  const list = regionOf(page, 'Nothing flagged')
  for (const name of names) await list.getByLabel(`Select ${name}`).check()
  await list.getByRole('button', { name: /^Approve/ }).click()
  await confirmed(page, /in total/)
}

// ---------------------------------------------------------------------------------------------------------------------
// The employee
// ---------------------------------------------------------------------------------------------------------------------

/** Enters the account that a person is paid to, for the first time or in place of another. */
export async function enterBankAccount({ page, password }: Person, iban: string): Promise<void> {
  await openFromMenu(page, 'Account')
  const part = regionOf(page, 'Bank account')
  const change = part.getByRole('button', { name: 'Change the account' })
  await expect(change.or(part.getByLabel('IBAN'))).toBeVisible()
  if (await change.isVisible()) await change.click()
  await part.getByLabel('IBAN').fill(iban)
  await part.getByLabel('Street').fill(PLACE.street)
  await part.getByLabel('Number').fill(PLACE.number)
  await part.getByLabel('Postcode').fill(PLACE.postCode)
  await part.getByLabel('Town').fill(PLACE.town)
  await part.getByRole('button', { name: 'Save the account' }).click()
  await proveAndPress(page, password, 'Save the account')
  await expect(part.getByText('Waits for confirmation')).toBeVisible()
  await checkPage(page, 'Account')
}

/** Starts an expense from the photo of a receipt, and waits until it is read, or until the page says why it is not. */
export async function addReceipt(browser: Browser, person: Person, receipt: ReceiptName): Promise<void> {
  const { page } = person
  await openFromMenu(page, 'New expense')
  await expect(page.getByRole('button', { name: 'Choose a file' })).toBeVisible()
  const picture = await pictureOf(browser, receipt)
  await page.locator('input[type=file]').first().setInputFiles(picture)
  const isRead = 'read' in RECEIPTS[receipt] && !('is_receipt' in RECEIPTS[receipt].read)
  const says = isRead ? 'The receipt is read and the fields are filled in.' : 'This does not look like a receipt'
  await expect(page.getByText(says)).toBeVisible({ timeout: 30_000 })
}

/** Leaves the expense on screen for another day, once it is saved. */
export async function saveForLater({ page }: Person): Promise<void> {
  await page.getByRole('button', { name: 'Save for later' }).click()
  await reach(page, 'My expenses')
}

/** Sends the expense on screen on its own, and reads who will look at it. */
export async function sendAlone({ page }: Person, approver: string): Promise<void> {
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Expense sent' })).toBeVisible()
  await expect(page.getByRole('main')).toContainText(`${approver} will look at it.`)
}

/** Puts expenses that are not sent in a new report, and opens it. */
export async function putInReport(person: Person, expenses: readonly string[], report: string): Promise<void> {
  const { page } = person
  await open(person, 'My expenses')
  for (const name of expenses) await page.getByLabel(`Select ${name}`).check()
  await page.getByRole('button', { name: 'Put in a report' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Name of the new report').fill(report)
  await dialog.getByRole('button', { name: 'Create report' }).click()
  await page.getByRole('link', { name: report, exact: true }).click()
  await reach(page, report)
}

/** Enters a trip by car, with a vehicle that is new. */
export async function enterTrip({ page }: Person, trip: { from: string; to: string; km: string }): Promise<void> {
  await openFromMenu(page, 'Mileage')
  await checkPage(page, 'Trip by car')
  await page.getByLabel('From', { exact: true }).fill(trip.from)
  await page.getByLabel('To', { exact: true }).fill(trip.to)
  await page.getByLabel('Distance, in km').fill(trip.km)
  await page.getByRole('button', { name: 'Add a vehicle' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Class').selectOption({ label: '5 CV' })
  await dialog.getByLabel('Name', { exact: true }).fill('Blue estate car')
  await dialog.getByLabel('Registration number').fill('AB-123-CD')
  await dialog.getByRole('button', { name: 'Save the vehicle' }).click()
  await expect(dialog).toHaveCount(0)
}

/** Types a part of an address in a field of a trip, and chooses the one that is proposed, with the keyboard. */
export async function chooseAddress(
  { page }: Person,
  field: 'From' | 'To',
  typed: string,
  name: string,
): Promise<void> {
  const input = page.getByRole('combobox', { name: field, exact: true })
  await input.fill(typed)
  await expect(page.getByRole('listbox', { name: 'Addresses' }).getByRole('option')).toContainText([name])
  await input.press('ArrowDown')
  await input.press('Enter')
  await expect(input).toHaveValue(new RegExp(name))
}
