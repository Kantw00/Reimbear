import type { Role } from '@reimbear/core'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { resolveSsoIdentity, type SsoAssertion, SsoRefused } from '../src/auth/sso/linking.ts'
import { loadProvider, type ProviderRow, verifiedDomainsOf } from '../src/auth/sso/providers.ts'
import { loadConfig } from '../src/config.ts'
import { authUser, invitation, membership, session, ssoIdentity } from '../src/db/auth-schema.ts'
import { createDb, type Db } from '../src/db/client.ts'
import { auditEvent } from '../src/db/schema.ts'
import { withCompany } from '../src/db/with-company.ts'
import { closeDeps, createDeps, type Deps } from '../src/deps.ts'
import type { Locale } from '../src/jobs/email.ts'
import {
  queuedEmails,
  queuedTo,
  seedCompany,
  seedInvitation,
  seedMember,
  seedPerson,
  seedProvider,
  seedSession,
} from './support/identity.ts'
import { insertDomain } from './support/identity-rows.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { valid } from './valid-env.ts'

const PASSWORD = 'a password for the tests'

let database: TestDatabase
let superDb: Db
let deps: Deps
let acme: { id: string }
let admin: { id: string; email: string }
let provider: { id: string }

beforeAll(async () => {
  database = await createTestDatabase()
  superDb = createDb(database.superuserUrl)
  const config = loadConfig({ ...valid, DATABASE_URL: database.appUrl, AUTH_DATABASE_URL: database.authUrl })
  deps = createDeps(config, { error: () => {} })
})

afterAll(async () => {
  if (deps) await closeDeps(deps)
  await superDb?.$client.end()
  await database?.drop()
})

// Each test has its own Acme, whose provider has the verified domain acme.test and the unverified domain example.com.
beforeEach(async () => {
  await superDb.execute('truncate auth."user", auth.company, auth.outbox cascade')
  acme = await seedCompany(superDb)
  provider = await seedProvider(superDb, acme.id, { verifiedDomain: 'acme.test' })
  await insertDomain(superDb, { id: provider.id, companyId: acme.id }, 'example.com', { verified: false })
  admin = await seedPerson(superDb, { email: 'ada@acme.test' })
  await seedMember(superDb, acme.id, admin.id, ['admin'])

  await seedPerson(superDb, { email: 'verified@acme.test', locale: 'de' })
  await seedPerson(superDb, { email: 'unverified@acme.test', password: PASSWORD, verified: false })
  await seedPerson(superDb, { email: 'known@example.com', password: PASSWORD })
  const linked = await seedPerson(superDb, { email: 'linked@acme.test' })
  await seedMember(superDb, acme.id, linked.id, ['employee'])
  await superDb.insert(ssoIdentity).values({ providerId: provider.id, subject: 'known', userId: linked.id })
  for (const email of ['removed@acme.test', 'back@acme.test']) {
    const former = await seedPerson(superDb, { email })
    await seedMember(superDb, acme.id, former.id, ['admin'], { removed: true })
  }
  await seedInvitation(superDb, acme.id, 'back@acme.test', ['employee'])
  await seedInvitation(superDb, acme.id, 'invited@acme.test', ['admin'])
  await seedInvitation(superDb, acme.id, 'late@acme.test', ['admin'], { expired: true })
})

/** Signs in at the provider as the product does, in one transaction. */
async function resolve(
  assertion: SsoAssertion,
  changes: Partial<ProviderRow> = {},
  locale: Locale | null = null,
): Promise<{ userId: string; created: boolean; linked: boolean } | { refused: string }> {
  try {
    return await withCompany(deps.authDb, acme.id, async (tx) => {
      const row = await loadProvider(tx, provider.id)
      if (!row) throw new Error('The provider was not found')
      return resolveSsoIdentity(tx, deps, { ...row, ...changes }, assertion, locale)
    })
  } catch (error) {
    if (error instanceof SsoRefused) return { refused: error.code }
    throw error
  }
}

/** What the provider says of a person who signs in for the first time. */
const assertionFor = (email: string): SsoAssertion => ({
  subject: `subject of ${email}`,
  email,
  emailVerified: true,
  name: null,
})

