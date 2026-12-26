import { currentCompanyId, currentUserId, reportRefusal } from './client.ts'
import { codeOf } from './errors.ts'

const RECEIPTS = '/api/receipts'
/** The longest file name that the API keeps. */
const NAME_LENGTH = 200

/** What the browser does not always know by itself: many have no type for a HEIC photo. */
const TYPES = new Map([
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['png', 'image/png'],
  ['webp', 'image/webp'],
  ['pdf', 'application/pdf'],
  ['heic', 'image/heic'],
  ['heif', 'image/heif'],
])

/** The type of a file: what the browser says, else what its name says. The server looks at the bytes. */
export function mediaTypeOf(file: File): string {
  const extension = file.name.split('.').at(-1)?.toLowerCase() ?? ''
  return file.type || (TYPES.get(extension) ?? 'application/octet-stream')
}

/** An upload that did not arrive. `codeOf` gives its code, as for any other refusal. */
class UploadError extends Error {
  readonly code: string

  constructor(code: string) {
    super(`The upload failed: ${code}`)
    this.code = code
  }
}

type UploadOptions = {
  /** Called with how much has left, from 0 to 1. */
  onProgress?: (share: number) => void
  /** Stops the upload. The promise then fails with the reason of the signal. */
  signal?: AbortSignal
}

type Receipt = { id: string; sameFileAs: string | null }

/**
 * The id of each file that is not known to have arrived. The answer can be lost after the receipt is stored: sent again
 * with the same id, the file makes no second one.
 */
const pendingIds = new WeakMap<File, string>()

/**
 * Sends a receipt as it is. `sameFileAs` is another receipt with the same content. When it fails, call it again with
 * the same `File`.
 */
export async function uploadReceipt(file: File, options: UploadOptions = {}): Promise<Receipt> {
  const id = pendingIds.get(file) ?? crypto.randomUUID()
  pendingIds.set(file, id)
  // The end of a long name has its extension.
  const query = new URLSearchParams({ id, name: file.name.slice(-NAME_LENGTH) })
  try {
    const receipt = await send(`${RECEIPTS}?${query}`, file, options)
    pendingIds.delete(file)
    return receipt
  } catch (error) {
    // The id stands for something else, and would be refused each time.
    if (codeOf(error) === 'ID_ALREADY_USED') pendingIds.delete(file)
    throw error
  }
}

/** `fetch` cannot tell how much of a body has left, so this is the older kind of request. */
function send(address: string, file: File, { onProgress, signal }: UploadOptions): Promise<Receipt> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason)
      return
    }
    const request = new XMLHttpRequest()
    const companyId = currentCompanyId()
    const userId = currentUserId()
    const stop = () => request.abort()

    const fail = (code: string) => {
      signal?.removeEventListener('abort', stop)
      reportRefusal({ code, path: RECEIPTS, companyId })
      reject(new UploadError(code))
    }
    request.upload.addEventListener('progress', ({ lengthComputable, loaded, total }) => {
      if (lengthComputable) onProgress?.(loaded / total)
    })
    request.addEventListener('load', () => {
      const answer = parse(request.responseText)
      // The receipt is that of the person before, and so is the page that waits for it.
      if (userId !== null && userId !== currentUserId()) {
        fail('SESSION_CHANGED')
        return
      }
      if (request.status < 200 || request.status > 299 || !isReceipt(answer)) {
        fail(codeOf(answer))
        return
      }
      signal?.removeEventListener('abort', stop)
      resolve({ id: answer.id, sameFileAs: answer.sameFileAs ?? null })
    })
    request.addEventListener('error', () => fail('UNKNOWN'))
    request.addEventListener('abort', () => reject(signal?.reason))
    signal?.addEventListener('abort', stop, { once: true })

    request.open('POST', address)
    request.setRequestHeader('Content-Type', mediaTypeOf(file))
    if (companyId !== null) request.setRequestHeader('X-Company-Id', companyId)
    if (userId !== null) request.setRequestHeader('X-User-Id', userId)
    request.send(file)
  })
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/** A proxy can answer 200 with a page of its own, and the receipt is then nowhere. */
function isReceipt(answer: unknown): answer is Receipt {
  return typeof answer === 'object' && answer !== null && 'id' in answer && typeof answer.id === 'string'
}
