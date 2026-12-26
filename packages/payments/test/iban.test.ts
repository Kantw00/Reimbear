import { expect, test } from 'vitest'
import { formatIban, ibanLength, isIban, isQrIban } from '../src/index.ts'

// The examples of the IBAN registry (ISO 13616), https://www.swift.com/resource/iban-registry-pdf
test.each([
  'AT611904300234573201',
  'BE68539007547034',
  'BG80BNBG96611020345678',
  'CH9300762011623852957',
  'CY17002001280000001200527600',
  'CZ6508000000192000145399',
  'DE89370400440532013000',
  'DK5000400440116243',
  'EE382200221020145685',
  'ES9121000418450200051332',
  'FI2112345600000785',
  'FR1420041010050500013M02606',
  'GB29NWBK60161331926819',
  'GR1601101250000000012300695',
  'HR1210010051863000160',
  'HU42117730161111101800000000',
  'IE29AIBK93115212345678',
  'IT60X0542811101000000123456',
  'LI21088100002324013AA',
  'LT121000011101001000',
  'LU280019400644750000',
  'LV80BANK0000435195001',
  'MT84MALT011000012345MTLCAST001S',
  'NL91ABNA0417164300',
  'NO9386011117947',
  'PL61109010140000071219812874',
  'PT50000201231234567890154',
  'RO49AAAA1B31007593840000',
  'SE4550000000058398257466',
  'SI56263300012039086',
  'SK3112000000198742637541',
])('%s is an IBAN', (iban) => {
  expect(isIban(iban)).toBe(true)
})

test.each([
  ['a wrong check digit', 'DE88370400440532013000'],
  ['two digits swapped', 'DE89370400440532010300'],
  // Its check digits are right, but a German IBAN has 22 characters.
  ['a wrong length for the country', 'DE41370400440532013'],
  ['a country without IBANs', 'US12TEST0000000000'],
  ['small letters', 'de89370400440532013000'],
  ['the printed form', 'DE89 3704 0044 0532 0130 00'],
  ['a line break at the end', 'DE89370400440532013000\n'],
  ['nothing', ''],
])('refuses %s', (_, value) => {
  expect(isIban(value)).toBe(false)
})

test('check digits below 02 or above 98 are refused although modulo 97 accepts them', () => {
  // 98 - 97 = 01: both leave the same remainder.
  const [good, twin] = withCheckDigits98()
  expect(isIban(good)).toBe(true)
  expect(isIban(twin)).toBe(false)
})

/** Looks for a Belgian account whose check digits are 98, and gives its IBAN and the same one with 01. */
function withCheckDigits98(): [string, string] {
  for (let account = 0; account < 1000; account += 1) {
    const iban = `BE98${String(account).padStart(12, '0')}`
    if (isIban(iban)) return [iban, iban.replace('BE98', 'BE01')]
  }
  throw new Error('No account has the check digits 98')
}

test('an IBAN is printed in groups of four', () => {
  expect(formatIban('CH9300762011623852957')).toBe('CH93 0076 2011 6238 5295 7')
  expect(formatIban('BE68539007547034')).toBe('BE68 5390 0754 7034')
  expect(formatIban('BE68 5390 0754 7034')).toBe('BE68 5390 0754 7034')
})

test('a QR-IBAN has a bank number from 30000 to 31999', () => {
  // The creditor of the QR-bill example in the Swiss Payment Standards, chapter 5.1:
  // https://www.six-group.com/dam/download/banking-services/standardization/sps/ig-credit-transfer-sps-2026-en.pdf
  expect(isQrIban('CH4431999123000889012')).toBe(true)
  expect(isQrIban('CH9300762011623852957')).toBe(false)
  expect(isQrIban('CH7280005000088877766')).toBe(false)
})

test('only a valid Swiss or Liechtenstein IBAN can be a QR-IBAN', () => {
  expect(isQrIban('CH4531999123000889012')).toBe(false)
  // The fifth to ninth characters are 30000 to 31999 here too, but this is a German bank.
  const german = germanIban('30000')
  expect(isIban(german)).toBe(true)
  expect(isQrIban(german)).toBe(false)
})

function germanIban(start: string): string {
  const account = start.padEnd(18, '0')
  const rest = BigInt(`${account}131400`) % 97n
  return `DE${String(98n - rest).padStart(2, '0')}${account}`
}

test('the length of an IBAN is known by its country', () => {
  expect(ibanLength('CH')).toBe('CH9300762011623852957'.length)
  expect(ibanLength('MT')).toBe('MT84MALT011000012345MTLCAST001S'.length)
  expect(ibanLength('US')).toBeNull()
  expect(ibanLength('constructor')).toBeNull()
})
