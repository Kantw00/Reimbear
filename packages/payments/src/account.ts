import type { Currency } from '@reimbear/core'
import { ibanCountry, isIban, isQrIban, isSwissIban } from './iban.ts'

/** Why an account cannot be paid. Someone who types an IBAN can be told before any batch is made. */
export type AccountProblem = 'invalid' | 'qr-iban' | 'outside-switzerland' | 'outside-sepa'

/**
 * The countries of the accounts that a SEPA credit transfer reaches. EPC409-09, version 8.0 of 24 December 2025:
 * https://www.europeanpaymentscouncil.eu/sites/default/files/kb/file/2025-12/EPC409-09%20EPC%20List%20of%20SEPA%20Scheme%20Countries%20v8.0.pdf
 */
const SEPA_COUNTRIES = new Set(
  (
    'AD AL AT BE BG CH CY CZ DE DK EE ES FI FR GB GI GR HR HU IE IS IT LI LT LU LV MC MD ME MK MT NL NO PL PT RO RS ' +
    'SE SI SK SM VA'
  ).split(' '),
)

/**
 * Tells why an account cannot be paid in a currency, or `null` when it can. The IBAN is in its electronic form. Francs
 * stay in Switzerland and Liechtenstein, and euros in the SEPA. The other currencies have no file, so no limit is known.
 */
export function accountProblem(iban: string, currency: Currency): AccountProblem | null {
  if (!isIban(iban)) return 'invalid'
  if (isQrIban(iban)) return 'qr-iban'
  // Beyond the two countries a payment in francs is of another type, which needs the bank of the creditor.
  if (currency === 'CHF' && !isSwissIban(iban)) return 'outside-switzerland'
  if (currency === 'EUR' && !SEPA_COUNTRIES.has(ibanCountry(iban))) return 'outside-sepa'
  return null
}
