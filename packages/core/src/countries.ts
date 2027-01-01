/**
 * The countries that Reimbear has rules for, each with the currency that it proposes to their companies: the 27
 * countries of the European Union, and Switzerland. This is the only list of them in the product. A company can be in
 * any other country too, see `AnyCountry`: one is added here only together with its rules.
 */
export const COUNTRIES = {
  AT: 'EUR',
  BE: 'EUR',
  BG: 'EUR',
  CH: 'CHF',
  CY: 'EUR',
  CZ: 'CZK',
  DE: 'EUR',
  DK: 'DKK',
  EE: 'EUR',
  ES: 'EUR',
  FI: 'EUR',
  FR: 'EUR',
  GR: 'EUR',
  HR: 'EUR',
  HU: 'HUF',
  IE: 'EUR',
  IT: 'EUR',
  LT: 'EUR',
  LU: 'EUR',
  LV: 'EUR',
  MT: 'EUR',
  NL: 'EUR',
  PL: 'PLN',
  PT: 'EUR',
  RO: 'RON',
  SE: 'SEK',
  SI: 'EUR',
  SK: 'EUR',
} as const

/** The ISO 3166-1 code of a country that we have rules for. */
export type Country = keyof typeof COUNTRIES

/** The ISO 4217 code of the currency of one of these countries. That of a company can be any other one. */
export type Currency = (typeof COUNTRIES)[Country]

/** The codes of the countries, in alphabetical order. */
export const COUNTRY_CODES = Object.keys(COUNTRIES) as Country[]

/** The currencies of these countries, each once, in alphabetical order. */
export const CURRENCIES = [...new Set<Currency>(Object.values(COUNTRIES))].sort()

/** Tells whether a value, for example one read from a request, is the code of a country that we have rules for. */
export function isCountry(value: unknown): value is Country {
  return typeof value === 'string' && Object.hasOwn(COUNTRIES, value)
}
