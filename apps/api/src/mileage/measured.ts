import { isSameDistance } from '@reimbear/core'
import type { MeasuredTrip, MileageTripRow } from '../db/expense-schema.ts'
import type { Finding } from '../reports/shapes.ts'

/** What a trip says of the way that its distance comes from. One that was sent before ways existed has neither column. */
export function measuredOf({
  wayId,
  measured,
}: Partial<Pick<MileageTripRow, 'wayId' | 'measured'>>): (MeasuredTrip & { wayId: string }) | null {
  return wayId && measured ? { wayId, ...measured } : null
}

/**
 * What whoever approves is told of the distance of a trip: that it is not the one that was measured, with both, or that
 * it was typed where a service works. Where none works that is every trip, and says nothing.
 */
export function distanceFindings(trip: MileageTripRow, isMeasuring: boolean): Finding[] {
  const measured = measuredOf(trip)
  if (!measured) return trip.measurable && isMeasuring ? [flag('distance-not-measured')] : []
  if (isSameDistance(trip, measured.metres)) return []
  const field = { field: 'distance', read: String(measured.metres), sent: String(trip.metres) } as const
  return [{ ...flag('distance-changed'), detail: { fields: [field] } }]
}

const flag = (kind: 'distance-changed' | 'distance-not-measured'): Finding => ({
  kind,
  level: 'warn',
  rule: null,
  otherExpenseId: null,
  explanation: null,
})
