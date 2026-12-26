import type { Browser } from '@playwright/test'

// The receipts of the tests. Each is drawn in the browser as a photo would show it, and has a stripe of its own colour
// at the top, by which the stand-in for the provider knows which one it is asked to read.

const DAY_MS = 86_400_000

/** A day before today, as people count in Paris, where the company of the tests is: `2026-12-24`. */
export function daysAgo(days: number): string {
  return new Date(Date.now() - days * DAY_MS).toLocaleDateString('en-CA', { timeZone: 'Europe/Paris' })
}

/** As it is printed in France: `24/12/2026`. */
export const printed = (day: string) => day.split('-').reverse().join('/')

/** When every purchase of the tests was made. The rules of a new company call nothing late before weeks have passed. */
export const SPENT_ON = daysAgo(2)

type Receipt = {
  stripe: `#${string}`
  /** What is printed, from the top to the bottom. */
  lines: readonly string[]
  /** What the provider answers, in place of the fields of `NOTHING_READ`. */
  read: Record<string, unknown>
}

export const sure = <T>(value: T) => ({ value, certain: true })
export const unsure = <T>(value: T) => ({ value, certain: false })

const FRENCH = { country: sure('FR'), currency: sure('EUR'), language: 'fr', date: sure(SPENT_ON) }

export const RECEIPTS = {
  /** Everything on it is clear. 44.00 at 10%: 44.00 x 10 / 110 = 4.00 of VAT. */
  lunch: {
    stripe: '#d00000',
    lines: ['Café du Port', '12 quai Saint-Antoine, 69002 Lyon', printed(SPENT_ON), 'TVA 10% 4,00', 'Total 44,00 €'],
    read: {
      ...FRENCH,
      merchant: sure('Café du Port'),
      total: sure('44.00'),
      taxes: sure([{ label: 'TVA', rate: '10', amount: '4.00' }]),
      kind: sure('meal'),
    },
  },
  /** Its amount is hard to read. 27.50 at 10%: 2.50 of VAT. */
  taxi: {
    stripe: '#00a000',
    lines: ['Taxi Lumière', 'Lyon', printed(SPENT_ON), 'TVA 10% 2,50', 'Total 27,50 €'],
    read: {
      ...FRENCH,
      merchant: sure('Taxi Lumière'),
      total: unsure('27.50'),
      taxes: sure([{ label: 'TVA', rate: '10', amount: '2.50' }]),
      kind: sure('taxi'),
    },
  },
  /** The provider says that it is no receipt, so the person types it. 132.00 at 10%: 12.00 of VAT. */
  hotel: {
    stripe: '#0000d0',
    lines: ['H t l B ll c r', printed(SPENT_ON), '132,00 €'],
    read: { is_receipt: false },
  },
  /** From Osaka. 4,830 at 10%: 439 of consumption tax, which stays in the cost. */
  osaka: {
    stripe: '#d0d000',
    lines: [
      'たこ焼き 道頓堀',
      '大阪市中央区道頓堀1-7',
      SPENT_ON.replaceAll('-', '/'),
      '消費税 10% ¥439',
      '合計 ¥4,830',
    ],
    read: {
      country: sure('JP'),
      merchant: sure('たこ焼き 道頓堀'),
      merchant_latin: 'Takoyaki Dotonbori',
      date: sure(SPENT_ON),
      currency: sure('JPY'),
      total: sure('4830'),
      taxes: sure([{ label: '消費税', rate: '10', amount: '439' }]),
      kind: sure('meal'),
      language: 'ja',
    },
  },
} as const satisfies Record<string, Receipt>

export type ReceiptName = keyof typeof RECEIPTS

/** Every field that the provider answers with, for the ones that a receipt does not give. */
export const NOTHING_READ = {
  is_receipt: true,
  country: unsure(null),
  merchant: unsure(null),
  merchant_latin: null,
  date_printed: null,
  date: unsure(null),
  month_day: null,
  currency: unsure(null),
  total: unsure(null),
  taxes: sure([]),
  tip: sure('0'),
  kind: unsure(null),
  language: null,
}

/** What a yen is worth in the tests: 161 for a euro, so that the receipt from Osaka comes to 30.00. */
export const YEN_PER_EURO = '161'

/** Draws a receipt, as the file that a person chooses. */
export async function pictureOf(browser: Browser, name: ReceiptName) {
  const { stripe, lines } = RECEIPTS[name]
  const page = await browser.newPage({ viewport: { width: 600, height: 900 } })
  try {
    await page.setContent(`
      <body style="margin:0; font:26px sans-serif; background:#fff">
        <div style="height:60px; background:${stripe}"></div>
        ${lines.map((line) => `<p style="margin:40px">${line}</p>`).join('')}
      </body>`)
    return { name: `${name}.png`, mimeType: 'image/png', buffer: await page.screenshot() }
  } finally {
    await page.close()
  }
}
