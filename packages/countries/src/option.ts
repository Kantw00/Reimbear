import type { Currency, KilometreRule, MileageBand } from '@reimbear/core'
import type { MileageOption } from './types.ts'

type Vehicle = MileageOption['vehicle']

/** What holds for few options only. Left out, it is the usual case: for any purpose, fuel included, no limit. */
type Conditions = Partial<
  Pick<MileageOption, 'system' | 'purpose' | 'includesFuel' | 'roundsUpKilometre' | 'knownUntil'>
> & {
  limits?: Partial<MileageOption['limits']>
}

/** An option that pays the same amount for every kilometre. */
export function rate(
  vehicle: Vehicle,
  variant: string | null,
  currency: Currency,
  perKm: string,
  conditions: Conditions = {},
): MileageOption {
  return option(vehicle, variant, { kind: 'rate', currency, perKm }, conditions)
}

/** An option whose amount depends on the kilometres of the year. Each band is `[upToKm, perKm, plus]`. */
export function scale(
  vehicle: Vehicle,
  variant: string | null,
  currency: Currency,
  bands: readonly (readonly [upToKm: number | null, perKm: string, plus: string])[],
  conditions: Conditions = {},
): MileageOption {
  const named = bands.map(([upToKm, perKm, plus]): MileageBand => ({ upToKm, perKm, plus }))
  return option(vehicle, variant, { kind: 'scale', currency, bands: named }, conditions)
}

function option(
  vehicle: Vehicle,
  variant: string | null,
  rule: KilometreRule,
  { limits, ...conditions }: Conditions,
): MileageOption {
  const { system = null, purpose = 'any', includesFuel = true } = conditions
  const parts = [vehicle, variant, system, purpose === 'any' ? null : purpose, includesFuel ? null : 'without-fuel']
  return {
    id: parts.filter((part) => part !== null).join('-'),
    vehicle,
    variant,
    system,
    purpose,
    rule,
    limits: { yearlyKm: null, monthlyAmount: null, ...limits },
    includesFuel,
    roundsUpKilometre: conditions.roundsUpKilometre ?? false,
    knownUntil: conditions.knownUntil ?? null,
  }
}
