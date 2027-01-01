import { isTwoAmounts, parseAmount } from '@reimbear/core'
import { expect, test } from 'vitest'
import { cellsOf, journeyIn } from '../support/journey.ts'
import { ibanOf } from '../support/payments.ts'

test('a company in Kuwait goes from its setup to "paid", to the thousandth of a dinar', {
  timeout: 60_000,
}, async () => {
  const company = await journeyIn({
    ...{ country: 'KW', currency: 'KWD', timeZone: 'Asia/Kuwait', locale: 'it' },
  })
  const { olga, spend, approved, exported } = company
  await company.setUpBooks()

  // What is typed can mean two amounts that are a thousand times apart. The person says which one: here one of each.
  const typed = parseAmount('1,284', 'KWD')
  if (!isTwoAmounts(typed)) throw new Error('Nobody was asked')
  expect(typed).toEqual({ decimals: 1_284, thousands: 1_284_000 })
  const coffee = await spend({ merchant: 'Souk Coffee', amount: typed.decimals, taxes: [] })
  const hotel = await spend({ merchant: 'Gulf Hotel', kind: 'hotel', amount: typed.thousands, taxes: [] })
  expect([coffee.companyAmount, hotel.companyAmount]).toEqual([1_284, 1_284_000])
  // Three decimals, and nothing is asked: the last one is no zero, and the whole part is none.
  const tea = await spend({ merchant: 'Tea House', amount: parseAmount('0,755', 'KWD') as number, taxes: [] })

  const reportId = await approved(coffee, hotel, tea)
  await company.reviewed(reportId)
  const lines = await exported(reportId)
  expect(lines.filter(([account]) => account !== '2000').toSorted()).toEqual([
    ['6000', '', '0.755', '', 'KWD'],
    ['6000', '', '1.284', '', 'KWD'],
    ['6000', '', '1284.000', '', 'KWD'],
  ])

  // The example of the IBAN registry for Kuwait, and the same with another account: https://www.swift.com/resource/iban-registry-pdf
  await company.payFrom({ iban: ibanOf('KW', 'CBKU0000000000001234560202') })
  await company.payOlgaTo({ iban: 'KW81CBKU0000000000001234560101' })
  const { batch, list } = await company.paid([reportId])
  // 1.284 + 1,284.000 + 0.755 = 1,286.039
  expect(batch).toMatchObject({ fileKind: 'csv', total: 1_286_039, currency: 'KWD' })
  expect(cellsOf(list?.body ?? '', ['Name', 'IBAN', 'Amount', 'Currency'])).toEqual([
    ['Olga Nowak', 'KW81CBKU0000000000001234560101', '1286.039', 'KWD'],
  ])
  expect(await company.stateOf(reportId)).toBe('reimbursed')
  expect(await company.emailTo(olga, 'report-reimbursed')).toContain('1286,039 KWD')
})
