import { randomUUID } from 'node:crypto'
import { COUNTRY_CODES, type Role } from '@reimbear/core'
import { and, eq, is, sql } from 'drizzle-orm'
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core'
import pg from 'pg'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { createAuditLog } from '../src/audit/log.ts'
import * as authSchema from '../src/db/auth-schema.ts'
import { createDb, type Db, type Tx } from '../src/db/client.ts'
import { companySettings } from '../src/db/schema.ts'
import { withCompany } from '../src/db/with-company.ts'
import { outboxRow } from '../src/jobs/outbox.ts'
import { columnsIn, policiesOn, rightsOf, tablesNotForcedByCompany } from './support/identity-catalog.ts'
import {
  insertCompany,
  insertDomain,
  insertMember,
  insertPerson,
  insertProvider,
  insertTwoCompanies,
} from './support/identity-rows.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { key as masterKey } from './valid-env.ts'

const { authUser, invitation, membership, session, ssoDomain, ssoFlow, ssoIdentity, ssoProvider } = authSchema

const COMPANY_TABLES = ['auth.membership', 'auth.invitation', 'auth.sso_provider', 'auth.sso_domain']
const SHARED_TABLES = ['app.audit_event', 'app.company_key', 'app.company_settings']

/** The refusal of a role that lacks a right, or of a policy. */
const denied = { cause: { code: '42501' } }
const refusedByCheck = { cause: { code: '23514' } }
const refusedByReference = { cause: { code: '23503' } }
/** The refusal of `ON DELETE RESTRICT`. */
const refusedByRestrict = { cause: { code: '23001' } }
const refusedAsDuplicate = { cause: { code: '23505' } }

const audit = createAuditLog(masterKey)

let database: TestDatabase
let db: Db
let authDb: Db
let jobsDb: Db
let superDb: Db
let A: string
let B: string
let bob: { id: string }

beforeAll(async () => {
  database = await createTestDatabase()
  db = createDb(database.appUrl)
  authDb = createDb(database.authUrl)
  jobsDb = createDb(database.jobsUrl)
  superDb = createDb(database.superuserUrl)
  ;({ A, B, bob } = await insertTwoCompanies(superDb))
})

afterAll(async () => {
  await Promise.all([db, authDb, jobsDb, superDb].map((handle) => handle?.$client.end()))
  await database?.drop()
})

async function rolesOf(companyId: string, userId: string): Promise<Role[] | undefined> {
  const [row] = await superDb
    .select({ roles: membership.roles })
    .from(membership)
    .where(and(eq(membership.companyId, companyId), eq(membership.userId, userId)))
  return row?.roles
}

/** How many people administer the company at this moment. */
function activeAdmins(companyId: string): Promise<number> {
  const isActiveAdmin = sql`removed_at is null and 'admin' = any (roles)`
  return superDb.$count(membership, and(eq(membership.companyId, companyId), isActiveAdmin))
}

async function companyWithTwoAdmins(): Promise<{ id: string; memberIds: string[] }> {
  const id = await insertCompany(superDb, 'Two administrators')
  const memberIds: string[] = []
  for (const name of ['Carla', 'Dan']) {
    memberIds.push(await insertMember(superDb, id, (await insertPerson(superDb, name)).id, ['admin']))
  }
  return { id, memberIds }
}

/** Takes the role of administrator from a member, at the given isolation level. Returns 'ok' or the SQLSTATE. */
async function demoteAs(level: string, companyId: string, memberId: string): Promise<string | undefined> {
  const client = new pg.Client({ connectionString: database.authUrl })
  await client.connect()
  try {
    await client.query(`begin isolation level ${level}`)
    await client.query("select set_config('app.company_id', $1, true)", [companyId])
    await client.query("update auth.membership set roles = '{employee}' where id = $1", [memberId])
    await client.query('commit')
    return 'ok'
  } catch (error) {
    if (error instanceof pg.DatabaseError) return error.code
    throw error
  } finally {
    await client.end()
  }
}

