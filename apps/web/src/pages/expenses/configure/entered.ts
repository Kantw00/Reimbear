import { decisionOn, decisionsAfter, priceOf, VEHICLES } from '../MileageRates/rates.ts'
import type { MileageRates, OwnVatRate, VatRates } from './types.ts'

// What a company entered itself. Where we have no rules for its country, nothing else counts.

/** Its tax rates that count on a day or begin later. Days written YYYY-MM-DD sort as texts. */
export const ownTaxRates = ({ own, ownOnOtherDays }: VatRates, day: string): OwnVatRate[] => [
  ...own,
  ...ownOnOtherDays.filter(({ from }) => from > day),
]

/** Whether it pays a rate of its own for any vehicle, by the kilometre or by the mile, on a day or from a later one on. */
export const hasOwnMileage = ({ rates }: MileageRates, day: string): boolean =>
  VEHICLES.some((vehicle) =>
    [decisionOn(rates, vehicle, day), ...decisionsAfter(rates, vehicle, day)].some(
      (decision) => decision !== undefined && priceOf(decision) !== null,
    ),
  )
