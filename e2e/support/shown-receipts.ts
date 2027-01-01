import type { Browser } from '@playwright/test'
import { daysAgo, printed, sure, unsure } from './receipts.ts'

// The receipts of the pictures of the documentation. The shops, the places and the amounts are invented. Each lies on a
// table of its own colour, by which the stand-in for the provider knows which one it is asked to read.

/** What is on one line of a receipt: words on the left, an amount on the right. */
type Row = readonly [words: string, amount: string]

type ShownReceipt = {
  /** The colour of the table. */
  stripe: `#${string}`
  shop: string
  under: readonly string[]
  rows: readonly Row[]
  total: Row
  taxes: readonly Row[]
  /** What the provider answers, in place of the fields of `NOTHING_READ`. */
  read: Record<string, unknown>
}

type Purchase = {
  merchant: string
  latin?: string
  day: string
  total: string
  taxes: readonly { label: string; rate: string; amount: string }[]
  kind: string
  isTotalDoubted?: boolean
  stay?: { city: string; nights: number }
}

const read = (country: string, currency: string, language: string, purchase: Purchase) => ({
  country: sure(country),
  currency: sure(currency),
  language,
  merchant: sure(purchase.merchant),
  merchant_latin: purchase.latin ?? null,
  date: sure(purchase.day),
  total: purchase.isTotalDoubted ? unsure(purchase.total) : sure(purchase.total),
  taxes: sure(purchase.taxes),
  kind: sure(purchase.kind),
  ...(purchase.stay && { stay: { ...purchase.stay, certain: true } }),
})

const german = (purchase: Purchase) => read('DE', 'EUR', 'de', purchase)
const vat = (rate: string, amount: string) => ({ label: 'MwSt.', rate, amount })
const dotted = (day: string) => day.split('-').reverse().join('.')

