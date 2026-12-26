import type { Page, Request } from '@playwright/test'
import { createDb } from '../../apps/api/src/db/client.ts'
import { seedReport } from '../../apps/api/test/support/expenses.ts'
import { seedMember, seedPerson } from '../../apps/api/test/support/identity.ts'
import { sharedEnvironment } from './environment.ts'
import { openFromMenu } from './pages.ts'

/** How many reports of ten expenses are in each state: 5,000 expenses, of which most are paid. */
const REPORTS = { draft: 20, submitted: 60, approved: 60, reviewed: 30, exported: 30, reimbursed: 300 } as const
const EXPENSES_IN_EACH = 10

/** Gives a company in Switzerland 49 people more, and 5,000 expenses of all of them, `first` included. */
export async function fillCompany(
  companyId: string,
  { first, categoryId }: { first: string; categoryId: string },
): Promise<void> {
  const db = createDb(sharedEnvironment().installations.expenses.superuserUrl)
  try {
    const people = [first]
    for (let number = 2; number <= 50; number++) {
      const { id } = await seedPerson(db, { email: `person-${number}@crowd.test`, name: `Person ${number}` })
      await seedMember(db, companyId, id, number <= 5 ? ['employee', 'manager'] : ['employee'])
      people.push(id)
    }
    const states = (Object.keys(REPORTS) as (keyof typeof REPORTS)[]).flatMap((state) =>
      Array.from({ length: REPORTS[state] }, () => state),
    )
    const expenses = Array.from({ length: EXPENSES_IN_EACH }, (_, at) => ({
      ...{ categoryId, merchant: `Shop ${at}`, amount: 1_000 + at },
    }))
    const next = states.entries()
    const work = async () => {
      for (const [turn, state] of next) {
        await seedReport(db, companyId, people[turn % people.length] ?? first, { state, expenses })
      }
    }
    await Promise.all(Array.from({ length: 8 }, work))
  } finally {
    await db.$client.end()
  }
}

/**
 * How long a page of the menu takes until it shows what it holds and every answer that it asked for is there, in
 * milliseconds.
 */
export async function timeOf(page: Page, { name, heading }: { name: string; heading: string }): Promise<number> {
  const waiting = new Set<Request>()
  const begin = (request: Request) => waiting.add(request)
  const end = (request: Request) => waiting.delete(request)
  page.on('request', begin).on('requestfinished', end).on('requestfailed', end)
  const start = performance.now()
  await openFromMenu(page, name)
  await page.waitForFunction((title) => {
    const main = document.querySelector('main')
    return main?.querySelector('h1')?.textContent === title && !main.querySelector('[class*=skeleton],[class*=spinner]')
  }, heading)
  while (waiting.size > 0) await page.waitForTimeout(5)
  const time = performance.now() - start
  page.off('request', begin).off('requestfinished', end).off('requestfailed', end)
  return Math.round(time)
}
