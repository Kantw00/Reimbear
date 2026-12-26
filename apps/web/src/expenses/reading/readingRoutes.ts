import type { paths } from '@reimbear/api-types'
import { api } from '../../api/client.ts'

/**
 * What everyone knows of the reading of receipts. The state, the key, the limits and the months are only there for those
 * who manage the settings or read the activity.
 */
export type ReadingStatus = paths['/api/reading']['get']['responses'][200]['content']['application/json']
export type KeyState = NonNullable<ReadingStatus['state']>
export type Month = NonNullable<ReadingStatus['months']>[number]
export type Budget = Required<paths['/api/reading']['patch']['requestBody']['content']['application/json']>

export const readStatus = () => api.GET('/api/reading')
export const saveKey = (key: string) => api.PUT('/api/reading/key', { body: { key } })
export const testKey = () => api.POST('/api/reading/test')
export const saveBudget = (budget: Partial<Budget>) => api.PATCH('/api/reading', { body: budget })
/** The person has read who receives the images. Before that the server sends none of theirs. */
export const saySeen = () => api.POST('/api/reading/seen')

/** The name of the company that reads the receipts, as people know it. */
export const providerName = (provider: string): string => (provider === 'anthropic' ? 'Anthropic' : provider)
