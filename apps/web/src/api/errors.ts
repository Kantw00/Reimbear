import { formatNumber } from '@reimbear/core'
import { useCallback } from 'react'
import { useLocale, useTranslation } from '../i18n/index.ts'
import errors from '../i18n/locales/en/errors.json' with { type: 'json' }
import refusals from '../i18n/locales/en/refusals.json' with { type: 'json' }

/** The code of a refusal by the API, or `UNKNOWN` for any other failure. */
export function codeOf(error: unknown): string {
  const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined
  return typeof code === 'string' ? code : 'UNKNOWN'
}

type Refusals = typeof refusals

/**
 * Where a code means something more precise than elsewhere: a person proves who they are with their password, sends a
 * receipt, or an image for the look of the company, or prepares a payment. `oneExpense` is about a single expense and not about several, and
 * `readAgain` for a page that has just read everything again, where nobody has to load it once more.
 */
export type Place = keyof Refusals['places']

type MessageKey =
  | `errors.${keyof typeof errors}`
  | { [Key in keyof Refusals]: Refusals[Key] extends string ? `refusals.${Key}` : never }[keyof Refusals]
  | { [Key in Place]: `refusals.places.${Key}.${keyof Refusals['places'][Key] & string}` }[Place]

function hasMessage(messages: object, code: string): boolean {
  return Object.hasOwn(messages, code) && typeof (messages as Record<string, unknown>)[code] === 'string'
}

function messageKey(code: string, places: readonly Place[]): MessageKey {
  const place = places.find((each) => hasMessage(refusals.places[each], code))
  if (place) return `refusals.places.${place}.${code}` as MessageKey
  if (hasMessage(errors, code)) return `errors.${code}` as MessageKey
  if (hasMessage(refusals, code)) return `refusals.${code}` as MessageKey
  return 'errors.UNKNOWN'
}

/** As much as one export takes, and as many reports as one payment does. */
export const MOST_REPORTS = 1000
const MOST_EXPENSES = 5000

/**
 * Gives the function that says what a code means and what to do next, in the language of the interface. The words of the
 * places come before the general ones, those of the first one first. A code can come from the address of the page, where anyone can write: one that
 * has no message gets the message of `UNKNOWN`.
 */
export function useErrorText(...places: (Place | undefined)[]): (code: string) => string {
  const { t } = useTranslation()
  const locale = useLocale()
  // The list is another one at each call, and its words are the same.
  const named = places.join()
  return useCallback(
    (code) => {
      const most = { reports: formatNumber(MOST_REPORTS, locale), expenses: formatNumber(MOST_EXPENSES, locale) }
      return t(messageKey(code, named.split(',').filter(Boolean) as Place[]), most)
    },
    [t, locale, named],
  )
}
