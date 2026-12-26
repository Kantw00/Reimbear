import { api } from '../../api/client.ts'
import { codeOf } from '../../api/errors.ts'

/** After any other refusal than one of these, the next expense would be refused too. */
const ABOUT_IT = [400, 409, 422]

type Refused = { code: string; isAboutIt: boolean }

/** Deletes an expense of the person. One that is gone already, as when an answer was lost, is no refusal. */
export async function deleteExpense(id: string, headers: Record<string, string> = {}): Promise<Refused | null> {
  const { error, response } = await api.DELETE('/api/expenses/{id}', { headers, params: { path: { id } } })
  if (error === undefined || codeOf(error) === 'NOT_FOUND') return null
  return { code: codeOf(error), isAboutIt: ABOUT_IT.includes(response.status) }
}
