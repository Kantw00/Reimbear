import type { paths } from '@reimbear/api-types'
import { api, inCompany } from '../../../api/client.ts'
import type { Retention } from '../types.ts'
import type { Proof } from './ProvenDialog.tsx'

type Answer = paths['/api/privacy/erase']['post']['responses'][200]['content']['application/json']
export type Erased = Omit<Answer, 'more'>
type Due = Pick<Retention, 'reports' | 'others'>

type Options = {
  proof: Proof
  /** Called after each batch that is not the last, with all that is gone by then. */
  onBatch: (gone: Erased) => void
  /** Asked before each further batch. */
  isStopped: () => boolean
}

/**
 * How many requests follow each other at once, and how far apart the later ones begin. Each checks the password, which
 * everyone behind the same address can do thirty times a minute, to sign in as well.
 */
const AT_ONCE = 10
const PAUSE = 4000

const pause = () => new Promise((resolve) => setTimeout(resolve, PAUSE))

/**
 * Erases what the administrator was shown, batch after batch, and gives what the server said is gone. There is an
 * `error` beside it when a request was refused or had no answer: the batches before it are gone all the same. Every
 * request is for the company in which it began, and names the numbers that are left. When more reports are due than are
 * left of those that were confirmed, it stops as the server does: nobody has agreed to the others.
 */
export async function eraseInBatches(
  companyId: string,
  confirmed: Due,
  { proof, onBatch, isStopped }: Options,
): Promise<{ gone: Erased; error?: unknown }> {
  const headers = inCompany(companyId)
  const gone: Erased = { reports: 0, expenses: 0, receipts: 0 }
  let due = confirmed
  for (let batch = 1; ; batch++) {
    const { reports, others } = due
    const { data, error } = await api.POST('/api/privacy/erase', { headers, body: { reports, others, ...proof } })
    if (!data) return { gone, error }
    gone.reports += data.reports
    gone.expenses += data.expenses
    gone.receipts += data.receipts
    if (!data.more || isStopped()) return { gone }
    onBatch({ ...gone })
    if (batch >= AT_ONCE) await pause()
    const left = await api.GET('/api/privacy/retention', { headers })
    if (!left.data) return { gone, error: left.error }
    if (left.data.reports > confirmed.reports - gone.reports) return { gone, error: { code: 'CHANGED_MEANWHILE' } }
    if (isStopped()) return { gone }
    due = left.data
  }
}
