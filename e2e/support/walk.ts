import type { Page } from '@playwright/test'
import type { Role } from '../../packages/core/src/index.ts'
import { reach } from './pages.ts'
import type { Person } from './people.ts'
import { expect, whereIs } from './test.ts'

// Walks through the app from page to page, as somebody does who presses everything once.

type Entry = { name: string; heading: string; path: string; roles: readonly Role[] }

/** Whether somebody with these roles sees an entry of the menu. */
export const isFor = (entry: Entry, roles: readonly Role[]) => entry.roles.some((role) => roles.includes(role))

/** Every entry of the menu in its order, the page that it opens, and the roles that see it. */
export const MENU: readonly Entry[] = [
  { name: 'Approvals', heading: 'Approvals', path: '/approvals', roles: ['manager'] },
  { name: 'Review', heading: 'Review', path: '/review', roles: ['accountant'] },
  { name: 'Exports', heading: 'Exports', path: '/exports', roles: ['accountant'] },
  { name: 'Payments', heading: 'Payments', path: '/payments', roles: ['accountant'] },
  { name: 'Members', heading: 'Members', path: '/members', roles: ['admin'] },
  { name: 'Teams', heading: 'Teams', path: '/settings/people', roles: ['admin'] },
  { name: 'Categories', heading: 'Categories', path: '/settings/categories', roles: ['admin', 'accountant'] },
  {
    ...{ name: 'Policy and rules', heading: 'Policy and rules', path: '/settings/rules' },
    roles: ['admin', 'accountant'],
  },
  { name: 'Accounting', heading: 'Accounting', path: '/settings/accounting', roles: ['admin', 'accountant'] },
  {
    ...{ name: 'Mileage rates', heading: 'Mileage rates', path: '/settings/mileage' },
    roles: ['admin', 'accountant', 'manager'],
  },
  { name: 'Receipt reading', heading: 'Receipt reading', path: '/settings/reading', roles: ['admin', 'accountant'] },
  { name: 'Look', heading: 'Look', path: '/settings/look', roles: ['admin'] },
  { name: 'Company', heading: 'Company', path: '/settings/company', roles: ['admin'] },
  { name: 'Single sign-on', heading: 'Single sign-on', path: '/settings/sso', roles: ['admin'] },
  { name: 'Activity', heading: 'Activity', path: '/activity', roles: ['admin', 'accountant'] },
  {
    ...{ name: 'My expenses', heading: 'My expenses', path: '/' },
    roles: ['admin', 'accountant', 'manager', 'employee'],
  },
  {
    ...{ name: 'New expense', heading: 'New expense', path: '/expenses/new' },
    roles: ['admin', 'accountant', 'manager', 'employee'],
  },
  // The form is named after the vehicle that it starts with.
  {
    ...{ name: 'Mileage', heading: 'Trip by car', path: '/mileage/new' },
    roles: ['admin', 'accountant', 'manager', 'employee'],
  },
  {
    ...{ name: 'Expense policy', heading: 'Expense policy', path: '/policy' },
    roles: ['admin', 'accountant', 'manager', 'employee'],
  },
  {
    ...{ name: 'Account', heading: 'Account', path: '/account' },
    roles: ['admin', 'accountant', 'manager', 'employee'],
  },
]

/** What a page says when there is nothing behind an address for whoever opens it. */
const DEAD_ENDS = [
  'This page does not exist',
  'This page is not open to you',
  'There is nothing to show here',
  'This trip is not there',
  'Your roles do not allow this.',
]

/** Waits until a page has its content. */
async function hasOpened(page: Page): Promise<void> {
  await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.getByRole('main').getByText('Loading', { exact: true })).toHaveCount(0)
}

/** The links of the page itself that stay in the app. */
export const linksOf = (page: Page): Promise<string[]> =>
  page
    .getByRole('main')
    .locator('a[href^="/"]')
    .evaluateAll((links) => links.map((link) => link.getAttribute('href') ?? ''))

/** Opens each page of the menu, one after the other, and gives the links that they hold, each with a page that has it. */
export async function walkMenu({ page }: Person, roles: readonly Role[]): Promise<Map<string, string>> {
  const mine = MENU.filter((entry) => isFor(entry, roles))
  const menu = page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link')
  await page.goto('/')
  await reach(page, 'My expenses')
  const names = (await menu.allInnerTexts()).map((name) => name.split('\n')[0])
  expect(names, 'the entries of the menu').toEqual(mine.map(({ name }) => name))

  const found = new Map<string, string>()
  for (const [index, { heading, path }] of mine.entries()) {
    await menu.nth(index).click()
    await reach(page, heading)
    expect(new URL(page.url()).pathname).toBe(path)
    await hasOpened(page)
    for (const link of await linksOf(page)) if (!found.has(link)) found.set(link, path)
  }
  return found
}

/** The licences of others: a file that the build writes, and no page of the app. */
const NOTICES = '/THIRD-PARTY-NOTICES.txt'

/** Opens an address and refuses a dead end. The part that the address names after the hash has to be there. */
export async function leadsSomewhere(page: Page, address: string, from: string): Promise<void> {
  const answer = await page.goto(address)
  if (address === NOTICES) {
    expect(answer?.headers()['content-type'], `${address}, a link of ${from}`).toContain('text/plain')
    await expect(page.locator('body')).toContainText('The Gabarito Project Authors')
    return
  }
  await hasOpened(page)
  const text = await page.getByRole('main').innerText()
  const isDead = DEAD_ENDS.some((words) => text.includes(words))
  expect(isDead, `${address}, a link of ${from}, leads to ${await whereIs(page)}`).toBe(false)
  const part = new URL(page.url()).hash
  if (/^#[a-z-]+$/.test(part)) await expect(page.locator(part), `${address}, a link of ${from}`).toBeVisible()
}
