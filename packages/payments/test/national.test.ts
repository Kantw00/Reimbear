import { expect, test } from 'vitest'
import {
  type AccountKind,
  accountEnd,
  accountKindsOf,
  accountTypesOf,
  bankCodeOf,
  hasBankFile,
  isReached,
  type NationalAccount,
  type NationalProblem,
  nationalProblems,
  readNational,
} from '../src/index.ts'

test.each<[string, AccountKind[]]>([
  // No country of the IBAN registry: https://www.swift.com/resource/iban-registry-pdf
  ['US', ['national']],
  ['CA', ['national']],
  ['JP', ['national']],
  ['IN', ['national']],
  ['AU', ['national']],
  ['KE', ['national']],
  // An IBAN for payments from abroad, and numbers that people know at home.
  ['GB', ['iban', 'national']],
  ['BR', ['iban', 'national']],
  ['XK', ['iban', 'national']],
  // Where we have rules, and beside it, everybody has an IBAN.
  ['CH', ['iban']],
  ['SE', ['iban']],
  ['LI', ['iban']],
  // These have the IBAN of another country, as the registry says at France and Finland.
  ['GP', ['iban']],
  ['AX', ['iban']],
])('an account in %s has %j', (country, kinds) => {
  expect(accountKindsOf(country)).toEqual(kinds)
})

const typed = (changes: Partial<NationalAccount>): NationalAccount => ({
  ...{ country: 'KE', accountNumber: '1234567890', bankCode: '', branchCode: '', bankName: 'A bank' },
  ...changes,
})

test.each<[string, Partial<NationalAccount>, Partial<NationalAccount>]>([
  // Its digits, times 3, 7 and 1 in turn, add up to 30.
  ['US', { bankCode: '021000021', accountNumber: '00123-456 789' }, { accountNumber: '00123456789' }],
  ['CA', { bankCode: '003', branchCode: '00011', accountNumber: '1234567' }, {}],
  ['GB', { bankCode: '08-99-99', accountNumber: '0637 4958' }, { bankCode: '089999', accountNumber: '06374958' }],
  ['AU', { bankCode: '062-000', accountNumber: '12345678' }, { bankCode: '062000' }],
  ['IN', { bankCode: 'sbin0001234', accountNumber: '00000012345678901' }, { bankCode: 'SBIN0001234' }],
  // The Reserve Bank does not say that it has digits alone.
  ['IN', { bankCode: 'SBIN0001234', accountNumber: 'ab12345678' }, { accountNumber: 'AB12345678' }],
  ['JP', { bankCode: '0005', branchCode: '001', accountNumber: '0012345' }, {}],
  ['JP', { bankCode: '0005', branchCode: '001', accountNumber: '0012345', accountType: 'ordinary' }, {}],
  ['ZA', { bankCode: '632005', accountNumber: '00710423598', accountType: 'transmission' }, {}],
  // Elsewhere, what was typed stays as it is, without spaces around it.
  ['KE', { bankCode: ' 01-094 ', accountNumber: ' 01 / 234-5 ' }, { bankCode: '01-094', accountNumber: '01 / 234-5' }],
  ['NZ', { accountNumber: '01-0902-0068389-00' }, {}],
])('an account in %s is read: %j', (country, given, changes) => {
  const account = typed({ country, ...given })
  expect(readNational(account)).toEqual({ account: { ...account, ...changes } })
})

test.each<[string, Partial<NationalAccount>, NationalProblem]>([
  ['US', { bankCode: '02100002' }, 'bank-code'],
  // One digit is wrong, and two are swapped.
  ['US', { bankCode: '021000022' }, 'bank-code'],
  ['US', { bankCode: '012000021' }, 'bank-code'],
  ['US', { bankCode: '000000000' }, 'bank-code'],
  ['US', { bankCode: '021000021', accountNumber: '1'.repeat(18) }, 'account-number'],
  // In capitals this is SS123, which nobody typed.
  ['US', { bankCode: '021000021', accountNumber: 'ß123' }, 'account-number'],
  ['IN', { bankCode: 'SBıN0001234' }, 'bank-code'],
  ['US', { bankCode: '021000021', accountType: 'ordinary' }, 'account-type'],
  ['KE', { accountType: 'savings' }, 'account-type'],
  ['CA', { bankCode: '3', branchCode: '00011' }, 'bank-code'],
  ['CA', { bankCode: '003', branchCode: '0011' }, 'branch-code'],
  ['CA', { bankCode: '003', branchCode: '00011', accountNumber: '1'.repeat(13) }, 'account-number'],
  ['GB', { bankCode: '08999' }, 'bank-code'],
  ['GB', { bankCode: '089999', accountNumber: '6637495' }, 'account-number'],
  ['AU', { bankCode: '062000', accountNumber: '1234567890' }, 'account-number'],
  ['IN', { bankCode: 'SBIN1001234' }, 'bank-code'],
  ['JP', { bankCode: '005', branchCode: '001' }, 'bank-code'],
  ['JP', { bankCode: '0005', branchCode: '1', accountNumber: '0012345' }, 'branch-code'],
  ['JP', { bankCode: '0005', branchCode: '001', accountNumber: '12345' }, 'account-number'],
  ['KE', { accountNumber: '' }, 'account-number'],
  ['KE', { accountNumber: '--' }, 'account-number'],
  ['KE', { accountNumber: '=1+1' }, 'account-number'],
  ['KE', { accountNumber: '12\n34' }, 'account-number'],
  ['KE', { accountNumber: '1'.repeat(35) }, 'account-number'],
  ['KE', { bankCode: '1'.repeat(36) }, 'bank-code'],
  // Nobody was asked for one there.
  ['KE', { branchCode: '094' }, 'branch-code'],
  ['GB', { bankCode: '089999', accountNumber: '66374958', branchCode: '1' }, 'branch-code'],
  ['KE', { bankName: ' ' }, 'bank-name'],
  ['KE', { bankName: 'x'.repeat(71) }, 'bank-name'],
  ['CH', {}, 'country'],
  ['GP', {}, 'country'],
  ['ZZ', {}, 'country'],
])('an account in %s is refused: %j', (country, given, problem) => {
  expect(readNational(typed({ country, ...given }))).toEqual({ problem })
})