async function accountOf(email: string): Promise<typeof authUser.$inferSelect> {
  const [account] = await superDb.select().from(authUser).where(eq(authUser.emailNormalized, email))
  if (!account) throw new Error(`${email} has no account`)
  return account
}

const nameByEmail = async (email: string) => (await accountOf(email)).name
const localeByEmail = async (email: string) => (await accountOf(email)).locale
const accountsWith = (email: string) => superDb.$count(authUser, eq(authUser.emailNormalized, email))
const identitiesOf = async (email: string) =>
  superDb.$count(ssoIdentity, eq(ssoIdentity.userId, (await accountOf(email)).id))

async function memberByEmail(email: string) {
  const { id } = await accountOf(email)
  const [member] = await superDb
    .select()
    .from(membership)
    .where(and(eq(membership.userId, id), eq(membership.companyId, acme.id)))
  return member
}
const rolesByEmail = async (email: string): Promise<Role[] | undefined> => (await memberByEmail(email))?.roles

const events = () => superDb.select().from(auditEvent).where(eq(auditEvent.companyId, acme.id)).orderBy(auditEvent.seq)

test.each<[string, Partial<SsoAssertion>, object]>([
  ['no address', { subject: 's1', email: null }, { refused: 'EMAIL_REQUIRED' }],
  ['two addresses in one', { subject: 's1', email: 'victim@other.test, x@acme.test' }, { refused: 'EMAIL_REQUIRED' }],
  ['a list of addresses', { subject: 's1', email: ['new@acme.test', 'x@acme.test'] }, { refused: 'EMAIL_REQUIRED' }],
  ['no subject', { subject: '', email: 'new@acme.test' }, { refused: 'SUBJECT_INVALID' }],
  ['a subject that is too long', { subject: 's'.repeat(513), email: 'new@acme.test' }, { refused: 'SUBJECT_INVALID' }],
  ['a subject that cannot be stored', { subject: 's\0', email: 'new@acme.test' }, { refused: 'SUBJECT_INVALID' }],
  ['a subject that is not text', { subject: 's\ud800', email: 'new@acme.test' }, { refused: 'SUBJECT_INVALID' }],
  ['the longest subject', { subject: '\u{1f43b}'.repeat(512), email: 'new@acme.test' }, { created: true }],
  [
    'an address the provider says is unverified',
    { subject: 's1', email: 'new@acme.test', emailVerified: false },
    { refused: 'EMAIL_NOT_VERIFIED_BY_PROVIDER' },
  ],
  [
    'the same, said in text',
    { subject: 's1', email: 'new@acme.test', emailVerified: 'false' },
    { refused: 'EMAIL_NOT_VERIFIED_BY_PROVIDER' },
  ],
  [
    'an address outside the verified domain',
    { subject: 's1', email: 'ceo@other.test' },
    { refused: 'EMAIL_DOMAIN_NOT_ALLOWED' },
  ],
  [
    'a subdomain of the verified domain',
    { subject: 's1', email: 'new@mail.acme.test' },
    { refused: 'EMAIL_DOMAIN_NOT_ALLOWED' },
  ],
  [
    'a linked person with an address outside the verified domain',
    { subject: 'known', email: 'linked@other.test' },
    { refused: 'EMAIL_DOMAIN_NOT_ALLOWED' },
  ],
  ['a new person', { subject: 's2', email: 'new@acme.test' }, { created: true, linked: true }],
  [
    'an existing account whose address is verified',
    { subject: 's3', email: 'verified@acme.test' },
    { created: false, linked: true },
  ],
  [
    'an address that a stranger registered and never verified',
    { subject: 's4', email: 'unverified@acme.test' },
    { created: true, linked: true },
  ],
  [
    'a linked person who comes back',
    { subject: 'known', email: 'linked@acme.test' },
    { created: false, linked: false },
  ],
  [
    'a linked person under another subject',
    { subject: 'other', email: 'linked@acme.test' },
    { refused: 'SUBJECT_CHANGED' },
  ],
  ['a removed member', { subject: 's5', email: 'removed@acme.test' }, { refused: 'MEMBERSHIP_REMOVED' }],
  ['a removed member who was invited again', { subject: 's6', email: 'back@acme.test' }, { created: false }],
])('%s', async (_name, assertion, expected) => {
  expect(await resolve({ subject: 's1', email: null, emailVerified: null, name: null, ...assertion })).toMatchObject(
    expected,
  )
})