test('the declarations have the tables, columns and types of the database, and the same columns may be null', async () => {
  const declared = [...Object.values(authSchema), outboxRow]
    .filter((value) => is(value, PgTable))
    .flatMap((table) => {
      const { name, columns } = getTableConfig(table)
      return columns.map(
        (column) => `${name}.${column.name} ${column.getSQLType()}${column.notNull ? ' not null' : ''}`,
      )
    })
  expect(declared.sort()).toEqual(await columnsIn(superDb, 'auth'))
})

test('the company-owned identity rows are isolated by the database', async () => {
  expect(await tablesNotForcedByCompany(superDb, COMPANY_TABLES)).toEqual([])
  expect(await policiesOn(superDb, [...COMPANY_TABLES, ...SHARED_TABLES])).toEqual([
    'app.audit_event: company_isolation ALL to reimbear_app',
    'app.audit_event: identity_company ALL to reimbear_auth',
    'app.company_key: company_isolation ALL to reimbear_app',
    'app.company_key: identity_company ALL to reimbear_auth',
    'app.company_settings: company_isolation ALL to reimbear_app',
    // What erases after the legal period reads the country, as the owner of the tables.
    'app.company_settings: erasure ALL to reimbear_owner',
    'app.company_settings: identity_insert INSERT to reimbear_auth',
    'app.company_settings: identity_read SELECT to reimbear_auth',
    'app.company_settings: identity_update UPDATE to reimbear_auth',
    'auth.invitation: company_rows ALL to reimbear_auth',
    'auth.membership: company_rows ALL to reimbear_auth',
    'auth.membership: directory SELECT to reimbear_owner',
    'auth.membership: own_person SELECT to reimbear_auth',
    'auth.sso_domain: company_rows ALL to reimbear_auth',
    'auth.sso_domain: discovery SELECT to reimbear_auth',
    'auth.sso_provider: company_rows ALL to reimbear_auth',
    'auth.sso_provider: discovery SELECT to reimbear_auth',
    'auth.sso_provider: own_identity SELECT to reimbear_auth',
  ])
})

test('each role holds exactly its rights on the shared tables', async () => {
  expect(await rightsOf(superDb, 'reimbear_auth', SHARED_TABLES)).toEqual([
    'app.audit_event: INSERT, SELECT',
    'app.company_key: INSERT, SELECT',
    'app.company_settings: INSERT, SELECT (company_id, locale, sso_required), UPDATE (sso_required)',
  ])
  expect(await rightsOf(superDb, 'reimbear_app', ['app.company_settings'])).toEqual([
    'app.company_settings: INSERT, SELECT, UPDATE (country, currency, distance_unit, locale, tax_mode, time_zone, time_zone_changed)',
  ])
  await expect(authDb.execute(sql`select country from app.company_settings`)).rejects.toMatchObject(denied)
  for (const other of [db, jobsDb]) {
    await expect(other.execute(sql`select 1 from auth.session`)).rejects.toMatchObject(denied)
  }
})

test('the identity role deletes no company, membership or invitation, and of its tables the other roles only write to the outbox', async () => {
  const tables = await superDb.execute<{ name: string }>(
    sql`select 'auth.' || quote_ident(tablename) as name from pg_tables where schemaname = 'auth'`,
  )
  const names = tables.rows.map((table) => table.name)
  const everyRow = 'DELETE, INSERT, SELECT, UPDATE'
  expect(await rightsOf(superDb, 'reimbear_auth', names)).toEqual([
    `auth."user": ${everyRow}`,
    'auth.company: INSERT, SELECT, UPDATE (membership_epoch, name)',
    `auth.email_token: ${everyRow}`,
    'auth.invitation: INSERT, SELECT, UPDATE',
    'auth.membership: INSERT, SELECT, UPDATE',
    `auth.outbox: ${everyRow}`,
    `auth.rate_limit: ${everyRow}`,
    `auth.recovery_code: ${everyRow}`,
    `auth.session: ${everyRow}`,
    `auth.session_emergency_use: ${everyRow}`,
    `auth.sso_assertion_seen: ${everyRow}`,
    `auth.sso_domain: ${everyRow}`,
    `auth.sso_flow: ${everyRow}`,
    `auth.sso_identity: ${everyRow}`,
    `auth.sso_provider: ${everyRow}`,
    `auth.totp: ${everyRow}`,
  ])
  expect(await rightsOf(superDb, 'reimbear_app', names)).toEqual(['auth.outbox: INSERT'])
  expect(await rightsOf(superDb, 'reimbear_jobs', names)).toEqual([])
})

