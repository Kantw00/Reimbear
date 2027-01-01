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

/** Whether the account can be entered. One that the file for the bank does not reach is paid from the list. */
export const isUsable = ({ state }: IbanCheck): boolean => ['good', 'abroad', 'unreachable'].includes(state)

const STATES = {
  invalid: 'mistyped',
  'qr-iban': 'qr',
  'outside-switzerland': 'abroad',
  'outside-sepa': 'unreachable',
} as const

/**
 * What an IBAN is worth so far, for a company that pays by a file in this currency. Without a file, for which it is
 * null, no IBAN is out of reach.
 */
export function checkIban(text: string, currency: string | null): IbanCheck {
  const iban = bareIban(text)
  if (iban === '') return { state: 'empty' }
  if (iban.length < 2) return { state: 'typing', typed: iban.length, length: null }
  const length = ibanLength(iban.slice(0, 2))
  if (length === null) return { state: 'country' }
  if (iban.length < length) return { state: 'typing', typed: iban.length, length }
  if (iban.length > length) return { state: 'long' }
  const problem = accountProblem(iban, currency ?? '')
  return { state: problem === null ? 'good' : STATES[problem] }
}