test('an unverified domain never links to an existing account', async () => {
  expect(await resolve(assertionFor('known@example.com'))).toEqual({ refused: 'EMAIL_DOMAIN_NOT_ALLOWED' })
  expect(await identitiesOf('known@example.com')).toBe(0)
})

test('the first sign-in creates an employee, a pending invitation gives its roles, and without provisioning nobody joins', async () => {
  await resolve(assertionFor('new@acme.test'))
  expect([await rolesByEmail('new@acme.test'), await nameByEmail('new@acme.test')]).toEqual([['employee'], 'new'])
  await resolve(assertionFor('invited@acme.test'))
  expect([await rolesByEmail('invited@acme.test'), await queuedTo(superDb, 'alert-admin-added')]).toEqual([
    ['admin'],
    [admin.email, 'invited@acme.test'],
  ])
  await resolve(assertionFor('late@acme.test'))
  expect(await rolesByEmail('late@acme.test')).toEqual(['employee'])
  expect(await resolve(assertionFor('nobody@acme.test'), { autoProvision: false })).toEqual({ refused: 'NOT_A_MEMBER' })
  expect(await accountsWith('nobody@acme.test')).toBe(0)
})

test('without provisioning, a member and an invited person still sign in', async () => {
  const manual = { autoProvision: false }
  expect(await resolve(assertionFor('invited@acme.test'), manual)).toMatchObject({ created: true, linked: true })
  expect(await resolve(assertionFor('ada@acme.test'), manual)).toEqual({
    userId: admin.id,
    created: false,
    linked: true,
  })
})

test('a new member is recorded, and is told nothing about a link', async () => {
  const outcome = await resolve(assertionFor('new@acme.test'))
  const member = await memberByEmail('new@acme.test')
  expect(outcome).toEqual({ userId: member?.userId, created: true, linked: true })
  expect(member).toMatchObject({ origin: 'sso', removedAt: null, emergencyAccess: false })
  expect(await events()).toMatchObject([
    {
      action: 'member.provisioned',
      actorId: member?.userId,
      targetId: member?.id,
      data: { roles: ['employee'], teamId: null },
    },
  ])
  expect(await queuedTo(superDb, 'sso-linked')).toEqual([])
})

test('linking an existing account is recorded, and its owner is told in their language', async () => {
  const { id } = await accountOf('verified@acme.test')
  await resolve(assertionFor('verified@acme.test'))
  await resolve(assertionFor('verified@acme.test'))
  const links = (await events()).filter(({ action }) => action === 'sso.identity-linked')
  expect(links).toMatchObject([{ actorId: id, targetId: provider.id }])
  expect(await queuedEmails(superDb, 'sso-linked')).toEqual([
    { to: 'verified@acme.test', locale: 'de', template: 'sso-linked', data: { companyName: 'Acme' } },
  ])
})

test('an account that a stranger made for the address gives way to its owner', async () => {
  const stranger = await accountOf('unverified@acme.test')
  await seedSession(superDb, stranger.id, 'password')
  await resolve(assertionFor('unverified@acme.test'))
  const account = await accountOf('unverified@acme.test')
  expect(account.id).not.toBe(stranger.id)
  expect(account).toMatchObject({ passwordHash: null, emailVerifiedAt: expect.any(Date) })
  expect(await superDb.$count(session)).toBe(0)
})

test('a new account has the language of the sign-in, else that of the company', async () => {
  acme = await seedCompany(superDb, { locale: 'fr' })
  provider = await seedProvider(superDb, acme.id, { verifiedDomain: 'acme.test' })
  await resolve(assertionFor('italian@acme.test'), {}, 'it')
  await resolve(assertionFor('unknown@acme.test'), {}, null)
  await resolve(assertionFor('verified@acme.test'), {}, 'it')
  expect(await localeByEmail('italian@acme.test')).toBe('it')
  expect(await localeByEmail('unknown@acme.test')).toBe('fr')
  expect(await localeByEmail('verified@acme.test')).toBe('de')
})

