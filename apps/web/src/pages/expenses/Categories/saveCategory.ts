import { isCountry, type Level } from '@reimbear/core'
import { api } from '../../../api/client.ts'
import { codeOf } from '../../../api/errors.ts'
import type { Category, SpendingRule } from '../configure/types.ts'
import { changeRule, removeRule } from '../Rules/ruleDraft.ts'

/** What a person can change of a category. */
export type CategoryFields = Pick<Category, 'name' | 'kind' | 'needsAttendees'> &
  Required<Pick<Category, 'account' | 'accountName' | 'vatAccount' | 'vatAccountName'> & { vatRecoveryPercent: number }>

/**
 * A category as the server makes it when nothing else is said. Where we have no rules, nothing is claimed back until the
 * accounting of the company says so.
 */
export const newCategory = (country: string): CategoryFields => ({
  name: '',
  kind: null,
  needsAttendees: false,
  account: null,
  accountName: null,
  vatAccount: null,
  vatAccountName: null,
  vatRecoveryPercent: isCountry(country) ? 100 : 0,
})

export function fieldsOf(category: Category): CategoryFields {
  const { name, kind, needsAttendees, vatRecoveryPercent = 100 } = category
  const { account = null, accountName = null, vatAccount = null, vatAccountName = null } = category
  return { name, kind, needsAttendees, account, accountName, vatAccount, vatAccountName, vatRecoveryPercent }
}

/**
 * Only what differs: someone else may have changed the rest meanwhile, and an accountant who sends a name is refused.
 */
export function changedFields<Fields extends object>(before: Fields, after: Fields): Partial<Fields> {
  const keys = (Object.keys(after) as (keyof Fields)[]).filter((key) => after[key] !== before[key])
  return Object.fromEntries(keys.map((key) => [key, after[key]])) as Partial<Fields>
}

/** Writes a category. `saved` is what the server holds of it, or null for a new one in this country. Gives the code of a refusal. */
export async function saveCategory(
  id: string,
  saved: CategoryFields | null,
  fields: CategoryFields,
  country: string,
): Promise<string | null> {
  let changes = changedFields(saved ?? newCategory(country), fields)
  if (saved === null) {
    const { error, response } = await api.POST('/api/categories', { body: { ...changes, id, name: fields.name } })
    if (error) return codeOf(error)
    if (response.status !== 200) return null
    // 200 instead of 201: the answer to an earlier try was lost, and the server kept what that one said.
    changes = fields
  }
  if (Object.keys(changes).length === 0) return null
  const { error } = await api.PATCH('/api/categories/{id}', { params: { path: { id } }, body: changes })
  return error ? codeOf(error) : null
}

export type Limit = { amount: number; level: Level }

/** Writes, changes or removes the limit of a category. Gives the code of a refusal. */
export async function saveLimit(
  { categoryId, newId }: { categoryId: string; newId: string },
  saved: SpendingRule | undefined,
  limit: Limit | null,
): Promise<string | null> {
  if (saved === undefined) {
    if (limit === null) return null
    const { error, response } = await api.POST('/api/rules', {
      body: { id: newId, kind: 'limit', categoryId, ...limit },
    })
    if (error) return codeOf(error)
    // As for the category: the server kept what an earlier try said.
    return response.status === 200 ? changeRule(newId, limit) : null
  }
  if (limit === null) return removeRule(saved)
  return changeRule(saved.id, changedFields<Limit>({ amount: saved.amount ?? 0, level: saved.level }, limit), saved)
}
