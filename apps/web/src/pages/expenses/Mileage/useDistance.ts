import { type Distance, type DistanceUnit, inUnit, isSameDistance, type RegionalLocale } from '@reimbear/core'
import { useState } from 'react'
import { useApi } from '../../../api/useApi.ts'
import { measureWay, type Way } from '../../../expenses/maps/mapsRoutes.ts'
import { distanceText, isTwoDistances, readDistance } from './distance.ts'
import type { SentDistance, StoredTrip, VehicleKind } from './trip.ts'

/** A place in the form. */
export type Place = {
  text: string
  /** What the server gave for it when it was chosen from the list, or null for one that is typed. */
  chosen: string | null
  /** Why the last search for it proposed nothing: the code of a refusal, or `NOT_FOUND`. */
  problem: string | null
}
export const NOT_FOUND = 'NOT_FOUND'
type End = 'from' | 'to'

/** The way between the two places, as far as it is known, or why it is not measured. */
export type Measure =
  | { is: 'asked' }
  | { is: 'known'; metres: number; hasFerry: boolean; hasToll: boolean; isUsed: boolean }
  /** `NOT_FOUND` for a place, `NOT_CHOSEN` while one is only typed, or the code of a refusal. */
  | { is: 'missing'; why: string }

type KnownWay = Pick<Way, 'id' | 'metres' | 'from' | 'to' | 'hasFerry' | 'hasToll'>

const typedPlace = (text: string): Place => ({ text, chosen: null, problem: null })

/** The way that a stored trip was measured by. Whether it has a ferry or a toll is not stored. */
function wayOf(stored: StoredTrip | null): KnownWay | null {
  if (!stored?.measured) return null
  const { wayId: id, bothWays, metres } = stored.measured
  const { from, to } = stored
  return { id, metres: bothWays ? metres / 2 : metres, from, to, hasFerry: false, hasToll: false }
}

type Options = {
  stored: StoredTrip | null
  /** Addresses are proposed and distances measured. */
  isOn: boolean
  kind: VehicleKind | undefined
  /** What the company counts in: the distance is typed in it. */
  unit: DistanceUnit
  locale: RegionalLocale
}

/** What was typed for a stored trip, or null when its distance is the measured one. */
function typedOf(stored: StoredTrip | null, unit: DistanceUnit, locale: RegionalLocale): string | null {
  if (stored === null) return null
  if (stored.measured && isSameDistance(stored, stored.measured.metres)) return null
  return distanceText(inUnit(unit, stored), locale)
}

/**
 * The two places of a trip and its distance, which is the measured one until the person types another. What is measured
 * is shown and never written into what was typed, so no measure ever replaces what a person entered.
 */
