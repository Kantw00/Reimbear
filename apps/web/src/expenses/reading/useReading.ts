import type { paths } from '@reimbear/api-types'
import type { ReceiptFields } from '@reimbear/reading'
import { useEffect, useState } from 'react'
import { usePolling } from '../../api/useApi.ts'

export type StoredReceipt = paths['/api/receipts/{id}']['get']['responses'][200]['content']['application/json']

/** What was read, with the category of the company that stands for the kind of expense. */
export type ReadingFields = ReceiptFields & { categoryId?: string | null }

export type Reading = {
  /** `unread` for a receipt that nothing will read. `off` while there is nothing to say. */
  state: 'off' | 'waiting' | 'done' | 'failed' | 'unread'
  /** Why it failed, or why it waits again. */
  reason: string | null
  fields: ReadingFields | null
  /** The person has waited so long that they have most probably gone on without it. */
  isLate: boolean
  /** The answer came while the person was waiting for it. Only then does it fill in fields by itself. */
  isInTime: boolean
}

/** How long a person waits for the fields before they are better left alone. */
const PATIENCE = 20_000
const AGAIN = 2000
/** After that the server tries again after half a minute at the earliest. */
const AGAIN_WHEN_LATE = 10_000

type Options = {
  receipt: StoredReceipt | null
  /** The receipt was added on this page, and was not there when it opened. */
  isNew: boolean
  /** Whether receipts are read, or null while that is not known. */
  isOn: boolean | null
  /** Asks for the receipt again. */
  reload: () => Promise<void>
}

/** What was read on a receipt, or how far that is. */
export function useReading({ receipt, isNew, isOn, reload }: Options): Reading {
  const id = receipt?.id ?? null
  const state = stateOf(receipt, isOn)
  const isWaiting = state === 'waiting'
  const [lateId, setLateId] = useState<string | null>(null)
  const [waitedId, setWaitedId] = useState<string | null>(null)
  if (isWaiting && waitedId !== id) setWaitedId(id)
  const isLate = id !== null && lateId === id

  useEffect(() => {
    if (!isWaiting) return
    const timer = setTimeout(() => setLateId(id), PATIENCE)
    return () => clearTimeout(timer)
  }, [id, isWaiting])
  // Whoever shows the receipt asks for it while its pages are made.
  const isAsked = isWaiting && receipt?.preview.state !== 'pending'
  usePolling(reload, isAsked ? (isLate ? AGAIN_WHEN_LATE : AGAIN) : null)

  return {
    state,
    reason: receipt?.reading?.reason ?? null,
    // The server wrote them, from a reading that it had checked.
    fields: state === 'done' ? ((receipt?.reading?.fields ?? null) as ReadingFields | null) : null,
    isLate,
    isInTime: state === 'done' && !isLate && (isNew || waitedId === id),
  }
}

function stateOf(receipt: StoredReceipt | null, isOn: boolean | null): Reading['state'] {
  if (receipt === null) return 'off'
  const { reading, preview } = receipt
  if (reading !== null) return reading.state === 'running' ? 'waiting' : reading.state
  // The reading begins at the moment when the pages are ready. Without one then, there will be none.
  if (preview.state === 'pending' && isOn !== false) return isOn ? 'waiting' : 'off'
  return isOn === null ? 'off' : 'unread'
}
