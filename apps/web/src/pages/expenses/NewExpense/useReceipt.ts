import { useCallback, useState } from 'react'
import { api } from '../../../api/client.ts'
import { codeOf } from '../../../api/errors.ts'
import { uploadReceipt } from '../../../api/upload.ts'
import { useApi, usePolling } from '../../../api/useApi.ts'

/** How long to wait before asking again for the pages of a receipt that is being prepared. */
const AGAIN = 2000

type Upload = {
  /** The file on this device, shown before the server has its pages. */
  file: File | null
  state: 'none' | 'sending' | 'failed'
  /** How much has left, from 0 to 1. */
  share: number
  code: string | null
  /** The same file was already added once. */
  isKnown: boolean
}

const NOTHING: Upload = { file: null, state: 'none', share: 0, code: null, isKnown: false }

async function readReceipt(id: string | null) {
  if (id === null) return {}
  const { data, error } = await api.GET('/api/receipts/{id}', { params: { path: { id } } })
  return { data, error }
}

type Options = {
  /** What has to be told to the server before a file leaves. */
  beforeSending: () => Promise<void>
  onStored: (id: string) => void
}

/** The receipt beside the fields: the file while it leaves, then what the server made of it. */
export function useReceipt(id: string | null, { beforeSending, onStored }: Options) {
  const [upload, setUpload] = useState(NOTHING)
  const { data, reload } = useApi(() => readReceipt(id), [id])
  usePolling(reload, data?.preview.state === 'pending' ? AGAIN : null)

  const send = useCallback(
    async (file: File) => {
      setUpload({ ...NOTHING, file, state: 'sending' })
      const tell = (next: Partial<Upload>) => setUpload((now) => (now.file === file ? { ...now, ...next } : now))
      try {
        await beforeSending()
        const receipt = await uploadReceipt(file, { onProgress: (share) => tell({ share }) })
        tell({ state: 'none', isKnown: receipt.sameFileAs !== null })
        onStored(receipt.id)
      } catch (error) {
        tell({ state: 'failed', code: codeOf(error) })
      }
    },
    [beforeSending, onStored],
  )

  /** Goes on with the receipt that was there before, or with none. */
  const forget = useCallback(() => setUpload(NOTHING), [])
  return { ...upload, receipt: data, reload, send, forget }
}
