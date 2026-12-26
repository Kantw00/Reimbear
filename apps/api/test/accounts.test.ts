import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { createVerifiedAccount, findAccount } from '../src/auth/accounts.ts'
import { hashToken, newToken } from '../src/auth/tokens.ts'
import { pendingInvitation, takeInvitation } from '../src/companies/invitations.ts'
import { loadConfig } from '../src/config.ts'
import { authUser, emailToken, invitation, membership, recoveryCode, session, totp } from '../src/db/auth-schema.ts'
import { createDb, type Db } from '../src/db/client.ts'
import { auditEvent } from '../src/db/schema.ts'
import { withCompany } from '../src/db/with-company.ts'
import { closeDeps, createDeps, type Deps } from '../src/deps.ts'
import {
  address,
  queuedTo,
  seedCompany,
  seedInvitation,
  seedMember,
  seedPerson,
  seedSession,
} from './support/identity.ts'
import { untilWaiting } from './support/locks.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { valid } from './valid-env.ts'

const PASSWORD = 'a password for the tests'

let database: TestDatabase
let superDb: Db
let deps: Deps
let authDb: Db
let acme: { id: string }

beforeAll(async () => {
  database = await createTestDatabase()
  superDb = createDb(database.superuserUrl)
  const config = loadConfig({ ...valid, DATABASE_URL: database.appUrl, AUTH_DATABASE_URL: database.authUrl })
  deps = createDeps(config, { error: () => {} })
  authDb = deps.authDb
})

afterAll(async () => {
  if (deps) await closeDeps(deps)
  await superDb?.$client.end()
  await database?.drop()
})

// Each test has its own company, whose administrator is Ada.
beforeEach(async () => {
  await superDb.execute('truncate auth."user", auth.company, auth.outbox cascade')
  acme = await seedCompany(superDb)
  const ada = await seedPerson(superDb, { email: 'ada@acme.test' })
  await seedMember(superDb, acme.id, ada.id, ['admin'])
})

const inAcme = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(authDb, acme.id, fn)
const take = (invitationId: string, userId: string) =>
  inAcme((tx) => takeInvitation(tx, deps, { companyId: acme.id, invitationId, userId }))
const pendingFor = (normalized: string) => inAcme((tx) => pendingInvitation(tx, normalized))

/** The memberships of a person, whatever the company. */
const membershipsOf = (userId: string) => superDb.select().from(membership).where(eq(membership.userId, userId))

const nora = () => ({ email: address('Nora@acme.test'), name: 'Nora', locale: 'fr', passwordHash: null }) as const

test('an account that was never verified gives way to whoever proves the address', async () => {
  const stranger = await seedPerson(superDb, {
    email: 'nora@acme.test',
    password: PASSWORD,
    verified: false,
    secondFactor: true,
  })
  const { cookie } = await seedSession(superDb, stranger.id, 'password')
  const token = cookie.split('=')[1] ?? ''
  expect(await deps.sessions.find(token)).toMatchObject({ userId: stranger.id })
  await superDb
    .insert(emailToken)
    .values({ tokenHash: newToken().hash, userId: stranger.id, purpose: 'verify-email', expiresAt: new Date() })

  const created = await authDb.transaction((tx) => createVerifiedAccount(tx, nora()))
  expect(created?.id).not.toBe(stranger.id)
  expect(await findAccount(authDb, 'nora@acme.test')).toEqual({
    id: created?.id,
    name: 'Nora',
    locale: 'fr',
    verified: true,
    hasPassword: false,
  })
  expect(await deps.sessions.find(token)).toBeNull()
  for (const table of [session, totp, recoveryCode, emailToken]) expect(await superDb.$count(table)).toBe(0)

  expect(await authDb.transaction((tx) => createVerifiedAccount(tx, nora()))).toBeNull()
  expect(await superDb.$count(authUser, eq(authUser.emailNormalized, 'nora@acme.test'))).toBe(1)
})

