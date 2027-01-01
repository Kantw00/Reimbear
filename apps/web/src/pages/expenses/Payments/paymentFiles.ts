import type { paths } from '@reimbear/api-types'
import { api } from '../../../api/client.ts'
import { saveAnswer } from '../Exports/files.ts'

/** A payment as the server lists it: prepared, or closed. */
export type Payment = paths['/api/payments']['get']['responses'][200]['content']['application/json']['batches'][number]

/** What the words on a page are about: a file for the bank, a list that someone types from, or both in one. */
export type Papers = 'file' | 'list' | 'both'

export const papersOf = (kind: Payment['fileKind']): Papers =>
  kind === 'csv' ? 'list' : kind === 'pain.001' ? 'file' : 'both'

/** What a payment of these people needs. `hasBankFile` tells where nobody in it is paid from an account. */
export function papersFor(ways: readonly ('file' | 'list' | null)[], hasBankFile: boolean): Papers {
  const isInList = ways.includes('list')
  if (isInList && ways.includes('file')) return 'both'
  return isInList || !hasBankFile ? 'list' : 'file'
}

/** The button for the papers, and what has to be done with them, as keys of `accounting.payment.ready`. */
export const SEND = { file: 'send', list: 'sendList', both: 'sendBoth' } as const

/** Saves the file of a payment: the same one each time. Returns the code of a refusal, or null. */
export function savePayment(id: string): Promise<string | null> {
  return saveAnswer(api.GET('/api/payments/{id}/file', { params: { path: { id } }, parseAs: 'stream' }))
}

/** Those whom the end of a payment is told to: everyone in it, but not whoever says that it is paid. */
export const toldBy = ({ payments }: Payment, userId: string | undefined) =>
  payments.filter(({ person }) => person.userId !== userId)