test('a form learns every part that is not right', () => {
  const nothing = { bankCode: '', branchCode: '', accountNumber: '', bankName: '' }
  expect(nationalProblems({ country: 'CA', ...nothing })).toEqual([
    ...['bank-code', 'branch-code', 'account-number', 'bank-name'],
  ])
  expect(nationalProblems({ country: 'KE', ...nothing })).toEqual(['account-number', 'bank-name'])
  expect(nationalProblems({ country: 'CH', ...nothing })).toEqual(['country'])
})

test('an IBAN that was typed as another number is told apart', () => {
  expect(readNational(typed({ country: 'GB', bankCode: '', accountNumber: 'GB29NWBK60161331926819' }))).toEqual({
    problem: 'bank-code',
  })
})

test.each([
  ['CH9300762011623852957', '2957'],
  ['00123456789', '6789'],
  ['0012345', '345'],
  ['01 / 234-5', '345'],
  ['12', '2'],
  ['1', '1'],
])('others see the end of %s, and never more than half of a short one', (number, end) => {
  expect(accountEnd(number.startsWith('CH') ? { iban: number } : { national: typed({ accountNumber: number }) })).toBe(
    end,
  )
})

test('each country has its own names for the code of a bank', () => {
  expect(['US', 'CA', 'GB', 'AU', 'IN', 'JP', 'KE'].map((country) => bankCodeOf(country).kind)).toEqual([
    'routing-number',
    'institution-transit',
    'sort-code',
    'bsb',
    'ifsc',
    'bank-branch',
    'bank-code',
  ])
  expect(bankCodeOf('CA')).toMatchObject({ isNeeded: true, hasBranch: true })
  expect(bankCodeOf('KE')).toMatchObject({ isNeeded: false, hasBranch: false })
})

test('the kind of an account is asked for where the banks need it', () => {
  // The codes 1, 2, 4 and 9 of the layout of the Japanese banks, and lines 35b to 35d of Form 1040.
  expect(accountTypesOf('JP')).toEqual(['ordinary', 'current', 'savings', 'other'])
  expect(accountTypesOf('US')).toEqual(['checking', 'savings'])
  expect(accountTypesOf('ZA')).toEqual(['current', 'savings', 'transmission', 'other'])
  expect(accountTypesOf('KE')).toEqual([])
})

test('only a company that we have rules for gets a bank file, in euros and francs', () => {
  const has = (country: string, currency: string) => hasBankFile({ country, currency })
  expect([has('CH', 'CHF'), has('DE', 'EUR'), has('CH', 'EUR')]).toEqual([true, true, true])
  expect([has('SE', 'SEK'), has('KE', 'KES'), has('US', 'USD')]).toEqual([false, false, false])
  // The euro is the currency there, and the banks ask for other things.
  expect([has('XK', 'EUR'), has('MC', 'EUR'), has('ME', 'EUR'), has('LI', 'CHF')]).toEqual([false, false, false, false])
})

test('a bank file reaches an IBAN of its scheme and no other account', () => {
  expect(isReached({ iban: 'CH9300762011623852957' }, 'CHF')).toBe(true)
  expect(isReached({ iban: 'DE89370400440532013000' }, 'CHF')).toBe(false)
  expect(isReached({ iban: 'TR330006100519786457841326' }, 'EUR')).toBe(false)
  expect(isReached({ national: typed({}) }, 'EUR')).toBe(false)
  // No other currency has a file.
  expect(isReached({ iban: 'SE4550000000058398257466' }, 'SEK')).toBe(false)
})
