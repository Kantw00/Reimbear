import { newToken } from '../../src/auth/tokens.ts'
import type { Db } from '../../src/db/client.ts'
import { requireSso, seedCompany, seedMember, seedPerson, seedProvider, seedSession } from './identity.ts'

const HOUR = 60
const DAY = 24 * HOUR

/**
 * People, companies and sessions that together meet every rule of the guard.
 *
 * - A requires single sign-on. Eve administers it with emergency access, and Ada without.
 * - B is administered by Bob, who has no second factor yet. Ada is an employee there.
 * - C has none of them, and Ada was removed from D.
 * - E requires single sign-on, and Eve is its emergency administrator too.
 */
export async function seedAccess(superDb: Db) {
  const company = async (name: string) => (await seedCompany(superDb, { name })).id
  const [A, B, C, D, E] = [
    await company('A'),
    await company('B'),
    await company('C'),
    await company('D'),
    await company('E'),
  ]
  const ada = await seedPerson(superDb, { email: 'ada@a.test', secondFactor: true })
  const bob = await seedPerson(superDb, { email: 'bob@b.test' })
  const eve = await seedPerson(superDb, { email: 'eve@a.test', secondFactor: true })
  await seedMember(superDb, A, eve.id, ['admin'], { emergencyAccess: true })
  await seedMember(superDb, A, ada.id, ['admin'])
  await seedMember(superDb, B, bob.id, ['admin'])
  await seedMember(superDb, B, ada.id, ['employee'])
  await seedMember(superDb, D, ada.id, ['employee'], { removed: true })
  await seedMember(superDb, E, eve.id, ['admin'], { emergencyAccess: true })
  const provider = await seedProvider(superDb, A, { tested: true, verifiedDomain: 'a.test' })
  await seedProvider(superDb, E, { tested: true, verifiedDomain: 'e.test' })
  await requireSso(superDb, A)
  await requireSso(superDb, E)

  const sso = { providerId: provider.id, companyId: A }
  const sessions = {
    pending: await seedSession(superDb, ada.id, 'password'),
    full: await seedSession(superDb, ada.id, 'password+totp'),
    full7d: await seedSession(superDb, ada.id, 'password+totp', { createdMinutesAgo: 7 * DAY }),
    sso: await seedSession(superDb, ada.id, 'saml', { sso }),
    sso12h: await seedSession(superDb, ada.id, 'saml', { sso, createdMinutesAgo: 12 * HOUR }),
    stale: await seedSession(superDb, ada.id, 'password+totp', { idleExpired: true }),
    revoked: await seedSession(superDb, ada.id, 'password+totp', { revoked: true }),
    bob: await seedSession(superDb, bob.id, 'password'),
    eve: await seedSession(superDb, eve.id, 'password+totp'),
    eve2: await seedSession(superDb, eve.id, 'password+totp'),
  }

  /** The `Cookie` header of a session. `unknown` is a well-formed token that no session has. */
  const cookieOf = (name: string | undefined): string | undefined => {
    if (name === undefined) return undefined
    if (name === 'unknown') return sessions.full.cookie.replace(/=.*$/, `=${newToken().token}`)
    if (!Object.hasOwn(sessions, name)) throw new Error(`There is no session ${name}`)
    return sessions[name as keyof typeof sessions].cookie
  }

  return { companies: { A, B, C, D, E }, ada, bob, eve, sessions, cookieOf }
}
