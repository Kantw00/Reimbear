import { useEffect, useState } from 'react'
import { api } from '../../../api/client.ts'
import { useApi } from '../../../api/useApi.ts'
import type { Estimate, SentDistance, Vehicle } from './trip.ts'

/** Long enough for a distance to be typed, too short to be a wait. */
const PAUSE = 300

type Wanted = {
  /** The stored trip that the form changes: it keeps its vehicle, even a removed one, and its place in the year. */
  expenseId: string | undefined
  vehicle: Vehicle | undefined
  spentOn: string | null
  distance: SentDistance | null
}

export type EstimateState = {
  estimate: Estimate | null
  /** Why there is none, when the server refused. */
  code: string | null
  loading: boolean
  retry: () => Promise<void>
}

/** What the server would pay for the trip as it is in the form, asked at each pause in the typing. */
export function useEstimate({ expenseId, vehicle, spentOn, distance }: Wanted): EstimateState {
  const isWhole = vehicle !== undefined && spentOn !== null && distance !== null
  // As one text, so that it can be compared. The class of a vehicle and its motor change the rate.
  const wanted = isWhole
    ? JSON.stringify([{ expenseId, vehicleId: vehicle.id, spentOn, ...distance }, vehicle.optionId, vehicle.electric])
    : null
  const [asked, setAsked] = useState(wanted)
  useEffect(() => {
    const timer = setTimeout(() => setAsked(wanted), PAUSE)
    return () => clearTimeout(timer)
  }, [wanted])

  const { data, code, loading, reload } = useApi<Estimate>(async () => {
    if (asked === null) return {}
    const [body] = JSON.parse(asked)
    return api.POST('/api/mileage/estimate', { body })
  }, [asked])
  if (wanted === null || wanted !== asked) {
    return { estimate: null, code: null, loading: wanted !== null, retry: reload }
  }
  return { estimate: code === null ? data : null, code, loading, retry: reload }
}