export function useDistance({ stored, isOn, kind, unit, locale }: Options) {
  const [storedWay] = useState(() => wayOf(stored))
  const [storedKind] = useState(kind)
  const [from, setFrom] = useState(() => typedPlace(stored?.from ?? ''))
  const [to, setTo] = useState(() => typedPlace(stored?.to ?? ''))
  const [bothWays, setBothWays] = useState(stored?.measured?.bothWays ?? false)
  /** What the person typed, or null while the distance is the measured one. */
  const [typed, setTyped] = useState(() => typedOf(stored, unit, locale))
  /** The text in the field is the person's own. In one that this page wrote, a mark is always that of the decimals. */
  const [isTheirs, setTheirs] = useState(false)
  /** The metres of the last way that was known. They stay in the field without it, until another one is measured. */
  const [lastMetres, setLastMetres] = useState(storedWay?.metres ?? null)
  /** What the last tick made of a typed distance. Taking the tick back gives exactly what was there before. */
  const [swapped, setSwapped] = useState<{ from: string; to: string } | null>(null)
  /** Only the whole way is stored of a trip that was not measured, so nobody knows whether it was doubled already. */
  const [knowsBothWays, setKnowsBothWays] = useState(stored === null || storedWay !== null)

  const wanted =
    isOn && from.chosen !== null && to.chosen !== null && kind !== undefined
      ? { from: from.chosen, to: to.chosen, vehicleKind: kind }
      : null
  const { data, code } = useApi<Way>(
    async () => (wanted === null ? {} : measureWay(wanted)),
    [wanted?.from, wanted?.to, wanted?.vehicleKind],
  )
  const isAsStored = wanted === null && from.text === stored?.from && to.text === stored.to
  const way: KnownWay | null = wanted !== null ? data : isAsStored && kind === storedKind ? storedWay : null
  if (way !== null && way.metres !== lastMetres) setLastMetres(way.metres)
  if (way !== null && !knowsBothWays) setKnowsBothWays(true)

  const whole = (metres: number) => (bothWays ? metres * 2 : metres)
  // While a way is measured, the distance of another one is not shown, so that nobody sends it for this one.
  const isAsked = wanted !== null && way === null && code === null
  const oneWay = way?.metres ?? (isAsked ? null : lastMetres)
  // Turned into miles once, at the end: twice the miles of one way can be a hundredth less or more.
  const measured = oneWay === null ? null : inUnit(unit, { metres: whole(oneWay) })
  const text = typed ?? (measured === null ? '' : distanceText(measured, locale))
  // Each is known by its metres. They are what the server counts with, where the rate is by the kilometre.
  const known: Distance[] = [measured, stored && inUnit(unit, stored)].filter((one) => one !== null)
  const read = readDistance(text, unit, known)
  const between = isTwoDistances(read) && isTheirs && typed !== null ? read : null
  const distance = isTwoDistances(read) ? (between === null ? read.decimals : null) : read

  function setPlace(end: End, next: Place) {
    const now = end === 'from' ? from : to
    if (end === 'from') setFrom(next)
    else setTo(next)
    if (next.text === now.text && next.chosen === now.chosen) return
    // A field that was emptied holds nothing to keep: it waits for the next measure.
    if (typed === '') forgetDistance()
  }

  function forgetDistance() {
    setTyped(null)
    setLastMetres(null)
  }

  function typeDistance(text: string) {
    // An empty field waits for a measure that is still to come.
    setTheirs(true)
    if (text === '' && way === null) forgetDistance()
    else setTyped(text)
  }

  /** Writes a distance into the field in the place of what was typed. */
  function writeDistance(chosen: string) {
    setTheirs(false)
    setTyped(chosen)
  }

  function sayBothWays(isBoth: boolean) {
    setBothWays(isBoth)
    if (typed === null) return setSwapped(null)
    const other =
      swapped?.to === typed
        ? swapped.from
        : distance === null
          ? null
          : distanceText(times(distance, isBoth ? 2 : 0.5), locale)
    setSwapped(other === null ? null : { from: typed, to: other })
    if (other !== null) writeDistance(other)
  }

  /** The distance is the one of the way, taken from it or typed alike. */
  const isOfWay = way !== null && distance !== null && isSameDistance(distance, whole(way.metres))

  function measureOf(): Measure | null {
    if (way !== null) {
      const { hasFerry, hasToll } = way
      return { is: 'known', metres: whole(way.metres), hasFerry, hasToll, isUsed: isOfWay }
    }
    if (!isOn) return null
    if (wanted !== null) return code === null ? { is: 'asked' } : { is: 'missing', why: code }
    if (from.text.trim() === '' || to.text.trim() === '') return null
    return { is: 'missing', why: from.problem ?? to.problem ?? 'NOT_CHOSEN' }
  }

  /** What is sent: the miles that were typed, or the metres of a distance that was measured or stored. */
  function sentOf(): SentDistance | null {
    if (distance === null) return null
    const { metres, hundredthsOfMile } = distance
    return hundredthsOfMile == null || known.includes(distance) ? { metres } : { hundredthsOfMile }
  }

  return {
    ...{ from, to, setPlace, text, distance, typeDistance, bothWays, knowsBothWays, sayBothWays },
    /** What the text can mean while that is asked, and null otherwise. There is no distance meanwhile. */
    between,
    answer: (chosen: Distance) => writeDistance(distanceText(chosen, locale)),
    sent: sentOf(),
    measure: measureOf(),
    takeMeasured: () => setTyped(null),
    /** What is saved of the places, with the way that the distance comes from. */
    way: way
      ? { from: way.from, to: way.to, measured: { wayId: way.id, bothWays } }
      : { from: from.text.trim(), to: to.text.trim(), measured: null },
  }
}

const times = ({ metres, hundredthsOfMile }: Distance, count: number): Distance => ({
  metres: metres * count,
  ...(hundredthsOfMile != null && { hundredthsOfMile: hundredthsOfMile * count }),
})