export const SHOWN_RECEIPTS = {
  /** 53.50 at 7% is 3.50 of VAT, and 11.90 at 19% is 1.90. */
  badger: {
    stripe: '#b98d6b',
    shop: 'Wirtshaus Blauer Dachs',
    under: ['Lindenstieg 14, 20095 Hamburg', `${dotted(daysAgo(4))}   20:47   Tisch 6`],
    rows: [
      ['2 x Kürbissuppe', '15,00 A'],
      ['1 x Käsespätzle', '17,50 A'],
      ['1 x Zanderfilet', '21,00 A'],
      ['2 x Apfelschorle', '7,60 B'],
      ['2 x Espresso', '4,30 B'],
    ],
    total: ['Summe EUR', '65,40'],
    taxes: [
      ['A   MwSt. 7 %', '3,50'],
      ['B   MwSt. 19 %', '1,90'],
    ],
    read: german({
      merchant: 'Wirtshaus Blauer Dachs',
      day: daysAgo(4),
      total: '65.40',
      taxes: [vat('7', '3.50'), vat('19', '1.90')],
      kind: 'meal',
    }),
  },
  /** 48.15 at 7% is 3.15 of VAT. */
  hedgehog: {
    stripe: '#7f9488',
    shop: 'Trattoria Riccio Verde',
    under: ['Speicherhof 3, 20457 Hamburg', `${dotted(daysAgo(3))}   13:12   Tisch 11`],
    rows: [
      ['1 x Ribollita', '11,40'],
      ['1 x Tagliatelle', '16,25'],
      ['1 x Risotto', '20,50'],
    ],
    total: ['Summe EUR', '48,15'],
    taxes: [['MwSt. 7 %', '3,15']],
    read: german({
      merchant: 'Trattoria Riccio Verde',
      day: daysAgo(3),
      total: '48.15',
      taxes: [vat('7', '3.15')],
      kind: 'meal',
    }),
  },
  /** 59.50 at 19% is 9.50 of VAT. */
  fuel: {
    stripe: '#8a8fa3',
    shop: 'Tankstelle Nordwind',
    under: ['Deichallee 77, 21107 Hamburg', `${dotted(daysAgo(5))}   07:25   Säule 4`],
    rows: [['Diesel, 35,00 l', '59,50']],
    total: ['Summe EUR', '59,50'],
    taxes: [['MwSt. 19 %', '9,50']],
    read: german({
      merchant: 'Tankstelle Nordwind',
      day: daysAgo(5),
      total: '59.50',
      taxes: [vat('19', '9.50')],
      kind: 'fuel',
    }),
  },
  /** 58.85 at 7% is 3.85 of VAT. */
  train: {
    stripe: '#9a7f86',
    shop: 'Nordlinie Bahn',
    under: ['Online-Ticket', dotted(daysAgo(16))],
    rows: [['Hamburg – Berlin, 2. Klasse', '58,85']],
    total: ['Summe EUR', '58,85'],
    taxes: [['MwSt. 7 %', '3,85']],
    read: german({
      merchant: 'Nordlinie Bahn',
      day: daysAgo(16),
      total: '58.85',
      taxes: [vat('7', '3.85')],
      kind: 'train',
    }),
  },
  /** 42.84 at 19% is 6.84 of VAT. */
  paper: {
    stripe: '#6f8796',
    shop: 'Papierhaus Lorenzen',
    under: ['Mühlengasse 8, 22765 Hamburg', `${dotted(daysAgo(15))}   10:04`],
    rows: [
      ['3 x Skizzenbuch A4', '29,70'],
      ['2 x Fineliner-Set', '13,14'],
    ],
    total: ['Summe EUR', '42,84'],
    taxes: [['MwSt. 19 %', '6,84']],
    read: german({
      merchant: 'Papierhaus Lorenzen',
      day: daysAgo(15),
      total: '42.84',
      taxes: [vat('19', '6.84')],
      kind: 'office',
    }),
  },
  /** 35.70 at 19% is 5.70 of VAT. */
  software: {
    stripe: '#a89f7a',
    shop: 'Skizzenwerk',
    under: ['Rechnung 20418', dotted(daysAgo(6))],
    rows: [['Team-Lizenz, 1 Monat', '35,70']],
    total: ['Gesamt EUR', '35,70'],
    taxes: [['MwSt. 19 %', '5,70']],
    read: german({
      merchant: 'Skizzenwerk',
      day: daysAgo(6),
      total: '35.70',
      taxes: [vat('19', '5.70')],
      kind: 'software',
    }),
  },
  /** 11.90 at 19% is 1.90 of VAT. */
  parking: {
    stripe: '#777d72',
    shop: 'Parkhaus Am Kontor',
    under: ['Hamburg', `${dotted(daysAgo(11))}   18:31`],
    rows: [['Parkzeit 4 Std.', '11,90']],
    total: ['Summe EUR', '11,90'],
    taxes: [['MwSt. 19 %', '1,90']],
    read: german({
      merchant: 'Parkhaus Am Kontor',
      day: daysAgo(11),
      total: '11.90',
      taxes: [vat('19', '1.90')],
      kind: 'parking',
    }),
  },
  /** 1,250.00 with 25% is 250.00 of tax. */
  hotel: {
    stripe: '#5f7c8a',
    shop: 'Hotel Grå Hejre',
    under: ['Kanalgade 21, 1434 København', dotted(daysAgo(8))],
    rows: [['1 nat, enkeltværelse', '1.250,00']],
    total: ['I alt DKK', '1.250,00'],
    taxes: [['Moms 25 %', '250,00']],
    read: read('DK', 'DKK', 'da', {
      merchant: 'Hotel Grå Hejre',
      day: daysAgo(8),
      total: '1250.00',
      taxes: [{ label: 'Moms', rate: '25', amount: '250.00' }],
      kind: 'hotel',
    }),
  },
  /** 185.00 with 25% is 37.00 of tax. */
  gulls: {
    stripe: '#94a7b5',
    shop: 'Café Tre Måger',
    under: ['Havnepladsen 2, 1434 København', `${dotted(daysAgo(8))}   12:38`],
    rows: [
      ['2 x Smørrebrød', '139,00'],
      ['1 x Kaffe', '46,00'],
    ],
    total: ['I alt DKK', '185,00'],
    taxes: [['Moms 25 %', '37,00']],
    read: read('DK', 'DKK', 'da', {
      merchant: 'Café Tre Måger',
      day: daysAgo(8),
      total: '185.00',
      taxes: [{ label: 'Moms', rate: '25', amount: '37.00' }],
      kind: 'meal',
    }),
  },
  /** 22.60 at 13% is 2.60 of tax. */
  lisbon: {
    stripe: '#c2a28c',
    shop: 'Pastelaria Três Gaivotas',
    under: ['Rua do Farol 40, 1100 Lisboa', `${printed(daysAgo(7))}   09:15`],
    rows: [
      ['4 x Pastel de nata', '6,80'],
      ['2 x Tosta mista', '10,20'],
      ['2 x Galão', '5,60'],
    ],
    total: ['Total EUR', '22,60'],
    taxes: [['IVA 13 %', '2,60']],
    read: read('PT', 'EUR', 'pt', {
      merchant: 'Pastelaria Três Gaivotas',
      day: daysAgo(7),
      total: '22.60',
      taxes: [{ label: 'IVA', rate: '13', amount: '2.60' }],
      kind: 'meal',
    }),
  },
  /** Three nights at 144.00 are 432.00. At 6% that is 24.45 of tax. */
  lighthouse: {
    stripe: '#7d6f9a',
    shop: 'Hotel Farol Azul',
    under: ['Rua das Andorinhas 12, 1100 Lisboa', `${printed(daysAgo(9))} a ${printed(daysAgo(6))}`],
    rows: [['3 noites x 144,00', '432,00']],
    total: ['Total EUR', '432,00'],
    taxes: [['IVA 6 %', '24,45']],
    read: read('PT', 'EUR', 'pt', {
      merchant: 'Hotel Farol Azul',
      day: daysAgo(6),
      total: '432.00',
      taxes: [{ label: 'IVA', rate: '6', amount: '24.45' }],
      kind: 'hotel',
      stay: { city: 'Lisbon, PT', nights: 3 },
    }),
  },
  /** 1,980 at 10% is 180 of tax. */
  osaka: {
    stripe: '#6d6470',
    shop: 'うみねこ食堂',
    under: ['大阪市北区みなと町2-5', daysAgo(5).replaceAll('-', '/')],
    rows: [
      ['焼き魚定食', '¥1,540'],
      ['緑茶', '¥440'],
    ],
    total: ['合計', '¥1,980'],
    taxes: [['消費税 10%', '¥180']],
    read: read('JP', 'JPY', 'ja', {
      merchant: 'うみねこ食堂',
      latin: 'Umineko Shokudo',
      day: daysAgo(5),
      total: '1980',
      taxes: [{ label: '消費税', rate: '10', amount: '180' }],
      kind: 'meal',
    }),
  },
  /** 27.00 with 8.1% is 2.02 of tax. Its total is hard to read. */
  boat: {
    stripe: '#a3b18a',
    shop: 'Café Rotes Boot',
    under: ['Seestrasse 9, 8002 Zürich', `${dotted(daysAgo(10))}   15:20`],
    rows: [
      ['2 x Birchermüesli', '18,00'],
      ['2 x Kaffee', '9,00'],
    ],
    total: ['Total CHF', '27.00'],
    taxes: [['MWST 8.1 %', '2.02']],
    read: read('CH', 'CHF', 'de', {
      merchant: 'Café Rotes Boot',
      day: daysAgo(10),
      total: '27.00',
      taxes: [{ label: 'MWST', rate: '8.1', amount: '2.02' }],
      kind: 'meal',
      isTotalDoubted: true,
    }),
  },
} as const satisfies Record<string, ShownReceipt>