test('the settings accept any code of a country and a currency, and a zone is missing only where the rules have one', async () => {
  const checks = await superDb.execute<{ definition: string }>(sql`
    select pg_get_constraintdef(oid) as definition from pg_constraint
    where conrelid = 'app.company_settings'::regclass and conname = 'company_settings_zone_known_check'`)
  const listed = [...(checks.rows[0]?.definition ?? '').matchAll(/'([A-Z]+)'/g)].map((match) => match[1])
  expect(listed.sort()).toEqual(COUNTRY_CODES)

  const inB = (change: object) =>
    superDb.transaction(async (tx) => {
      await tx.update(companySettings).set(change).where(eq(companySettings.companyId, B))
      tx.rollback()
    })
  const undone = { message: 'Rollback' }
  const inKenya = { country: 'KE', currency: 'KES', timeZone: 'Africa/Nairobi' }
  await expect(inB(inKenya)).rejects.toMatchObject(undone)
  await expect(inB({ ...inKenya, distanceUnit: 'mile', taxMode: 'printed' })).rejects.toMatchObject(undone)
  for (const wrong of [
    { country: 'KEN' },
    { country: 'ke' },
    { currency: 'KSh' },
    { timeZone: null },
    { timeZone: 'KE' },
    { timeZone: '' },
    { distanceUnit: 'league' },
    { taxMode: 'none' },
  ]) {
    await expect(inB({ ...inKenya, ...wrong }), JSON.stringify(wrong)).rejects.toMatchObject(refusedByCheck)
  }
})

test('without a scope the identity role sees no company row, and a scope cannot write for another company', async () => {
  const row = { userId: bob.id, roles: ['employee'] satisfies Role[], origin: 'invitation' as const }
  expect(await authDb.select({ id: membership.id }).from(membership)).toEqual([])
  await expect(authDb.insert(membership).values({ ...row, companyId: A })).rejects.toMatchObject(denied)
  await expect(
    withCompany(authDb, B, (tx) => tx.insert(membership).values({ ...row, companyId: A })),
  ).rejects.toMatchObject(denied)
})

test('a membership holds known roles, at least one, and emergency access only for an active administrator', async () => {
  const bobIn = (change: Record<string, unknown>) =>
    superDb.update(membership).set(change).where(eq(membership.userId, bob.id))
  for (const change of [
    { roles: ['owner'] },
    { roles: [] },
    { roles: ['employee'], emergencyAccess: true },
    { removedAt: new Date(), emergencyAccess: true },
  ]) {
    await expect(bobIn(change)).rejects.toMatchObject(refusedByCheck)
  }
})

test('an address has one open invitation in a company, and another once that one is accepted or revoked', async () => {
  const company = await insertCompany(superDb, 'Inviting')
  const invite = (companyId: string) =>
    superDb.insert(invitation).values({
      companyId,
      emailNormalized: 'nora@acme.test',
      roles: ['employee'],
      tokenHash: Buffer.from(randomUUID()),
      locale: 'en',
      expiresAt: new Date(),
    })
  await invite(company)
  await expect(invite(company)).rejects.toMatchObject(refusedAsDuplicate)
  await invite(await insertCompany(superDb, 'Also inviting'))
  for (const closed of [{ acceptedAt: new Date() }, { revokedAt: new Date() }]) {
    await superDb.update(invitation).set(closed).where(eq(invitation.companyId, company))
    await invite(company)
    await expect(invite(company)).rejects.toMatchObject(refusedAsDuplicate)
  }
})

test('a person who has a membership is not deleted, even a removed one', async () => {
  const company = await companyWithTwoAdmins()
  const former = await insertPerson(superDb, 'Fay')
  const memberId = await insertMember(superDb, company.id, former.id, ['employee'])
  await superDb.update(membership).set({ removedAt: new Date() }).where(eq(membership.id, memberId))
  await expect(authDb.delete(authUser).where(eq(authUser.id, former.id))).rejects.toMatchObject(refusedByRestrict)
  await superDb.delete(membership).where(eq(membership.id, memberId))
  await authDb.delete(authUser).where(eq(authUser.id, former.id))
  expect(await superDb.$count(authUser, eq(authUser.id, former.id))).toBe(0)
})

