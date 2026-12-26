import type { paths } from '@reimbear/api-types'
import { api } from '../../../api/client.ts'
import { saveAnswer } from '../Exports/files.ts'

/** A payment as the server lists it: prepared, or closed. */
export type Payment = paths['/api/payments']['get']['responses'][200]['content']['application/json']['batches'][number]

/** The currencies whose banks take the format pain.001. The others get a list for a spreadsheet. */
const PAIN_CURRENCIES = ['CHF', 'EUR']

/** The kind of file that a new payment in this currency gets. */
export const fileKindOf = (currency: string): Payment['fileKind'] =>
  PAIN_CURRENCIES.includes(currency) ? 'pain.001' : 'csv'

/** Saves the file for the bank: the same one each time. Returns the code of a refusal, or null. */
export function savePayment(id: string): Promise<string | null> {
  return saveAnswer(api.GET('/api/payments/{id}/file', { params: { path: { id } }, parseAs: 'stream' }))
}

/** Those whom the end of a payment is told to: everyone in it, but not whoever says that it is paid. */
export const toldBy = ({ payments }: Payment, userId: string | undefined) =>
  payments.filter(({ person }) => person.userId !== userId)