export type ShownReceiptName = keyof typeof SHOWN_RECEIPTS

/** Draws a receipt as somebody photographs it: on a table, not quite straight. */
export async function photoOf(browser: Browser, name: ShownReceiptName) {
  const { stripe, shop, under, rows, total, taxes }: ShownReceipt = SHOWN_RECEIPTS[name]
  const line = ([words, amount]: Row) => `<p><span>${words}</span><span>${amount}</span></p>`
  const page = await browser.newPage({ viewport: { width: 760, height: 900 }, deviceScaleFactor: 2 })
  try {
    await page.setContent(`
      <style>
        body { margin: 0; height: 100vh; display: grid; place-items: center; background: ${stripe} }
        main {
          box-sizing: border-box; width: 600px; padding: 56px 48px; rotate: -1.2deg; color: #2b2a28;
          font: 24px/1.5 'Courier New', monospace;
          background: #fbfaf5; box-shadow: 0 10px 14px rgb(0 0 0 / 25%);
        }
        h1 { margin: 0 0 8px; font: 700 34px/1.2 Georgia, serif; text-align: center }
        header p { justify-content: center; margin: 0; font-size: 20px; white-space: pre }
        section { margin-top: 28px; padding-top: 20px; border-top: 2px dashed #a9a59b }
        p { display: flex; justify-content: space-between; margin: 6px 0 }
        .total { font-size: 34px; font-weight: 700 }
      </style>
      <main>
        <header><h1>${shop}</h1>${under.map((words) => `<p>${words}</p>`).join('')}</header>
        <section>${rows.map(line).join('')}</section>
        <section><div class="total">${line(total)}</div></section>
        <section>${taxes.map(line).join('')}</section>
      </main>`)
    return { name: `${name}.png`, mimeType: 'image/png', buffer: await page.screenshot() }
  } finally {
    await page.close()
  }
}
