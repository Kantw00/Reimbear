import { expect, test } from 'vitest'
import { cellsOf, journeyIn } from '../support/journey.ts'

test('a company in Nairobi goes from its setup to "paid", with a monthly rate and no file for a bank', {
  timeout: 60_000,
}, async () => {
  const company = await journeyIn({
    ...{ country: 'KE', currency: 'KES', timeZone: 'Africa/Nairobi', locale: 'en' },
  })
  const { olga, alan, spend, approved, inReview, exported } = company
  await company.setUpBooks()
  // The European Central Bank has no shilling, so without the monthly rates there is none.
  const abroad = { country: 'US', currency: 'USD', merchant: 'Lantern Street Diner', amount: 4_690, taxes: [] }
  const early = await spend(abroad)
  expect(early).toMatchObject({ companyAmount: null, missing: ['companyAmount'] })

  await company.publishMonth()
  // In Nairobi a month begins while the one before still goes on for the sources.
  const month = `${new Date().toISOString().slice(0, 7)}-01`
  // InfoEuro for December 2026: USD 1.0957 and KES 142.985 for a euro. 142.985 / 1.0957 = 130.49648626…
  // USD 46.90 x 130.4964863 = KES 6,120.285…
  const body = { version: early.version, note: 'With a client' }
  await olga.must('PATCH', `/expenses/${early.id}`, body)
  const diner = await olga.must('GET', `/expenses/${early.id}`)
  expect(diner).toMatchObject({
    ...{ companyAmount: 612_029, rate: '130.4964863', rateSource: 'ec-monthly', rateDay: month },
    missing: [],
  })
  const taxes = [{ label: 'VAT', rate: 1_600, amount: 40_000 }]
  const supper = await spend({ merchant: 'Mama Oliech', amount: 290_000, taxes })

  const reportId = await approved(diner, supper)
  expect((await inReview(reportId)).map(({ rateSource }) => rateSource).toSorted()).toEqual(['ec-monthly', 'same'])
  await company.reviewed(reportId)
  const lines = await exported(reportId)
  expect(lines.filter(([account]) => account !== '2000').toSorted()).toEqual([
    ['6000', '', '2900.00', '', 'KES'],
    ['6000', '', '6120.29', '', 'KES'],
  ])

  const bank = { country: 'KE', branchCode: '', bankName: 'Bank of Nairobi' }
  await company.payFrom({ national: { ...bank, bankCode: '01094', accountNumber: '0110298765432' } })
  await company.payOlgaTo({ national: { ...bank, bankCode: '01100', accountNumber: '0110211122233' } })
  expect(await alan.must('GET', '/payments/ready')).toMatchObject({
    ...{ hasBankFile: false, problems: [], people: [{ name: 'Olga', way: 'list' }] },
  })
  // The list is there to type from, and the payment is closed once the money has left.
  const { batch, list } = await company.paid([reportId])
  expect(batch).toMatchObject({ fileKind: 'csv', total: 902_029, currency: 'KES', payments: [{ way: 'list' }] })
  expect(list?.headers['content-disposition']).toBe('attachment; filename="payments-1.csv"')
  expect(list?.body).not.toContain('pain.001')
  expect(cellsOf(list?.body ?? '', ['Name', 'Amount', 'Currency', 'Bank code', 'Account number'])).toEqual([
    ['Olga Nowak', '9020.29', 'KES', "'01100", "'0110211122233"],
  ])
  expect(await company.stateOf(reportId)).toBe('reimbursed')
  expect(await company.emailTo(olga, 'report-reimbursed')).toContain('KES 9,020.29')
})
