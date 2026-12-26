import { useCallback, useState } from 'react'
import { api } from '../../api/client.ts'
import { useApi } from '../../api/useApi.ts'
import { type ReadingStatus, readStatus, saySeen } from './readingRoutes.ts'

export type Reader = {
  /** Null until it is known. */
  status: ReadingStatus | null
  /** The server has said whether receipts are read, or that could not be asked. No receipt is added before. */
  isAnswered: boolean
  /**
   * To call before a receipt is sent, on a page that shows `WhatIsSent`. The server reads no receipt of a person who
   * has not seen that text, so without an answer the receipt is saved and not read.
   */
  sayShown: () => Promise<void>
}

/** Whether the receipts of the company are read, and by whom. */
export function useReader(): Reader {
  const { data: status, code } = useApi(readStatus, [])
  const { data: me } = useApi(() => api.GET('/api/people/me'), [])
  const [isSaid, setSaid] = useState(false)
  const isNeeded = status?.on === true && me?.readingSeen !== true && !isSaid
  const sayShown = useCallback(async () => {
    if (!isNeeded) return
    const { error } = await saySeen()
    if (error === undefined) setSaid(true)
  }, [isNeeded])
  return { status, isAnswered: status !== null || code !== null, sayShown }
}
