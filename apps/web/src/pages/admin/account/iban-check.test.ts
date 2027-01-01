import { expect, test } from 'vitest'
import { checkIban, groupIban } from './iban-check.ts'

// The examples of the IBAN registry (ISO 13616), https://www.swift.com/resource/iban-registry-pdf, and the QR-IBAN of
// the guidelines for the QR-bill,
// https://www.six-group.com/dam/download/banking-services/standardization/qr-bill/ig-qr-bill-v2.3-en.pdf

test('an IBAN is shown in groups of four, whatever was typed between them', () => {
  expect(groupIban('ch9300762011623852957')).toBe('CH93 0076 2011 6238 5295 7')
  expect(groupIban('CH93-0076 20')).toBe('CH93 0076 20')
})

test.each([
  ['', 'CHF', 'empty'],
  ['C', 'CHF', 'typing'],
  ['CH93 0076', 'CHF', 'typing'],
  ['CH93 0076 2011 6238 5295 7', 'CHF', 'good'],
  ['CH93 0076 2011 6238 5259 7', 'CHF', 'mistyped'],
  ['CH93 0076 2011 6238 5295 71', 'CHF', 'long'],
  ['CH44 3199 9123 0008 8901 2', 'CHF', 'qr'],
  ['DE89 3704 0044 0532 0130 00', 'CHF', 'abroad'],
  ['DE89 3704 0044 0532 0130 00', 'EUR', 'good'],
  ['CH93 0076 2011 6238 5295 7', 'EUR', 'good'],
  ['BR15 0000 0000 0000 1093 2840 814 P2', 'EUR', 'unreachable'],
  ['BR15 0000 0000 0000 1093 2840 814 P2', 'PLN', 'good'],
  // Of any other currency no limit is known either.
  ['BR15 0000 0000 0000 1093 2840 814 P2', 'BRL', 'good'],
  ['US12 3456', 'EUR', 'country'],
  ['12', 'EUR', 'country'],
])('%s, for a company that pays in %s, is %s', (iban, currency, state) => {
  expect(checkIban(iban, currency).state).toBe(state)
})

test('while it is typed, the check says how much is missing', () => {
  expect(checkIban('CH93 0076', 'CHF')).toEqual({ state: 'typing', typed: 8, length: 21 })
})
