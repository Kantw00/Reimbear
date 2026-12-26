/**
 * The length of an IBAN in each country of the IBAN registry (ISO 13616), kept by SWIFT:
 * https://www.swift.com/resource/iban-registry-pdf
 */
const LENGTHS: Readonly<Record<string, number>> = {
  AD: 24,
  AE: 23,
  AL: 28,
  AT: 20,
  AZ: 28,
  BA: 20,
  BE: 16,
  BG: 22,
  BH: 22,
  BI: 27,
  BR: 29,
  BY: 28,
  CH: 21,
  CR: 22,
  CY: 28,
  CZ: 24,
  DE: 22,
  DJ: 27,
  DK: 18,
  DO: 28,
  EE: 20,
  EG: 29,
  ES: 24,
  FI: 18,
  FK: 18,
  FO: 18,
  FR: 27,
  GB: 22,
  GE: 22,
  GI: 23,
  GL: 18,
  GR: 27,
  GT: 28,
  HN: 28,
  HR: 21,
  HU: 28,
  IE: 22,
  IL: 23,
  IQ: 23,
  IS: 26,
  IT: 27,
  JO: 30,
  KW: 30,
  KZ: 20,
  LB: 28,
  LC: 32,
  LI: 21,
  LT: 20,
  LU: 20,
  LV: 21,
  LY: 25,
  MC: 27,
  MD: 24,
  ME: 22,
  MK: 19,
  MN: 20,
  MR: 27,
  MT: 31,
  MU: 30,
  NI: 28,
  NL: 18,
  NO: 15,
  OM: 23,
  PK: 24,
  PL: 28,
  PS: 29,
  PT: 25,
  QA: 29,
  RO: 24,
  RS: 22,
  RU: 33,
  SA: 24,
  SC: 31,
  SD: 18,
  SE: 24,
  SI: 19,
  SK: 24,
  SM: 27,
  SO: 23,
  ST: 25,
  SV: 28,
  TL: 23,
  TN: 24,
  TR: 26,
  UA: 29,
  VA: 22,
  VG: 24,
  XK: 20,
  YE: 30,
}

/** Tells whether a value is an IBAN in its electronic form: capital letters and digits, without spaces. */
export function isIban(value: string): boolean {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(value) || value.length !== LENGTHS[ibanCountry(value)]) return false
  // ISO 7064 gives check digits from 02 to 98. The others can leave the right remainder without being right.
  const checkDigits = Number(value.slice(2, 4))
  return checkDigits >= 2 && checkDigits <= 98 && remainder(value) === 1n
}

/** Modulo 97 of the IBAN with its first four characters at the end, and each letter as a number: A is 10, Z is 35. */
function remainder(iban: string): bigint {
  const moved = iban.slice(4) + iban.slice(0, 4)
  return BigInt(moved.replace(/[A-Z]/g, (letter) => String(letter.charCodeAt(0) - 55))) % 97n
}

/** How many characters an IBAN of a country has, or null for a country without IBANs. */
export function ibanLength(country: string): number | null {
  return Object.hasOwn(LENGTHS, country) ? (LENGTHS[country] ?? null) : null
}

/** The printed form of an IBAN: groups of four characters. */
export function formatIban(value: string): string {
  return value.replace(/\s/g, '').replace(/.{4}(?=.)/g, '$& ')
}

export function ibanCountry(iban: string): string {
  return iban.slice(0, 2)
}

/** Tells whether the account of an IBAN is held in Switzerland or Liechtenstein, which share one banking system. */
export function isSwissIban(iban: string): boolean {
  return ibanCountry(iban) === 'CH' || ibanCountry(iban) === 'LI'
}

/** The number of the bank (IID) in a Swiss or Liechtenstein IBAN. The IBAN fills it up with zeros to five digits. */
export function bankNumber(swissIban: string): number {
  return Number(swissIban.slice(4, 9))
}

/**
 * Tells whether an IBAN is a Swiss QR-IBAN. It only receives payments that carry a QR reference, so it cannot receive
 * an ordinary credit transfer.
 * https://www.six-group.com/dam/download/banking-services/standardization/qr-bill/ig-qr-bill-v2.3-en.pdf
 */
export function isQrIban(value: string): boolean {
  return isIban(value) && isSwissIban(value) && bankNumber(value) >= 30000 && bankNumber(value) <= 31999
}
