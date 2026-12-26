import { api } from '../../../api/client.ts'
import { saveAnswer } from './files.ts'

/** What an export can be downloaded as. The FEC is for France, and needs the end of the financial year. */
export type ExportFile = { format: 'csv' } | { format: 'fec'; closingDate: string } | { format: 'receipts' }

/** Saves a file of an export. Returns the code of a refusal, or null. */
export function saveExport(id: string, file: ExportFile): Promise<string | null> {
  const path = { id }
  return saveAnswer(
    file.format === 'receipts'
      ? api.GET('/api/exports/{id}/receipts', { params: { path }, parseAs: 'stream' })
      : api.GET('/api/exports/{id}/file', { params: { path, query: file }, parseAs: 'stream' }),
  )
}

/** The financial year of most companies ends with the calendar year. The person can choose another day. */
export const usualClosingDate = (moment: Date): string => `${moment.getFullYear()}-12-31`
