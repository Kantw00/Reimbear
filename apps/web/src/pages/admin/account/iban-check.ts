import { CURRENCIES } from '@reimbear/core'
import { accountProblem, formatIban, ibanLength } from '@reimbear/payments'

export type IbanCheck =
  | { state: 'empty' | 'country' | 'long' | 'mistyped' | 'qr' | 'abroad' | 'unreachable' | 'good' }
  | { state: 'typing'; typed: number; length: number | null }

/** Letters and figures only, in capitals. */
export function bareIban(text: string): string {
  return text.toUpperCase().replace(/[^A-Z0-9]/g, '')
}

/** In groups of four, as it is printed on a card. */
export const groupIban = (text: string) => formatIban(bareIban(text))

const STATES = {
  invalid: 'mistyped',
  'qr-iban': 'qr',
  'outside-switzerland': 'abroad',
  'outside-sepa': 'unreachable',
} as const

/** What an IBAN is worth so far, for a company that pays in this currency. */
export function checkIban(text: string, currency: string): IbanCheck {
  const iban = bareIban(text)
  if (iban === '') return { state: 'empty' }
  if (iban.length < 2) return { state: 'typing', typed: iban.length, length: null }
  const length = ibanLength(iban.slice(0, 2))
  if (length === null) return { state: 'country' }
  if (iban.length < length) return { state: 'typing', typed: iban.length, length }
  if (iban.length > length) return { state: 'long' }
  const known = CURRENCIES.find((one) => one === currency)
  if (known === undefined) throw new Error('The company has a currency that is not known')
  const problem = accountProblem(iban, known)
  return { state: problem === null ? 'good' : STATES[problem] }
}
