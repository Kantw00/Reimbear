import { parseAmount } from '@reimbear/core'
import { expect, test } from 'vitest'
import { cellsOf, journeyIn } from '../support/journey.ts'

test('a company in São Paulo goes from its setup to "paid", with several taxes on one price', {
  timeout: 60_000,
}, async () => {
  const company = await journeyIn({
    ...{ country: 'BR', currency: 'BRL', timeZone: 'America/Sao_Paulo', locale: 'en' },
  })
  const { olga, alan, spend, approved, inReview, exported } = company
  await company.setUpBooks()

  // As amounts are written there, on the receipt and on the keyboard.
  const typed = ['R$ 1.284,50', '1.284,50', '64,23', 'R$ 8,35', '38,54'].map((text) => parseAmount(text, 'BRL'))
  expect(typed).toEqual([128_450, 128_450, 6_423, 835, 3_854])
  // Each tax is a part of the whole price: 5% of 1,284.50 are 64.225, 0.65% are 8.349 and 3% are 38.535.
  const taxes = [
    { label: 'ISS', rate: 500, amount: 6_423 },
    { label: 'PIS', rate: 65, amount: 835 },
    { label: 'COFINS', rate: 300, amount: 3_854 },
  ]
  const hotel = await spend({ merchant: 'Pousada Ipiranga', kind: 'hotel', amount: 128_450, taxes })
  expect(hotel).toMatchObject({ taxes, companyAmount: 128_450, findings: [], missing: [] })

  const reportId = await approved(hotel)
  expect(await inReview(reportId)).toMatchObject([{ taxes, findings: [], doubts: [] }])
  await company.reviewed(reportId)
  const { taxes: paidTaxes } = await alan.must('GET', '/review/foreign-taxes')
  expect(paidTaxes.map(({ label, amount }: { label: string; amount: number }) => [label, amount]).toSorted()).toEqual([
    ['COFINS', 3_854],
    ['ISS', 6_423],
    ['PIS', 835],
  ])
  // None of them is claimed back, so the whole price is cost.
  expect(await exported(reportId)).toEqual([
    ['6000', '', '1284.50', '', 'BRL'],
    ['2000', '', '', '1284.50', 'BRL'],
  ])

  // Numbers of the country, whose check digit stands after a hyphen. Brazil has IBANs too.
  const bank = { country: 'BR', branchCode: '', bankName: 'Banco da Praia' }
  await company.payFrom({ national: { ...bank, bankCode: '001', accountNumber: '4321-0 / 98765-4' } })
  await company.payOlgaTo({ national: { ...bank, bankCode: '237', accountNumber: '0123-4 / 0056789-1' } })
  const { batch, list } = await company.paid([reportId])
  expect(batch).toMatchObject({ fileKind: 'csv', total: 128_450, currency: 'BRL' })
  expect(cellsOf(list?.body ?? '', ['Name', 'Amount', 'Currency', 'Bank code', 'Account number'])).toEqual([
    ['Olga Nowak', '1284.50', 'BRL', "'237", "'0123-4 / 0056789-1"],
  ])
  expect(await company.stateOf(reportId)).toBe('reimbursed')
  expect(await company.emailTo(olga, 'report-reimbursed')).toContain('BRL 1,284.50')
})
