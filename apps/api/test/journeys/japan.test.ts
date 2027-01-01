import { parseAmount } from '@reimbear/core'
import { eq } from 'drizzle-orm'
import { expect, test } from 'vitest'
import { receipt } from '../../src/db/expense-schema.ts'
import { cellsOf, journeyIn } from '../support/journey.ts'

test('a company in Tokyo goes from its setup to "paid", without decimals and with two rates on one receipt', {
  timeout: 60_000,
}, async () => {
  const company = await journeyIn({
    ...{ country: 'JP', currency: 'JPY', timeZone: 'Asia/Tokyo', locale: 'de', taxMode: 'rates' },
  })
  const { olga, ada, alan, spend, drive, approved, inReview, exported } = company
  await company.setUpBooks()
  // 8% for food to take away and 10% for the rest: https://www.nta.go.jp/english/taxes/consumption_tax/01.htm
  const from = company.today()
  for (const [id, rate] of [
    ['6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0a08', 800],
    ['6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0a10', 1_000],
  ] as const) {
    await alan.must('POST', '/vat-rates', { id, rate, label: 'Consumption tax', from })
  }
  const meals = await company.categoryOf('meal')
  const claimed = { vatRecoveryPercent: 100, vatAccount: '1560', vatAccountName: 'Consumption tax' }
  await alan.must('PATCH', `/categories/${meals.id}`, claimed)
  // A year with a loss is kept for ten years from the day after the return of it was due, which can end in an eleventh:
  // https://www.nta.go.jp/taxes/shiraberu/taxanswer/hojin/5930.htm
  await ada.must('PATCH', '/accounting-settings', { retentionYears: 11 })

  // In yen a comma can only group thousands. JPY 1,080 at 8% holds 80, and JPY 1,100 at 10% holds 100.
  expect(['1,080', '1.100', '￥２，１８０'].map((typed) => parseAmount(typed, 'JPY'))).toEqual([1_080, 1_100, 2_180])
  const lines = [
    { vatRate: 800, gross: 1_080 },
    { vatRate: 1_000, gross: 1_100 },
  ]
  const shop = await spend({ merchant: 'Takoyaki Dotonbori', amount: 2_180, lines })
  expect(shop).toMatchObject({ findings: [], missing: [], lines: [{ vat: 80 }, { vat: 100 }] })
  // 12.5 km at JPY 21 are 262.5, so JPY 263.
  await alan.must('PUT', '/mileage/rates', { vehicleKind: 'car', fromDay: from, perKm: '21' })
  const trip = await drive({ from: 'Shibuya', to: 'Haneda', metres: 12_500 })
  expect(trip).toMatchObject({ amount: 263, currency: 'JPY' })

  const reportId = await approved(shop, trip)
  const booked = (await inReview(reportId)).flatMap((row) => row.lines.map((line: { booked: object }) => line.booked))
  expect(booked.map(({ vat, recoverable }) => [vat, recoverable]).toSorted()).toEqual([
    [0, 0],
    [100, 100],
    [80, 80],
  ])
  await company.reviewed(reportId)
  const entries = await exported(reportId)
  expect(entries.filter(([account]) => account !== '2000').toSorted()).toEqual([
    ['1560', '10.00', '100', '', 'JPY'],
    ['1560', '8.00', '80', '', 'JPY'],
    ['6000', '10.00', '1000', '', 'JPY'],
    ['6000', '8.00', '1000', '', 'JPY'],
    ['6200', '0.00', '263', '', 'JPY'],
  ])
  const owed = entries.filter(([account]) => account === '2000')
  expect(owed.map(([, , , credit]) => credit).toSorted()).toEqual(['2180', '263'])

  const bank = { country: 'JP', bankName: 'Sakura Bank', accountType: 'ordinary' } as const
  await company.payFrom({ national: { ...bank, bankCode: '0009', branchCode: '001', accountNumber: '7654321' } })
  await company.payOlgaTo({ national: { ...bank, bankCode: '0005', branchCode: '012', accountNumber: '0123456' } })
  const { batch, list } = await company.paid([reportId])
  expect(batch).toMatchObject({ fileKind: 'csv', total: 2_443, currency: 'JPY' })
  const columns = ['Amount', 'Currency', 'Kind of account', 'Bank code', 'Branch code', 'Account number']
  expect(cellsOf(list?.body ?? '', columns)).toEqual([['2443', 'JPY', 'Ordinary (futsu)', "'0005", "'012", "'0123456"]])
  expect(await company.stateOf(reportId)).toBe('reimbursed')
  expect(await company.emailTo(olga, 'report-reimbursed')).toContain('2.443 JPY')

  // Reviewed in this year, the receipt is kept to the end of the eleventh after it.
  const [kept] = await company.superDb.select().from(receipt).where(eq(receipt.id, shop.receiptId))
  expect(kept?.retainUntil).toBe(`${Number(from.slice(0, 4)) + 11}-12-31`)
  expect(await ada.must('GET', '/privacy/retention')).toMatchObject({ retentionYears: 11, reports: 0, others: 0 })
})