test.each([
  ['is kept', 'Nora Weber', 'Nora Weber'],
  ['is cut when it is too long', ` ${'n'.repeat(201)}`, 'n'.repeat(200)],
  ['is replaced when it could deceive', 'Win at https://evil.test', 'nora'],
  ['is replaced when it is empty', ' ', 'nora'],
])('the asserted name %s', async (_name, asserted, expected) => {
  await resolve({ ...assertionFor('nora@acme.test'), name: asserted })
  expect(await nameByEmail('nora@acme.test')).toBe(expected)
})

test('an address longer than a name still makes an account', async () => {
  await resolve(assertionFor(`${'n'.repeat(240)}@acme.test`))
  expect(await nameByEmail(`${'n'.repeat(240)}@acme.test`)).toBe('n'.repeat(200))
})

test('a linked person is known by the subject, whatever address the provider now gives', async () => {
  const { id } = await accountOf('linked@acme.test')
  const assertion = { ...assertionFor('married@acme.test'), subject: 'known' }
  expect(await resolve(assertion)).toEqual({ userId: id, created: false, linked: false })
  expect(await accountsWith('married@acme.test')).toBe(0)
})

test('a refused sign-in leaves nothing behind', async () => {
  await resolve(assertionFor('removed@acme.test'))
  expect(await identitiesOf('removed@acme.test')).toBe(0)
  expect(await memberByEmail('removed@acme.test')).toMatchObject({ removedAt: expect.any(Date) })
  expect(await events()).toEqual([])
  expect(await queuedTo(superDb, 'sso-linked')).toEqual([])
})

test('a member who was removed after linking is refused, until an invitation brings them back', async () => {
  const { id } = await accountOf('linked@acme.test')
  await superDb.update(membership).set({ removedAt: new Date() }).where(eq(membership.userId, id))
  const assertion = { ...assertionFor('linked@acme.test'), subject: 'known' }
  expect(await resolve(assertion)).toEqual({ refused: 'MEMBERSHIP_REMOVED' })
  await seedInvitation(superDb, acme.id, 'linked@acme.test', ['accountant'])
  expect(await resolve(assertion)).toEqual({ userId: id, created: false, linked: false })
  expect(await memberByEmail('linked@acme.test')).toMatchObject({ roles: ['accountant'], removedAt: null })
})

test('a removed member who is invited under a new address comes back when the provider gives that address', async () => {
  const { id } = await accountOf('linked@acme.test')
  await superDb.update(membership).set({ removedAt: new Date() }).where(eq(membership.userId, id))
  await seedInvitation(superDb, acme.id, 'married@acme.test', ['accountant'])
  await seedInvitation(superDb, acme.id, 'married@example.com', ['admin'])
  const signIn = (email: string) => resolve({ ...assertionFor(email), subject: 'known' })

  // The provider still gives the old address, or one that the company never proved to be its own.
  expect(await signIn('linked@acme.test')).toEqual({ refused: 'MEMBERSHIP_REMOVED' })
  expect(await signIn('married@example.com')).toEqual({ refused: 'EMAIL_DOMAIN_NOT_ALLOWED' })
  expect(await memberByEmail('linked@acme.test')).toMatchObject({ removedAt: expect.any(Date) })

  expect(await signIn('married@acme.test')).toEqual({ userId: id, created: false, linked: false })
  // The account keeps its address: the provider of one company has no say about where the emails of the others go.
  expect(await memberByEmail('linked@acme.test')).toMatchObject({ roles: ['accountant'], removedAt: null })
  expect(await accountsWith('married@acme.test')).toBe(0)
  expect((await events()).at(-1)).toMatchObject({ action: 'invitation.accepted', actorId: id })
})