test('a domain stays with a provider of its own company', async () => {
  const [own, other] = [await insertCompany(superDb, 'Own'), await insertCompany(superDb, 'Other')]
  const ownProvider = await insertProvider(superDb, own, 'Own provider')
  const otherProvider = await insertProvider(superDb, other, 'Other provider')
  const domain = { providerId: otherProvider, companyId: own, domain: 'own.test', challenge: 'challenge' }
  await expect(superDb.insert(ssoDomain).values(domain)).rejects.toMatchObject(refusedByReference)
  await superDb.insert(ssoDomain).values({ ...domain, providerId: ownProvider })
  for (const change of [{ providerId: otherProvider }, { companyId: other }]) {
    await expect(superDb.update(ssoDomain).set(change).where(eq(ssoDomain.companyId, own))).rejects.toMatchObject(
      refusedByReference,
    )
  }
})

test('a subject of a provider is one person, and a person has one subject at a provider', async () => {
  const company = await insertCompany(superDb, 'Identities')
  const [first, second] = [await insertProvider(superDb, company, 'One'), await insertProvider(superDb, company, 'Two')]
  const [carla, dan] = [await insertPerson(superDb, 'Carla'), await insertPerson(superDb, 'Dan')]
  const link = (providerId: string, subject: string, userId: string) =>
    authDb.insert(ssoIdentity).values({ providerId, subject, userId })
  await link(first, 'subject-1', carla.id)
  await expect(link(first, 'subject-1', dan.id)).rejects.toMatchObject(refusedAsDuplicate)
  await expect(link(first, 'subject-2', carla.id)).rejects.toMatchObject(refusedAsDuplicate)
  await link(first, 'subject-2', dan.id)
  await link(second, 'subject-1', dan.id)
})

test('a provider is complete for its kind, and a session names a provider exactly when it comes from one', async () => {
  const [provider] = await superDb.select().from(ssoProvider).where(eq(ssoProvider.companyId, A))
  if (!provider) throw new Error('Company A has no provider')
  const later = new Date(Date.now() + 60_000)
  const newSession = { tokenHash: Buffer.from('hash'), userId: bob.id, idleExpiresAt: later, absoluteExpiresAt: later }
  const fromProvider = { ssoProviderId: provider.id, ssoCompanyId: A }
  for (const statement of [
    superDb.insert(ssoProvider).values({ companyId: A, name: 'Incomplete', kind: 'oidc', oidcIssuer: 'https://idp' }),
    superDb.update(ssoProvider).set({ samlRequireSigned: null }).where(eq(ssoProvider.id, provider.id)),
    superDb.update(ssoProvider).set({ samlCertificates: [] }).where(eq(ssoProvider.id, provider.id)),
    superDb.insert(session).values({ ...newSession, method: 'saml' }),
    superDb.insert(session).values({ ...newSession, method: 'saml', ssoProviderId: provider.id }),
    superDb.insert(session).values({ ...newSession, ...fromProvider, method: 'password' }),
  ]) {
    await expect(statement).rejects.toMatchObject(refusedByCheck)
  }
})

test('a person, a company and a provider have a name of 1 to 200 characters', async () => {
  const company = await insertCompany(superDb, 'n'.repeat(200))
  await insertProvider(superDb, company, 'n'.repeat(200))
  await superDb.insert(authUser).values({ name: 'n'.repeat(200), email: 'n@acme.test', emailNormalized: 'n@acme.test' })
  for (const name of ['', 'n'.repeat(201)]) {
    const person = { name, email: 'o@acme.test', emailNormalized: 'o@acme.test' }
    await expect(insertCompany(superDb, name)).rejects.toMatchObject(refusedByCheck)
    await expect(insertProvider(superDb, company, name)).rejects.toMatchObject(refusedByCheck)
    await expect(superDb.insert(authUser).values(person)).rejects.toMatchObject(refusedByCheck)
  }
})

