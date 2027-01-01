import type { AnyCountry, TaxMode, TimeZone } from '@reimbear/core'
import type { Locale } from '../../../src/jobs/email.ts'
import { ibanOf } from '../../support/payments.ts'

// The six companies of this folder. The amounts are in the smallest unit of their currencies, so that the same numbers
// serve a currency with two decimals, with none and with three.

/** Each has a number in the list of cities. */
export const NEW_YORK = { country: 'US', city: 'New York', cityId: 5128581 }
const ZURICH = { country: 'CH', city: 'Zurich', cityId: 2657896 }

export type Company = {
  country: AnyCountry
  /** Nothing where we have rules for the country: a company starts with them there. */
  start: { currency?: string; timeZone?: TimeZone; taxMode?: TaxMode }
  /** Where it moves after its first day. */
  movesTo?: TimeZone
  currency: string
  locale: Locale
  /** Where it is, and where its people sleep. */
  home: { country: string; city: string; cityId: number }
  /** Another city, more than 3,500 km away. */
  far: { city: string; cityId: number }
  /** Those on the receipts at home, the usual one first. None where taxes are written down as printed. */
  rates: readonly number[]
  /** What is printed there instead. */
  printed?: { label: string; rate: number }
  /** What the accounting entered itself. */
  ownRates: readonly { rate: number; label: string }[]
  carRate: { perKm: string } | { perMile: string } | null
  optionId: string | null
  trip: { metres: number } | { hundredthsOfMile: number }
  retentionYears: number | null
  /** Spent in a currency that is not that of the company. */
  abroad: readonly object[]
  accounts: Record<'company' | 'olga' | 'lena', object>
}

const inJapan = {
  ...{ merchant: '大阪', merchantLatin: 'Osaka', country: 'JP', currency: 'JPY', amount: 4_830 },
  taxes: [{ label: '消費税', rate: 1000, amount: 439 }],
}
const inUsa = {
  ...{ merchant: 'Diner', country: 'US', currency: 'USD', amount: 4_690, chargedAmount: 4_120 },
  taxes: [{ label: 'Sales Tax', rate: 888, amount: 382 }],
}
/** The European Central Bank has no rate of this currency, so that of the month counts. */
const inKenya = { merchant: 'Nairobi Grill', country: 'KE', currency: 'KES', amount: 325_000, taxes: [] }
const inGermany = {
  ...{ merchant: 'Gasthaus', country: 'DE', currency: 'EUR', amount: 5_950 },
  taxes: [{ label: 'MwSt', rate: 1900, amount: 950 }],
}

const american = (accountNumber: string) => ({
  national: {
    ...{ country: 'US', bankCode: '021000021', branchCode: '', accountNumber, bankName: 'First Bank' },
    accountType: 'checking',
  },
})
const japanese = (accountNumber: string) => ({
  national: {
    ...{ country: 'JP', bankCode: '0001', branchCode: '001', accountNumber, bankName: 'Bank of Osaka' },
    accountType: 'ordinary',
  },
})
const kuwaiti = (account: string) => ({ iban: ibanOf('KW', `CBKU${account.padStart(22, '0')}`) })

const withRules = { start: {}, carRate: null, trip: { metres: 97_500 }, retentionYears: 12 }
const overseas = [{ rate: 850, label: 'Overseas' }]

export const COMPANIES: readonly Company[] = [
  {
    ...{ ...withRules, country: 'CH', currency: 'CHF', locale: 'de', rates: [810, 260], ownRates: overseas },
    ...{ home: ZURICH, far: NEW_YORK, optionId: null, abroad: [inJapan, inUsa] },
    accounts: {
      company: { iban: 'CH5604835012345678009' },
      olga: { iban: 'CH9300762011623852957' },
      // No file for the bank reaches her: what pays her is a list beside it.
      lena: american('00123456789'),
    },
  },
  {
    ...{ ...withRules, country: 'FR', currency: 'EUR', locale: 'fr', rates: [1000, 550], ownRates: overseas },
    home: { country: 'FR', city: 'Lyon', cityId: 2996944 },
    ...{ far: NEW_YORK, optionId: 'car-5-cv', abroad: [inJapan, inUsa] },
    accounts: {
      company: { iban: 'FR7630006000011234567890189' },
      olga: { iban: 'FR1420041010050500013M02606' },
      lena: { iban: 'FR7630004000031234567890143' },
    },
  },
  {
    ...{ ...withRules, country: 'DE', currency: 'EUR', locale: 'de', rates: [1900, 700], ownRates: overseas },
    home: { country: 'DE', city: 'Berlin', cityId: 2950159 },
    ...{ far: NEW_YORK, optionId: null, abroad: [inJapan, inUsa] },
    accounts: {
      company: { iban: 'DE89370400440532013000' },
      olga: { iban: 'DE02120300000000202051' },
      lena: { iban: 'DE02500105170137075030' },
    },
  },
  {
    ...{ country: 'US', currency: 'USD', locale: 'en', rates: [], ownRates: [], optionId: null },
    start: { currency: 'USD', timeZone: 'America/Chicago' },
    movesTo: 'America/New_York',
    ...{ home: NEW_YORK, far: ZURICH, printed: { label: 'Sales Tax', rate: 888 } },
    ...{ carRate: { perMile: '0.7' }, trip: { hundredthsOfMile: 6_214 }, retentionYears: null, abroad: [inKenya] },
    accounts: { company: american('9988776655'), olga: american('00123456789'), lena: american('5550001') },
  },
  {
    ...{ country: 'JP', currency: 'JPY', locale: 'en', optionId: null },
    start: { currency: 'JPY', timeZone: 'Asia/Tokyo', taxMode: 'rates' },
    home: { country: 'JP', city: 'Osaka', cityId: 1853909 },
    ...{ far: NEW_YORK, rates: [1000, 800], retentionYears: 7, abroad: [inGermany] },
    ownRates: [
      { rate: 1000, label: '標準税率' },
      { rate: 800, label: '軽減税率' },
    ],
    ...{ carRate: { perKm: '37' }, trip: { metres: 97_500 } },
    accounts: { company: japanese('7654321'), olga: japanese('0123456'), lena: japanese('1112223') },
  },
  {
    ...{ country: 'KW', currency: 'KWD', locale: 'en', rates: [], ownRates: [], optionId: null },
    start: { currency: 'KWD', timeZone: 'Asia/Kuwait' },
    home: { country: 'KW', city: 'Kuwait City', cityId: 285787 },
    ...{ far: NEW_YORK, carRate: { perKm: '0.0625' }, trip: { metres: 97_500 }, retentionYears: null },
    abroad: [inGermany],
    accounts: { company: kuwaiti('1234560101'), olga: kuwaiti('2345670101'), lena: kuwaiti('3456780101') },
  },
]
