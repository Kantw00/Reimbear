import { type MileageRule, mileageAmount } from '@reimbear/core'
import type { Estimate } from './trip.ts'

type Rule = Estimate['rule']
type Way = { metres: number; metresBefore: number }
type Band = { upToKm: number | null; perKm: string; plus: string }
export type Part =
  | { kind: 'distance'; metres: number; perKm: string; amount: number }
  /** Where two bands do not join: the year is worth this much more once it passes `at` metres. */
  | { kind: 'step'; at: number; amount: number }

const bandsOf = (rule: Rule): Band[] =>
  rule.kind === 'scale' ? rule.bands : [{ upToKm: null, perKm: rule.perKm, plus: '0' }]

/**
 * The lines that explain an amount: one for each band of the yearly scale that the trip covers, with the step between
 * two of them where the scale has one, or a single line. They add up to the amount that the server gives, because both
 * count with the same function.
 */
export function partsOf(rule: Rule, { metres, metresBefore }: Way): Part[] {
  const end = metresBefore + (rule.roundsUpKilometre ? Math.ceil(metres / 1_000) * 1_000 : metres)
  const parts: Part[] = []
  let from = metresBefore
  let previous: Band | null = null
  for (const band of bandsOf(rule)) {
    const { upToKm, perKm } = band
    const start = (previous?.upToKm ?? 0) * 1_000
    const part = Math.min(end, upToKm === null ? end : upToKm * 1_000) - from
    if (part > 0) {
      const step: number = previous && from === start ? yearBy(rule, band, start) - yearBy(rule, previous, start) : 0
      if (step !== 0) parts.push({ kind: 'step', at: start, amount: step })
      const amount = mileageAmount(ruleOf(rule), { metres: part, metresBefore: from }) - step
      parts.push({ kind: 'distance', metres: part, perKm, amount })
      from += part
    }
    previous = band
  }
  return parts
}

/** The server gives the currency as any text, and only ever one of those that a company can have. */
const ruleOf = (rule: Rule) => rule as MileageRule

/** What a year of this distance would be worth by one band alone. */
function yearBy(rule: Rule, band: Band, metres: number): number {
  const alone = { ...rule, kind: 'scale' as const, bands: [{ ...band, upToKm: null }] }
  return mileageAmount(ruleOf(alone), { metres, metresBefore: 0 })
}

export type Year = {
  before: number
  after: number
  /** Where the rate changes next, seen from before the trip, or null when it does not any more. */
  boundary: number | null
  /** Whether a kilometre pays more after that. */
  paysMore: boolean
}

/** The kilometres of the year on the scale, before a trip and with it. */
export function yearOf(rule: Rule, { metres, metresBefore }: Way): Year {
  const bands = bandsOf(rule)
  const index = bands.findIndex(({ upToKm }) => upToKm === null || metresBefore < upToKm * 1_000)
  const [band, next] = [bands[index], bands[index + 1]]
  const boundary = band?.upToKm && next ? band.upToKm * 1_000 : null
  const paysMore = Number(next?.perKm) > Number(band?.perKm)
  return { before: metresBefore, after: metresBefore + metres, boundary, paysMore }
}
