import { and, eq, isNull } from 'drizzle-orm'
import { membership } from '../db/auth-schema.ts'
import { withPerson } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { parseEmail } from './email-address.ts'
import { companiesKnowing, providersOfDomain } from './sso/providers.ts'

const RESET_EMAILS = { name: 'forgot:account', max: 3, windowSeconds: 3_600 }

/**
 * Has a link to choose a password sent to an address, in the form that `parseEmail` calls `normalized`, unless it got
 * three of them in the last hour. Nothing here tells whether anyone has the address: that is looked up afterwards.
 * `invitedTo` is the company of a valid invitation with which the link was asked for.
 */
export async function askForPasswordLink(
  { authDb, limiter, outbox }: Deps,
  email: string,
  invitedTo?: string,
): Promise<{ allowed: boolean; retryAfter: number }> {
  const { allowed, retryAfter } = await limiter.hit(RESET_EMAILS, email)
  if (allowed) {
    const work = { kind: 'password-forgot', email, ...(invitedTo !== undefined && { invitedTo }) } as const
    await authDb.transaction((tx) => outbox.queueWork(tx, work))
    outbox.dispatchSoon()
  }
  return { allowed, retryAfter }
}

/**
 * The companies that a person enters through a provider, by id, with their names: an enabled provider answers for the
 * domain of their address, which the company proved to own, or knows them from a sign-in. The second counts by itself,
 * because an account keeps its address when the provider gives another one, and an old domain can end up in other hands.
 * A first password that came by a link to the mailbox is no way round such a provider.
 */
export async function companiesThroughProvider(
  { authDb }: Deps,
  person: { id: string; emailNormalized: string },
): Promise<Map<string, string>> {
  const domain = parseEmail(person.emailNormalized)?.domain
  const answering = domain === undefined ? [] : await providersOfDomain(authDb, domain)
  const knowing = await companiesKnowing(authDb, person.id)
  return new Map([...answering, ...knowing].map(({ companyId, companyName }) => [companyId, companyName]))
}

/**
 * For someone without a password: the names of the companies through whose provider they sign in instead of choosing
 * one, or null when a password would be of use. It is as soon as one of their companies, or the one that invited them,
 * is not entered through a provider.
 */
export async function companiesToSignInThrough(
  deps: Deps,
  person: { id: string; emailNormalized: string },
  invitedTo: string | undefined,
): Promise<string[] | null> {
  const throughProvider = await companiesThroughProvider(deps, person)
  if (throughProvider.size === 0) return null
  const own = await withPerson(deps.authDb, person.id, (tx) =>
    tx
      .select({ id: membership.companyId })
      .from(membership)
      .where(and(eq(membership.userId, person.id), isNull(membership.removedAt))),
  )
  const companies = [...own.map(({ id }) => id), ...(invitedTo === undefined ? [] : [invitedTo])]
  if (companies.some((id) => !throughProvider.has(id))) return null
  const names = companies.flatMap((id) => throughProvider.get(id) ?? [])
  return [...new Set(names.length > 0 ? names : throughProvider.values())]
}
