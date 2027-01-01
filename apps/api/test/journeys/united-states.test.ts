import { randomUUID } from 'node:crypto'
import { expect, test } from 'vitest'
import { cellsOf, dayIn, journeyIn } from '../support/journey.ts'

test('a company in Los Angeles goes from its setup to "paid"', { timeout: 60_000 }, async () => {
  const company = await journeyIn({
    ...{ country: 'US', currency: 'USD', timeZone: 'America/Los_Angeles', locale: 'en' },
  })
  const { olga, alan, spend, drive, approved, inReview, exported } = company
  expect(await olga.must('GET', '/companies/current')).toMatchObject({
    ...{ country: 'US', currency: 'USD', distanceUnit: 'mile', taxMode: 'printed' },
  })
  await company.setUpBooks()

  // New York City, 8 7/8%: https://www.tax.ny.gov/pdf/publications/sales/pub718.pdf
  // 8.875% of USD 43.08 is 3.82335, and 43.08 + 3.82 = 46.90 was paid.
  const taxes = [{ label: 'Sales Tax', rate: null, amount: 382 }]
  const diner = await spend({ merchant: 'Lantern Street Diner', amount: 4_690, taxes })
  expect(diner).toMatchObject({ taxes, companyAmount: 4_690, findings: [], missing: [] })

  // Somebody who is in Auckland writes down what they paid there on the day that it is there, which is tomorrow in Los
  // Angeles for most of the day. A day that has begun nowhere is a mistake.
  const there = { country: 'NZ', merchant: 'Harbour Cafe', amount: 2_000, taxes: [] }
  const abroad = await spend({ ...there, spentOn: dayIn('Pacific/Auckland') })
  expect(abroad).toMatchObject({ spentOn: dayIn('Pacific/Auckland'), companyAmount: 2_000, missing: [] })
  const unborn = { version: abroad.version, spentOn: dayIn('Pacific/Kiritimati', 1) }
  expect(await olga.send('PATCH', `/expenses/${abroad.id}`, unborn)).toEqual({
    ...{ status: 422, body: { code: 'DATE_IN_FUTURE' } },
  })

  // The standard mileage rate for 2027, which the company decides to pay:
  // https://www.irs.gov/newsroom/irs-sets-an-increase-in-the-business-standard-mileage-rate-to-765-cents-per-mile-for-2027
  await alan.must('PUT', '/mileage/rates', { vehicleKind: 'car', fromDay: company.today(), perMile: '0.765' })
  const trip = await drive({ from: 'Pasadena', to: 'San Diego', hundredthsOfMile: 10_000 })
  expect(trip).toMatchObject({ amount: 7_650, currency: 'USD', hundredthsOfMile: 10_000 })

  const reportId = await approved(diner, abroad, trip)
  const rows = await inReview(reportId)
  expect(rows.map(({ findings, doubts }) => [findings, doubts])).toEqual([
    [[], []],
    [[], []],
    [[], []],
  ])
  await company.reviewed(reportId)
  // 46.90 + 20.00 + 76.50 = 143.40. No line has a rate, and nothing is claimed back.
  const lines = await exported(reportId)
  expect(lines.toSorted()).toEqual(
    [
      ['6000', '', '46.90', '', 'USD'],
      ['2000', '', '', '46.90', 'USD'],
      ['6000', '', '20.00', '', 'USD'],
      ['2000', '', '', '20.00', 'USD'],
      ['6200', '', '76.50', '', 'USD'],
      ['2000', '', '', '76.50', 'USD'],
    ].toSorted(),
  )

  // Routing numbers that add up by the rule of 3, 7 and 1, each with an account that nobody has.
  const bank = { country: 'US', branchCode: '', bankName: 'First Bank', accountType: 'checking' } as const
  await company.payFrom({ national: { ...bank, bankCode: '026009593', accountNumber: '900100200' } })
  await company.payOlgaTo({ national: { ...bank, bankCode: '021000021', accountNumber: '00123456789' } })
  const { batch, list } = await company.paid([reportId])
  expect(batch).toMatchObject({ fileKind: 'csv', total: 14_340, currency: 'USD' })
  const columns = ['Name', 'Amount', 'Currency', 'Kind of bank code', 'Bank code', 'Account number', 'Kind of account']
  expect(cellsOf(list?.body ?? '', columns)).toEqual([
    ['Olga Nowak', '143.40', 'USD', 'Routing number', "'021000021", "'00123456789", 'Checking'],
  ])
  expect(await company.stateOf(reportId)).toBe('reimbursed')
  expect(await company.emailTo(olga, 'report-reimbursed')).toContain('USD 143.40')

  // What is taken back later was sent as printed too, and names its trip, which has no tax.
  const reversalId = randomUUID()
  await alan.must('POST', `/review/${reportId}/reverse`, { id: reversalId, reason: 'Paid by the customer' })
  const back = await inReview(reversalId, 'reviewed')
  expect(back.every(({ kind, report }) => kind === 'reversal' && report.sentAsPrinted === true)).toBe(true)
  const amounts = back.map(({ companyAmount, trip }) => [companyAmount, trip?.hundredthsOfMile ?? null])
  expect(amounts.toSorted(([a], [b]) => a - b)).toEqual([
    [-7_650, 10_000],
    [-4_690, null],
    [-2_000, null],
  ])
})
