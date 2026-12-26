import type { Option, Vehicle, VehicleKind } from './trip.ts'

/** What a person chooses among for a kind of vehicle. None where the country has one rate, or the company its own. */
export function classesOf(options: readonly Option[], kind: VehicleKind): Option[] {
  const classes = options.filter(({ id, vehicle, source }) => source === 'country' && vehicle === kind && id !== null)
  return classes.length > 1 ? classes : []
}

/** What pays a vehicle: the rate of the company, or else its class, or the only rate that the country has. */
export function optionOf(options: readonly Option[], { kind, optionId }: Vehicle): Option | undefined {
  const ofKind = options.filter(({ vehicle }) => vehicle === kind)
  const own = ofKind.find(({ source }) => source === 'company')
  if (own) return own
  if (optionId !== null) return ofKind.find(({ id }) => id === optionId)
  return ofKind.length === 1 ? ofKind[0] : undefined
}