test('an account is found by its address, verified or not', async () => {
  const { id } = await seedPerson(superDb, { email: 'new@acme.test', name: 'New', password: PASSWORD, verified: false })
  expect(await findAccount(authDb, 'new@acme.test')).toEqual({
    id,
    name: 'New',
    locale: 'en',
    verified: false,
    hasPassword: true,
  })
  expect(await findAccount(authDb, 'nobody@acme.test')).toBeNull()
})

test('a verified account keeps the address as it was typed and the password that it was given', async () => {
  await authDb.transaction((tx) => createVerifiedAccount(tx, { ...nora(), passwordHash: 'hash' }))
  const [stored] = await superDb.select().from(authUser).where(eq(authUser.emailNormalized, 'nora@acme.test'))
  expect(stored).toMatchObject({ email: 'Nora@acme.test', passwordHash: 'hash', emailVerifiedAt: expect.any(Date) })
})

test('a name that could deceive is never stored', async () => {
  const input = { ...nora(), name: 'Win at https://evil.test' }
  await expect(authDb.transaction((tx) => createVerifiedAccount(tx, input))).rejects.toThrow('The name is not valid')
  expect(await findAccount(authDb, 'nora@acme.test')).toBeNull()
})

test('a stranger who signs up at the same moment does not keep the address', async () => {
  let creating: Promise<{ id: string } | null> | undefined
  await authDb.transaction(async (tx) => {
    const { email, name } = nora()
    await tx.insert(authUser).values({ email: email.address, emailNormalized: email.normalized, name })
    creating = authDb.transaction((other) => createVerifiedAccount(other, nora()))
    await untilWaiting(superDb, 1)
  })
  const created = await creating
  expect(created).not.toBeNull()
  expect(await findAccount(authDb, 'nora@acme.test')).toMatchObject({ id: created?.id, verified: true })
})

test('an account that its owner verifies while its deletion waits is kept', async () => {
  const owner = await seedPerson(superDb, { email: 'nora@acme.test', password: PASSWORD, verified: false })
  let creating: Promise<{ id: string } | null> | undefined
  await authDb.transaction(async (tx) => {
    await tx.update(authUser).set({ emailVerifiedAt: new Date() }).where(eq(authUser.id, owner.id))
    creating = authDb.transaction((other) => createVerifiedAccount(other, nora()))
    await untilWaiting(superDb, 1)
  })
  expect(await creating).toBeNull()
  expect(await findAccount(authDb, 'nora@acme.test')).toMatchObject({
    id: owner.id,
    verified: true,
    hasPassword: true,
  })
})

test('one address makes one account, however many prove it at the same time', async () => {
  const outcomes = await Promise.all(
    Array.from({ length: 5 }, () => authDb.transaction((tx) => createVerifiedAccount(tx, nora()))),
  )
  expect(outcomes.filter((created) => created !== null)).toHaveLength(1)
})

test('an invitation makes a member once, with its roles, its alert and its event', async () => {
  const late = await seedPerson(superDb, { email: 'late@acme.test' })
  const { id, token } = await seedInvitation(superDb, acme.id, 'late@acme.test', ['manager', 'admin'])
  expect(await pendingFor('late@acme.test')).toEqual({ id, roles: ['manager', 'admin'] })

  const member = await take(id, late.id)
  expect(member).toEqual({ memberId: expect.any(String), roles: ['manager', 'admin'] })
  expect(await membershipsOf(late.id)).toMatchObject([
    { id: member?.memberId, companyId: acme.id, roles: ['manager', 'admin'], origin: 'invitation', removedAt: null },
  ])
  const [accepted] = await superDb
    .select()
    .from(invitation)
    .where(eq(invitation.tokenHash, hashToken(token)))
  expect(accepted).toMatchObject({ acceptedAt: expect.any(Date), acceptedBy: late.id })
  expect(await superDb.select().from(auditEvent).where(eq(auditEvent.companyId, acme.id))).toMatchObject([
    {
      action: 'invitation.accepted',
      actorId: late.id,
      targetId: id,
      data: { memberId: member?.memberId, roles: ['manager', 'admin'] },
    },
  ])

  expect(await take(id, late.id)).toBeNull()
  expect(await pendingFor('late@acme.test')).toBeNull()
  expect(await queuedTo(superDb, 'alert-admin-added')).toEqual(['ada@acme.test', 'late@acme.test'])
})