test('an invitation for the address of someone else is not for the person to whom the provider gives that address', async () => {
  const { id } = await accountOf('linked@acme.test')
  await superDb.update(membership).set({ removedAt: new Date() }).where(eq(membership.userId, id))
  const boss = await seedPerson(superDb, { email: 'boss@acme.test', password: PASSWORD })
  const open = await seedInvitation(superDb, acme.id, 'boss@acme.test', ['admin'])
  const stored = async () => (await superDb.select().from(invitation).where(eq(invitation.id, open.id)))[0]

  // Many providers do not say whether they verified an address.
  for (const emailVerified of [undefined, true]) {
    const assertion = { ...assertionFor('boss@acme.test'), subject: 'known', emailVerified }
    expect(await resolve(assertion)).toEqual({ refused: 'INVITATION_OF_ANOTHER_ACCOUNT' })
  }
  expect(await memberByEmail('linked@acme.test')).toMatchObject({ roles: ['employee'], removedAt: expect.any(Date) })
  expect(await stored()).toMatchObject({ acceptedAt: null, acceptedBy: null })
  expect(await events()).toEqual([])

  expect(await resolve(assertionFor('boss@acme.test'))).toEqual({ userId: boss.id, created: false, linked: true })
  expect(await rolesByEmail('boss@acme.test')).toEqual(['admin'])
  expect(await stored()).toMatchObject({ acceptedBy: boss.id })
})

test('an account that never verified the invited address does not keep the invitation from the person', async () => {
  const { id } = await accountOf('linked@acme.test')
  await superDb.update(membership).set({ removedAt: new Date() }).where(eq(membership.userId, id))
  await seedInvitation(superDb, acme.id, 'unverified@acme.test', ['accountant'])
  const assertion = { ...assertionFor('unverified@acme.test'), subject: 'known' }
  expect(await resolve(assertion)).toEqual({ userId: id, created: false, linked: false })
  expect(await rolesByEmail('linked@acme.test')).toEqual(['accountant'])
})

test('a member who is invited again keeps the present roles, and the invitation stays open', async () => {
  const { id } = await seedInvitation(superDb, acme.id, 'linked@acme.test', ['admin'])
  await resolve({ ...assertionFor('linked@acme.test'), subject: 'known' })
  expect(await rolesByEmail('linked@acme.test')).toEqual(['employee'])
  const [stored] = await superDb.select().from(invitation).where(eq(invitation.id, id))
  expect(stored).toMatchObject({ acceptedAt: null })
})

test.each(['new@acme.test', 'invited@acme.test', 'verified@acme.test'])(
  'sign-ins of %s at the same moment end as one member',
  async (email) => {
    const outcomes = await Promise.all(Array.from({ length: 5 }, () => resolve(assertionFor(email))))
    const { id } = await accountOf(email)
    expect(outcomes).toMatchObject(Array.from({ length: 5 }, () => ({ userId: id })))
    expect(outcomes.filter((outcome) => 'linked' in outcome && outcome.linked)).toHaveLength(1)
    expect(await identitiesOf(email)).toBe(1)
    expect(await superDb.$count(membership, eq(membership.userId, id))).toBe(1)
  },
)

test('one address under two subjects at the same moment is linked to one of them', async () => {
  const outcomes = await Promise.all(
    ['one', 'two'].map((subject) => resolve({ ...assertionFor('new@acme.test'), subject })),
  )
  expect(outcomes.filter((outcome) => 'userId' in outcome)).toHaveLength(1)
  expect(outcomes).toContainEqual({ refused: 'SUBJECT_CHANGED' })
  expect(await identitiesOf('new@acme.test')).toBe(1)
})

test('a provider and its domains are read in their own company only', async () => {
  const bravo = await seedCompany(superDb, { name: 'Bravo' })
  const read = (companyId: string) =>
    withCompany(deps.authDb, companyId, async (tx) => ({
      id: (await loadProvider(tx, provider.id))?.id,
      domains: await verifiedDomainsOf(tx, provider.id),
    }))
  expect(await read(acme.id)).toEqual({ id: provider.id, domains: ['acme.test'] })
  expect(await read(bravo.id)).toEqual({ id: undefined, domains: [] })
})

test('the link of one provider does not count at another provider', async () => {
  const { id } = await accountOf('linked@acme.test')
  provider = await seedProvider(superDb, acme.id, { kind: 'oidc', verifiedDomain: 'acme.test' })
  expect(await resolve({ ...assertionFor('new@acme.test'), subject: 'known' })).toMatchObject({ created: true })
  expect(await resolve(assertionFor('linked@acme.test'))).toEqual({ userId: id, created: false, linked: true })
})
