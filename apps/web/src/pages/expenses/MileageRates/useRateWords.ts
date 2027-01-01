import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { writeRate } from '../configure/format.ts'
import type { VehicleKind } from '../configure/types.ts'
import type { Official, Price } from './rates.ts'

/** What a vehicle pays, in a few words of the language of the interface. */
export function useRateWords(currency: string) {
  const { t } = useTranslation()
  const locale = useLocale()
  const priceWords = ({ amount, unit }: Price, of = currency) =>
    t(`configure.mileage.${unit === 'mile' ? 'perMile' : 'perKm'}`, { amount: writeRate(amount, of, locale) })
  const officialWords = (official: Official) =>
    official.kind === 'rate'
      ? priceWords({ amount: official.perKm, unit: 'km' }, official.currency)
      : t(`configure.mileage.${official.kind}`)
  return {
    vehicleName: (vehicle: VehicleKind) => t(`configure.mileage.vehicles.${vehicle}`),
    priceWords,
    officialWords,
    /** What a decision pays, or the official rate where there is none or it goes back to it. */
    decisionWords: (price: Price | null | undefined, official: Official) =>
      price ? priceWords(price) : officialWords(official),
  }
}