test('an invitation without the role of administrator raises no alert', async () => {
  const late = await seedPerson(superDb, { email: 'late@acme.test' })
  const { id } = await seedInvitation(superDb, acme.id, 'late@acme.test', ['employee'])
  expect(await take(id, late.id)).toMatchObject({ roles: ['employee'] })
  expect(await queuedTo(superDb, 'alert-admin-added')).toEqual([])
})

test.each([
  ['expired', { expired: true }],
  ['revoked', { revoked: true }],
] as const)('an invitation that is %s makes no member', async (_name, options) => {
  const late = await seedPerson(superDb, { email: 'late@acme.test' })
  const { id } = await seedInvitation(superDb, acme.id, 'late@acme.test', ['admin'], options)
  expect(await take(id, late.id)).toBeNull()
  expect(await pendingFor('late@acme.test')).toBeNull()
  expect(await membershipsOf(late.id)).toEqual([])
})

test('an invitation of another company is neither found nor taken', async () => {
  const bravo = await seedCompany(superDb, { name: 'Bravo' })
  const late = await seedPerson(superDb, { email: 'late@acme.test' })
  const { id } = await seedInvitation(superDb, bravo.id, 'late@acme.test', ['admin'])
  expect(await pendingFor('late@acme.test')).toBeNull()
  expect(await take(id, late.id)).toBeNull()
  expect(await membershipsOf(late.id)).toEqual([])
})

test('a member who was removed comes back with the invited roles only', async () => {
  const former = await seedPerson(superDb, { email: 'former@acme.test' })
  const before = await seedMember(superDb, acme.id, former.id, ['admin', 'accountant'], { removed: true })
  const { id } = await seedInvitation(superDb, acme.id, 'former@acme.test', ['employee'])
  expect(await take(id, former.id)).toEqual({ memberId: before.id, roles: ['employee'] })
  expect(await membershipsOf(former.id)).toMatchObject([{ id: before.id, roles: ['employee'], removedAt: null }])
})

test('someone who already is a member keeps the roles that they have', async () => {
  const member = await seedPerson(superDb, { email: 'member@acme.test' })
  const { id: memberId } = await seedMember(superDb, acme.id, member.id, ['accountant'])
  const { id } = await seedInvitation(superDb, acme.id, 'member@acme.test', ['admin'])
  expect(await take(id, member.id)).toEqual({ memberId, roles: ['accountant'] })
  expect(await membershipsOf(member.id)).toMatchObject([{ id: memberId, roles: ['accountant'] }])
  expect(await queuedTo(superDb, 'alert-admin-added')).toEqual([])
})

test.each([
  ['whose address was never verified', { email: 'late@acme.test', verified: false }, 'was never verified'],
  ['with another address', { email: 'other@acme.test' }, 'is for another address'],
  ['with another address, never verified', { email: 'other@acme.test', verified: false }, 'was never verified'],
])('an account %s cannot take an invitation, which stays open', async (_name, person, problem) => {
  const { id: userId } = await seedPerson(superDb, person)
  const { id } = await seedInvitation(superDb, acme.id, 'late@acme.test', ['admin'])
  await expect(take(id, userId)).rejects.toThrow(problem)
  expect(await membershipsOf(userId)).toEqual([])
  expect(await pendingFor('late@acme.test')).toMatchObject({ id })
  expect(await superDb.$count(auditEvent, eq(auditEvent.companyId, acme.id))).toBe(0)
  expect(await queuedTo(superDb, 'alert-admin-added')).toEqual([])
})

test('an invitation that is taken twice at the same time makes one member', async () => {
  const late = await seedPerson(superDb, { email: 'late@acme.test' })
  const { id } = await seedInvitation(superDb, acme.id, 'late@acme.test', ['employee'])
  const outcomes = await Promise.all([take(id, late.id), take(id, late.id)])
  expect(outcomes.filter((member) => member !== null)).toHaveLength(1)
  expect(await superDb.$count(membership, eq(membership.companyId, acme.id))).toBe(2)
})