test('a session names a provider and the company of that same provider', async () => {
  const idOf = { A: await insertProvider(superDb, A, 'Of A'), B: await insertProvider(superDb, B, 'Of B') }
  const later = new Date(Date.now() + 60_000)
  const open = (ssoProviderId: string, ssoCompanyId: string) =>
    authDb.insert(session).values({
      tokenHash: Buffer.from(randomUUID()),
      userId: bob.id,
      method: 'saml',
      ssoProviderId,
      ssoCompanyId,
      idleExpiresAt: later,
      absoluteExpiresAt: later,
    })
  await expect(open(idOf.A, B)).rejects.toMatchObject(refusedByReference)
  await expect(open(idOf.B, A)).rejects.toMatchObject(refusedByReference)
  await open(idOf.A, A)
  await withCompany(authDb, A, (tx) => tx.delete(ssoProvider).where(eq(ssoProvider.id, idOf.A)))
  expect(await superDb.$count(session, eq(session.ssoProviderId, idOf.A))).toBe(0)
})

test('a sign-in returns to a path of this site only', async () => {
  const [provider] = await superDb.select().from(ssoProvider).where(eq(ssoProvider.companyId, A))
  if (!provider) throw new Error('Company A has no provider')
  const flow = {
    providerId: provider.id,
    purpose: 'sign-in' as const,
    configVersion: 1,
    browserHash: Buffer.from('hash'),
    expiresAt: new Date(),
  }
  for (const returnTo of ['/', '/expenses?month=2026-12&all=1']) {
    await superDb.insert(ssoFlow).values({ ...flow, returnTo })
  }
  for (const returnTo of ['', 'expenses', '//evil.test', '/a//b', '/\\evil.test', '/a#b', '/a b', '/é', '/a\n']) {
    await expect(superDb.insert(ssoFlow).values({ ...flow, returnTo })).rejects.toMatchObject(refusedByCheck)
  }
})

test('the last administrator stays, whatever writes the row', async () => {
  const bobIn = (change: { roles: Role[] } | { removedAt: Date }) =>
    withCompany(authDb, B, (tx) => tx.update(membership).set(change).where(eq(membership.userId, bob.id)))
  await expect(bobIn({ roles: ['employee'] })).rejects.toMatchObject({ cause: { code: 'RB001' } })
  await expect(bobIn({ removedAt: new Date() })).rejects.toMatchObject({ cause: { code: 'RB001' } })
  await expect(superDb.delete(membership).where(eq(membership.userId, bob.id))).rejects.toMatchObject({
    cause: { code: 'RB001' },
  })
})

test.each(['read committed', 'repeatable read'])('two administrators demoting each other under %s', async (level) => {
  for (let round = 0; round < 40; round++) {
    const company = await companyWithTwoAdmins()
    const outcomes = await Promise.all(company.memberIds.map((memberId) => demoteAs(level, company.id, memberId)))
    expect(outcomes.filter((outcome) => outcome === 'ok')).toHaveLength(1)
    expect(['RB001', '40001']).toContain(outcomes.find((outcome) => outcome !== 'ok'))
    expect(await activeAdmins(company.id)).toBe(1)
  }
})

test('SSO becomes required only with an emergency administrator and a tested provider, and then keeps them', async () => {
  const requireSso = (company: string) =>
    withCompany(authDb, company, (tx) => tx.update(companySettings).set({ ssoRequired: true }))
  await expect(requireSso(A)).rejects.toMatchObject({ cause: { code: 'RB003' } })
  await expect(requireSso(B)).rejects.toMatchObject({ cause: { code: 'RB002' } })
  await superDb.execute(sql`update auth.sso_provider set tested_version = config_version where company_id = ${A}`)
  await requireSso(A)
  const inA = (change: (tx: Tx) => Promise<unknown>) => withCompany(authDb, A, change)
  await expect(inA((tx) => tx.update(membership).set({ emergencyAccess: false }))).rejects.toMatchObject({
    cause: { code: 'RB002' },
  })
  for (const change of [
    (tx: Tx) => tx.update(ssoProvider).set({ configVersion: 2 }),
    (tx: Tx) => tx.update(ssoProvider).set({ enabled: false }),
    (tx: Tx) => tx.update(ssoDomain).set({ verifiedAt: null }),
    (tx: Tx) => tx.delete(ssoDomain),
    (tx: Tx) => tx.delete(ssoProvider),
  ]) {
    await expect(inA(change)).rejects.toMatchObject({ cause: { code: 'RB003' } })
  }
})

