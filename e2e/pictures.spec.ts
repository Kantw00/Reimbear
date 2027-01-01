import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { framedPng } from '../apps/api/test/support/framed-png.ts'
import { chooseAddress, openFromQueue, saveForLater } from './support/expenses.ts'
import { PLACES } from './support/maps.ts'
import { openFromMenu, settle } from './support/pages.ts'
import { daysAgo } from './support/receipts.ts'
import {
  approveAll,
  closeTheBooks,
  drive,
  foundStudio,
  giveCar,
  measureTrips,
  photograph,
  send,
  sendBack,
  sendReport,
  writePolicy,
} from './support/studio.ts'
import { expect, test } from './support/test.ts'

// Takes the pictures of the README. Everything on them is invented, and comes from the real application.

const FOLDER = join(import.meta.dirname, '..', 'docs', 'images')
/** What the page of the repository loads at once stays light. */
const MOST_BYTES = 300_000
const DESKTOP = { width: 1200, height: 1600 }
/** The lists with many columns cut no words from this width on. */
const WIDE = { width: 1440, height: 1600 }
const PHONE = { width: 390, height: 844 }
const MARGIN = 16

/**
 * Takes a picture of a page from its top to the end of `last`. The window is taller than the picture, so that no bar at
 * its lower edge covers anything. `only` leaves out what is beside it.
 */
async function picture(
  page: Page,
  name: string,
  {
    size = DESKTOP,
    last,
    margin = MARGIN,
    only,
  }: { size?: { width: number; height: number }; last?: Locator; margin?: number; only?: Locator },
): Promise<void> {
  await page.setViewportSize(size)
  // A message that confirms something leaves by itself after some seconds.
  const messages = page.getByRole('region', { name: 'Notifications' }).getByRole('button', { name: 'Dismiss' })
  await expect(messages).toHaveCount(0)
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    scrollTo(0, 0)
  })
  await page.mouse.move(0, 0)
  await settle(page)
  await expect(page.locator('[class*=skeleton],[class*=spinner]')).toHaveCount(0)

  const end = await last?.boundingBox()
  const bottom = end ? end.y + end.height + margin : size.height
  const part = (await only?.boundingBox()) ?? { x: 0, y: 0, width: size.width }
  // Without the lines around a part.
  const inset = only ? 2 : 0
  const [x, y] = [part.x + inset, part.y + inset]
  const clip = { x, y, width: part.width - 2 * inset, height: bottom - y }
  const file = await framedPng(await page.screenshot({ clip }))
  expect(file.byteLength, `the bytes of ${name}`).toBeLessThan(MOST_BYTES)
  await mkdir(FOLDER, { recursive: true })
  await writeFile(join(FOLDER, `${name}.png`), file)
}

test('takes the pictures of the README', async ({ browser }) => {
  const { clara, jonas, nadia, mara, tomas, priya } = await foundStudio(browser)

  // Paid back, or about to be.
  for (const receipt of ['train', 'paper'] as const) {
    await photograph(browser, mara, receipt)
    await send(mara)
  }
  await approveAll(jonas)
  await closeTheBooks(nadia)

  // Sent back to Mara.
  await photograph(browser, mara, 'parking')
  await send(mara)
  await sendBack(jonas, 'Which client was this for?')

  // For accounting.
  for (const receipt of ['hotel', 'gulls'] as const) {
    await photograph(browser, mara, receipt)
    await saveForLater(mara)
  }
  await sendReport(mara, 'Design week in Copenhagen', {
    expenses: ['Hotel Grå Hejre', 'Café Tre Måger'],
    aboveLimit: 'Hotel Grå Hejre',
    reason: 'Every hotel near the fair was full.',
  })
  await photograph(browser, tomas, 'lisbon')
  await send(tomas)
  await photograph(browser, priya, 'software')
  await send(priya)
  await drive(priya, { from: 'Hamburg', to: 'Lübeck', km: 68, day: daysAgo(9) })
  await approveAll(jonas)
  const review = nadia.page
  await review.goto('/review')
  await review.getByLabel('Select Design week in Copenhagen').check()
  await picture(review, 'review', {
    ...{ size: WIDE, only: review.getByRole('main') },
    last: review.getByRole('button', { name: 'Mark as reviewed' }),
  })

  // For the manager: the amount is not the one on the receipt.
  await photograph(browser, mara, 'osaka')
  await send(mara)
  await photograph(browser, tomas, 'hedgehog')
  await tomas.page.getByLabel('Amount', { exact: true }).fill('53.00')
  await send(tomas)
  await openFromQueue(jonas, 'Trattoria Riccio Verde')
  await picture(jonas.page, 'approval', {
    only: jonas.page.getByRole('main'),
    last: jonas.page.getByRole('button', { name: 'Refuse' }),
  })

  // Not sent yet.
  await photograph(browser, mara, 'fuel')
  await saveForLater(mara)
  await photograph(browser, mara, 'boat')
  await saveForLater(mara)
  await photograph(browser, mara, 'badger')
  await picture(mara.page, 'expense', { last: mara.page.getByLabel('Category') })
  await picture(mara.page, 'phone-expense', { size: PHONE })
  await mara.page.setViewportSize(DESKTOP)
  await saveForLater(mara)
  await openFromMenu(mara.page, 'My expenses')
  await picture(mara.page, 'my-expenses', {
    ...{ size: WIDE, only: mara.page.getByRole('main') },
    last: mara.page.getByRole('main').getByRole('listitem').last(),
  })
  await picture(mara.page, 'phone-my-expenses', { size: PHONE })

  // Two addresses, and the kilometres come by themselves.
  await measureTrips(clara)
  await giveCar(mara, daysAgo(0))
  await mara.page.setViewportSize(DESKTOP)
  await openFromMenu(mara.page, 'Mileage')
  await chooseAddress(mara, 'From', 'rathausmarkt', PLACES.hamburg.street)
  await chooseAddress(mara, 'To', 'breite', PLACES.luebeck.street)
  await mara.page.getByLabel('There and back').check()
  await mara.page.getByLabel('Reason for the trip').fill('Opening of the exhibition')
  await expect(mara.page.getByLabel('Distance, in km')).toHaveValue('135.2')
  await picture(mara.page, 'trip', { last: mara.page.getByRole('button', { name: 'Send', exact: true }) })

  // What a trip may cost, read before anything is bought. The policy comes last: no expense above is judged by it.
  await writePolicy(clara)
  const policy = mara.page
  await openFromMenu(policy, 'Expense policy')
  await policy.getByLabel('Where are you going?').fill('Tokyo')
  await policy.getByRole('option', { name: /^Tokyo/ }).click()
  await policy.getByLabel('When do you leave?').fill(daysAgo(-75))
  const slip = policy.getByRole('article', { name: 'Your slip for Tokyo' })
  await expect(slip).toContainText('Book by')
  // The next line begins 8 pixels below.
  await picture(policy, 'policy', { last: policy.getByText(/^Above these amounts/), margin: 8 })

  // For the manager: three nights above the limit of the city, and why.
  // His page was opened before there was a policy.
  await tomas.page.goto('/')
  await photograph(browser, tomas, 'lighthouse')
  await tomas.page
    .getByLabel('Why did it cost more?')
    .fill('The client moved the workshop into the week of the book fair. This was the cheapest room left.')
  await send(tomas)
  await openFromQueue(jonas, 'Hotel Farol Azul')
  await picture(jonas.page, 'policy-approval', {
    only: jonas.page.getByRole('main'),
    last: jonas.page.getByRole('button', { name: 'Refuse' }),
  })
})
