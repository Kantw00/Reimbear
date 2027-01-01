import { expect, test } from 'vitest'
import { cellsOf, journeyIn } from '../support/journey.ts'

test('a company in Montreal goes from its setup to "paid", in French', { timeout: 60_000 }, async () => {
  const company = await journeyIn({
    ...{ country: 'CA', currency: 'CAD', timeZone: 'America/Toronto', locale: 'fr' },
  })
  const { olga, alan, spend, drive, approved, inReview, exported } = company
  expect(await olga.must('GET', '/companies/current')).toMatchObject({ distanceUnit: 'km', taxMode: 'printed' })
  expect((await company.categoryOf('meal')).name).toBe('Repas')
  await company.setUpBooks()

  // GST at 5% and QST at 9.975%, both on the price without them:
  // https://www.canada.ca/en/revenue-agency/services/tax/businesses/topics/gst-hst-businesses/charge-collect-which-rate/calculator.html
  // CAD 100.00 + 5.00 + 9.975, which is 9.98, are 114.98. CAD 50.00 + 2.50 + 4.9875, which is 4.99, are 57.49.
  const taxes = (gst: number, qst: number) => [
    { label: 'TPS/GST', rate: 500, amount: gst },
    // The rate has three decimals, more than one that is kept.
    { label: 'TVQ/QST', rate: null, amount: qst },
  ]
  const lunch = await spend({ merchant: 'Bistro du Mont', amount: 11_498, taxes: taxes(500, 998) })
  const dinner = await spend({ merchant: 'Chez Lise', amount: 5_749, taxes: taxes(250, 499) })
  expect([lunch.taxes, lunch.findings]).toEqual([taxes(500, 998), []])

  // The limit of a tax-free allowance for 2027, which the company decides to pay: CAD 0.77 for the first 5,000 km.
  // https://www.canada.ca/en/department-finance/news/2026/12/government-announces-the-2027-automobile-deduction-limits-and-expense-benefit-rates-for-businesses.html
  // 253.5 km x 0.77 = 195.195
  await alan.must('PUT', '/mileage/rates', { vehicleKind: 'car', fromDay: company.today(), perKm: '0.77' })
  const trip = await drive({ from: 'Montréal', to: 'Québec', metres: 253_500 })
  expect(trip).toMatchObject({ amount: 19_520, currency: 'CAD', metres: 253_500 })

  const reportId = await approved(lunch, dinner, trip)
  expect(await company.emailTo(company.marc, 'report-submitted')).toContain('Bonjour,')
  expect((await inReview(reportId)).flatMap(({ findings, doubts }) => [...findings, ...doubts])).toEqual([])
  await company.reviewed(reportId)
  // What the company claims back outside Reimbear: 5.00 + 2.50, and 9.98 + 4.99.
  const { taxes: paid } = await alan.must('GET', '/review/foreign-taxes')
  expect(paid).toMatchObject([
    { country: 'CA', currency: 'CAD', label: 'TPS/GST', rate: 500, amount: 750, expenses: 2, inUnion: false },
    { country: 'CA', currency: 'CAD', label: 'TVQ/QST', rate: null, amount: 1_497, expenses: 2, inUnion: false },
  ])
  // In the books each receipt is cost as a whole.
  const costs = (await exported(reportId)).filter(([account]) => account !== '2000')
  expect(costs.toSorted()).toEqual([
    ['6000', '', '114.98', '', 'CAD'],
    ['6000', '', '57.49', '', 'CAD'],
    ['6200', '', '195.20', '', 'CAD'],
  ])

  const bank = { country: 'CA', bankName: 'Banque du Fleuve' }
  await company.payFrom({ national: { ...bank, bankCode: '006', branchCode: '00011', accountNumber: '1234567' } })
  await company.payOlgaTo({ national: { ...bank, bankCode: '003', branchCode: '05432', accountNumber: '0098765' } })
  const { batch, list } = await company.paid([reportId])
  // 114.98 + 57.49 + 195.20
  expect(batch).toMatchObject({ fileKind: 'csv', total: 36_767, currency: 'CAD' })
  const columns = ['Name', 'Amount', 'Currency', 'Kind of bank code', 'Bank code', 'Branch code', 'Account number']
  expect(cellsOf(list?.body ?? '', columns)).toEqual([
    ['Olga Nowak', '367.67', 'CAD', 'Institution and transit number', "'003", "'05432", "'0098765"],
  ])
  expect(await company.stateOf(reportId)).toBe('reimbursed')
  const email = await company.emailTo(olga, 'report-reimbursed')
  expect(email).toMatch(/^Vos frais ont été remboursés\n/)
  expect(email).toContain('367,67 CAD')
})