test('requiring SSO while the last emergency administrator loses the flag', async () => {
  for (let round = 0; round < 40; round++) {
    const { id, memberIds } = await companyWithTwoAdmins()
    const [emergencyId = ''] = memberIds
    await superDb.update(membership).set({ emergencyAccess: true }).where(eq(membership.id, emergencyId))
    const provider = { id: await insertProvider(superDb, id, 'Tested', { testedVersion: 1 }), companyId: id }
    await insertDomain(superDb, provider, 'tested.test', { verified: true })
    const outcomes = await Promise.allSettled([
      withCompany(authDb, id, (tx) => tx.update(companySettings).set({ ssoRequired: true })),
      withCompany(authDb, id, (tx) =>
        tx.update(membership).set({ emergencyAccess: false }).where(eq(membership.id, emergencyId)),
      ),
    ])
    const refused = outcomes.filter((outcome) => outcome.status === 'rejected')
    expect(refused).toMatchObject([{ reason: { cause: { code: 'RB002' } } }])
    const [settings] = await superDb.select().from(companySettings).where(eq(companySettings.companyId, id))
    const emergency = and(eq(membership.companyId, id), eq(membership.emergencyAccess, true))
    expect(await superDb.$count(membership, emergency)).toBe(settings?.ssoRequired ? 1 : 0)
  }
})

// PostgreSQL carries out what a foreign key asks for as the owner of the table, to which row-level security shows
// nothing. The rows it deletes or changes must not make the company look as if it had no administrator.
test('a provider is deleted with its domains, and a company with everything it has', async () => {
  const { id } = await companyWithTwoAdmins()
  const tester = await insertPerson(superDb, 'Tess')
  const provider = { id: await insertProvider(superDb, id, 'Unused'), companyId: id }
  await superDb.update(ssoProvider).set({ testedBy: tester.id }).where(eq(ssoProvider.id, provider.id))
  await insertDomain(superDb, provider, 'unused.test', { verified: true })

  await superDb.delete(authUser).where(eq(authUser.id, tester.id))
  await withCompany(authDb, id, (tx) => tx.delete(ssoProvider))
  expect(await superDb.$count(ssoDomain, eq(ssoDomain.companyId, id))).toBe(0)

  await insertProvider(superDb, id, 'Another')
  await superDb.execute(sql`delete from auth.company where id = ${id}`)
  expect(await superDb.$count(membership, eq(membership.companyId, id))).toBe(0)
})

test('the business role cannot switch mandatory SSO or delete the settings', async () => {
  await expect(withCompany(db, B, (tx) => tx.update(companySettings).set({ ssoRequired: true }))).rejects.toMatchObject(
    denied,
  )
  await expect(withCompany(db, B, (tx) => tx.delete(companySettings))).rejects.toMatchObject(denied)
  const settings = { companyId: randomUUID(), country: 'FR', currency: 'EUR', locale: 'fr', ssoRequired: true } as const
  await expect(
    withCompany(db, settings.companyId, (tx) => tx.insert(companySettings).values(settings)),
  ).rejects.toMatchObject(denied)
  await withCompany(db, B, (tx) => tx.update(companySettings).set({ locale: 'fr' }))
})

test('a change and its event commit together or not at all', async () => {
  const change = (actorId: string) =>
    withCompany(authDb, B, async (tx) => {
      await tx
        .update(membership)
        .set({ roles: ['admin', 'manager'] })
        .where(eq(membership.userId, bob.id))
      await audit.recordEvent(tx, { companyId: B, actorId, action: 'member.roles-changed' })
    })
  await expect(change('not-a-uuid')).rejects.toThrow('The actor id must be a UUID')
  expect(await rolesOf(B, bob.id)).toEqual(['admin'])
  await change(bob.id)
  expect(await rolesOf(B, bob.id)).toEqual(['admin', 'manager'])
  expect(await withCompany(authDb, B, (tx) => audit.verifyLog(tx))).toEqual({ ok: true })
})
