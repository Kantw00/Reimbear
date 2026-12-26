import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { ratePerKm } from '../configure/format.ts'
import type { VehicleKind } from '../configure/types.ts'
import type { Official } from './rates.ts'

/** What a vehicle pays, in a few words of the language of the interface. */
export function useRateWords(currency: string) {
  const { t } = useTranslation()
  const locale = useLocale()
  const perKm = (rate: string, of = currency) => t('configure.mileage.perKm', { amount: ratePerKm(rate, of, locale) })
  const officialWords = (official: Official) =>
    official.kind === 'rate' ? perKm(official.perKm, official.currency) : t(`configure.mileage.${official.kind}`)
  return {
    vehicleName: (vehicle: VehicleKind) => t(`configure.mileage.vehicles.${vehicle}`),
    perKm,
    officialWords,
    /** What a decision pays, or the official rate where there is none or it goes back to it. */
    decisionWords: (decision: { perKm: string | null } | undefined, official: Official) =>
      decision && decision.perKm !== null ? perKm(decision.perKm) : officialWords(official),
  }
}
