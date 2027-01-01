import { parseAmount, type TwoAmounts } from '@reimbear/core'
import { useCallback, useContext } from 'react'
import { CompanyCountry } from '../../i18n/locale.ts'

/** What a person typed: an amount, two that it can mean, or null. `negative` is one below zero, which no field takes. */
export type TypedAmount = number | TwoAmounts | 'negative' | null

/** Reads an amount that a person typed, as people write one in the country of the company. */
export function useReadAmount(): (text: string, currency: string) => TypedAmount {
  const country = useContext(CompanyCountry)
  return useCallback(
    (text, currency) => {
      const read = parseAmount(text, currency, { country })
      return read === null && parseAmount(text, currency, { country, signed: true }) !== null ? 'negative' : read
    },
    [country],
  )
}
