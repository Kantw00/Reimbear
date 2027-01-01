import { randomUUID } from 'node:crypto'
import { expect, test } from 'vitest'
import { cellsOf, journeyIn } from '../support/journey.ts'

test('a company in London goes from its setup to "paid", and gets a share of its VAT back', {
  timeout: 60_000,
}, async () => {
  const company = await journeyIn({
    ...{ country: 'GB', currency: 'GBP', timeZone: 'Europe/London', locale: 'en', taxMode: 'rates' },
  })
  const { olga, alan, spend, drive, approved, inReview, exported } = company
  expect(await olga.must('GET', '/companies/current')).toMatchObject({ distanceUnit: 'mile', taxMode: 'rates' })
  await company.setUpBooks()
  const from = company.today()
  // Reimbear knows no rate of the country. The company enters the standard one: https://www.gov.uk/vat-rates
  expect(await alan.must('GET', `/vat-rates?day=${from}`)).toMatchObject({ country: null, own: [] })
  await alan.must('POST', '/vat-rates', { id: randomUUID(), rate: 2_000, label: 'Standard rate', from })

  // GBP 120.00 at 20% hold 120 x 20 / 120 = 20.00.
  const dinner = await spend({ merchant: 'The Crown', amount: 12_000, lines: [{ vatRate: 2_000, gross: 12_000 }] })
  expect(dinner).toMatchObject({ findings: [], missing: [], lines: [{ vat: 2_000 }] })
  // What the tax office lets a company pay without tax for the first 10,000 miles, in the year to April 2027:
  // https://www.gov.uk/government/publications/rates-and-allowances-travel-mileage-and-fuel-allowances/travel-mileage-and-fuel-rates-and-allowances
  // 118.4 miles x 0.55 = 65.12
  await alan.must('PUT', '/mileage/rates', { vehicleKind: 'car', fromDay: from, perMile: '0.55' })
  const trip = await drive({ from: 'London', to: 'Bath', hundredthsOfMile: 11_840 })
  expect(trip).toMatchObject({ amount: 6_512, currency: 'GBP', hundredthsOfMile: 11_840 })

  const reportId = await approved(dinner, trip)
  const recoverable = async () => {
    const rows = await inReview(reportId)
    return rows.find(({ id }) => id === dinner.id)?.lines[0].booked.recoverable
  }
  // Nothing is claimed back until accounting says how much of it may be: here half of the VAT of a meal.
  expect(await recoverable()).toBe(0)
  const meals = await company.categoryOf('meal')
  const share = { vatRecoveryPercent: 50, vatAccount: '2201', vatAccountName: 'Input VAT' }
  await alan.must('PATCH', `/categories/${meals.id}`, share)
  expect(await recoverable()).toBe(1_000)
  await company.reviewed(reportId)
  // The dinner costs 100.00 without its VAT, and 10.00 of VAT that is not claimed back.
  const lines = await exported(reportId)
  expect(lines.toSorted()).toEqual([
    ['2000', '', '', '120.00', 'GBP'],
    ['2000', '', '', '65.12', 'GBP'],
    ['2201', '20.00', '10.00', '', 'GBP'],
    ['6000', '20.00', '10.00', '', 'GBP'],
    ['6000', '20.00', '100.00', '', 'GBP'],
    ['6200', '0.00', '65.12', '', 'GBP'],
  ])

  const bank = { country: 'GB', branchCode: '', bankName: 'High Street Bank' }
  await company.payFrom({ national: { ...bank, bankCode: '20-00-00', accountNumber: '55779911' } })
  await company.payOlgaTo({ national: { ...bank, bankCode: '04-00-04', accountNumber: '01234567' } })
  const { batch, list } = await company.paid([reportId])
  expect(batch).toMatchObject({ fileKind: 'csv', total: 18_512, currency: 'GBP' })
  const columns = ['Name', 'Amount', 'Currency', 'Kind of bank code', 'Bank code', 'Account number']
  expect(cellsOf(list?.body ?? '', columns)).toEqual([
    ['Olga Nowak', '185.12', 'GBP', 'Sort code', "'040004", "'01234567"],
  ])
  expect(await company.stateOf(reportId)).toBe('reimbursed')
  expect(await company.emailTo(olga, 'report-reimbursed')).toContain('GBP 185.12')
})
