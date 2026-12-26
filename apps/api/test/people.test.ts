import type { Role } from '@reimbear/core'
import { and, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { membership } from '../src/db/auth-schema.ts'
import { createDb, type Db } from '../src/db/client.ts'
import { personSettings, settingChange } from '../src/db/expense-schema.ts'
import { seedCompany, seedMember, seedPerson, seedSession } from './support/identity.ts'
import { untilWaiting } from './support/locks.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { countEvents } from './support/rows.ts'
import { startTestServer } from './support/server.ts'

const NOBODY = '00000000-0000-4000-8000-000000000000'

let database: TestDatabase
let superDb: Db
let server: Awaited<ReturnType<typeof startTestServer>>
let acme: string
const people = {} as Record<'ada' | 'ben' | 'cleo' | 'dan' | 'eve' | 'fay', { id: string; cookie: string }>

beforeAll(async () => {
  database = await createTestDatabase()
  superDb = createDb(database.superuserUrl)
  server = await startTestServer(database)
  acme = (await seedCompany(superDb)).id
  const add = async (name: keyof typeof people, roles: Role[], options?: { removed?: boolean }) => {
    const { id } = await seedPerson(superDb, {
      email: `${name}@acme.test`,
      name: name[0]?.toUpperCase() + name.slice(1),
    })
    await seedMember(superDb, acme, id, roles, options)
    people[name] = { id, cookie: (await seedSession(superDb, id, 'password+totp')).cookie }
  }
  await add('ada', ['admin'])
  await add('ben', ['manager'])
  await add('cleo', ['manager', 'accountant'])
  await add('dan', ['employee'])
  await add('eve', ['manager'], { removed: true })
  await add('fay', ['admin'])
  // Someone who can approve, but in another company.
  const bravo = await seedCompany(superDb, { name: 'Bravo' })
  const { id } = await seedPerson(superDb, { email: 'gil@bravo.test', name: 'Gil' })
  await seedMember(superDb, bravo.id, id, ['manager'])
  outsider = id
})
let outsider: string

afterAll(async () => {
  await server?.stop()
  await superDb?.$client.end()
  await database?.drop()
})

beforeEach(async () => {
  await superDb.delete(personSettings)
})

type Name = keyof typeof people

async function send(who: Name, method: string, url: string, body?: unknown): Promise<[number, unknown]> {
  const options =
    body === undefined ? {} : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }
  const answer = await server.call(method, url, { cookie: people[who].cookie, company: acme, ...options })
  return [answer.statusCode, answer.json()]
}

const setManager = (of: Name, managerId: string | null, who: Name = 'ada') =>
  send(who, 'PATCH', `/api/people/${people[of].id}`, { managerId })
const setSubstitute = (who: Name, body: unknown) => send(who, 'PUT', '/api/people/me/substitute', body)
const refused = (status: number, code: string) => [status, { code }]
const absence = { from: '2026-12-28', until: '2027-01-08' }

const changes = () =>
  superDb
    .select({
      area: settingChange.area,
      target: settingChange.targetId,
      before: settingChange.before,
      after: settingChange.after,
    })
    .from(settingChange)
    .orderBy(settingChange.at)

async function setRoles(who: Name, roles: Role[], db: Pick<Db, 'update'> = superDb): Promise<void> {
  await db
    .update(membership)
    .set({ roles })
    .where(and(eq(membership.companyId, acme), eq(membership.userId, people[who].id)))
}

describe('the manager of a person', () => {
  test('is chosen by an administrator, kept with its older value, and can be taken away', async () => {
    await superDb.delete(settingChange)
    const events = await countEvents(superDb, acme, 'settings.changed')
    const [status, dan] = await setManager('dan', people.ben.id)
    expect([status, dan]).toEqual([
      200,
      {
        userId: people.dan.id,
        name: 'Dan',
        roles: ['employee'],
        teamId: null,
        managerId: people.ben.id,
        managerFrom: 'person',
        managerValid: true,
        substitute: null,
      },
    ])
    await setManager('dan', people.cleo.id.toUpperCase())
    // The same again changes nothing, so nothing is kept.
    await setManager('dan', people.cleo.id)
    expect(await setManager('dan', null)).toEqual([
      200,
      expect.objectContaining({ managerId: null, managerValid: false }),
    ])

    const target = people.dan.id
    const [ben, cleo, nobody] = [people.ben.id, people.cleo.id, null].map((managerId) => ({ managerId }))
    expect(await changes()).toEqual([
      { area: 'manager', target, before: nobody, after: ben },
      { area: 'manager', target, before: ben, after: cleo },
      { area: 'manager', target, before: cleo, after: nobody },
    ])
    expect(await countEvents(superDb, acme, 'settings.changed')).toBe(events + 3)
  })

  test('can approve, is still a member, and is someone else', async () => {
    const notAllowed = refused(422, 'MANAGER_NOT_ALLOWED')
    expect(await setManager('dan', people.ada.id)).toEqual(notAllowed)
    expect(await setManager('dan', people.eve.id)).toEqual(notAllowed)
    expect(await setManager('ben', people.ben.id)).toEqual(notAllowed)
    expect(await setManager('ben', people.ben.id.toUpperCase())).toEqual(notAllowed)
    expect(await setManager('dan', outsider)).toEqual(notAllowed)
    expect(await setManager('dan', NOBODY)).toEqual(notAllowed)
    expect(await superDb.select().from(personSettings)).toEqual([])
  })

  test('is given to a member only', async () => {
    const { ben, eve } = people
    for (const id of [NOBODY, outsider, eve.id]) {
      const answer = await send('ada', 'PATCH', `/api/people/${id}`, { managerId: ben.id })
      expect(answer).toEqual(refused(404, 'NOT_FOUND'))
    }
    expect(await setManager('dan', ben.id, 'cleo')).toEqual(refused(403, 'FORBIDDEN'))
  })

  test('is not chosen by an administrator who lost the role while the change waited', async () => {
    await setManager('dan', people.ben.id)
    let answer: ReturnType<typeof setManager> | undefined
    await superDb.transaction(async (tx) => {
      await tx.select().from(personSettings).where(eq(personSettings.userId, people.dan.id)).for('update')
      answer = setManager('dan', people.cleo.id, 'fay')
      await untilWaiting(superDb, 1)
      await setRoles('fay', ['employee'], tx)
    })
    expect(await answer).toEqual(refused(403, 'FORBIDDEN'))
    await setRoles('fay', ['admin'])
    expect(await send('dan', 'GET', '/api/people/me')).toEqual([
      200,
      { manager: { userId: people.ben.id, name: 'Ben' }, substitute: null, readingSeen: false },
    ])
  })
})

describe('the substitute of a person', () => {
  test('is chosen by whoever approves, for some days, and kept with its older value', async () => {
    await superDb.delete(settingChange)
    const { ben, cleo } = people
    const answer = [
      200,
      { manager: null, substitute: { userId: cleo.id, name: 'Cleo', ...absence }, readingSeen: false },
    ]
    expect(await setSubstitute('ben', { userId: cleo.id, ...absence })).toEqual(answer)
    expect(await send('ben', 'GET', '/api/people/me')).toEqual(answer)
    expect(await setSubstitute('ben', null)).toEqual([200, expect.objectContaining({ substitute: null })])
    const kept = { substitute: { userId: cleo.id, ...absence } }
    expect(await changes()).toEqual([
      { area: 'substitute', target: ben.id, before: { substitute: null }, after: kept },
      { area: 'substitute', target: ben.id, before: kept, after: { substitute: null } },
    ])
  })

  test('can approve, is still a member, and is someone else', async () => {
    const { ada, ben, dan, eve } = people
    for (const userId of [ada.id, ben.id, ben.id.toUpperCase(), dan.id, eve.id, outsider, NOBODY]) {
      expect(await setSubstitute('ben', { userId, ...absence })).toEqual(refused(422, 'SUBSTITUTE_NOT_ALLOWED'))
    }
    expect(await setSubstitute('dan', { userId: ben.id, ...absence })).toEqual(refused(403, 'FORBIDDEN'))
  })

  test('needs days that exist, in their order', async () => {
    const userId = people.cleo.id
    const days = [
      { from: '2027-01-08', until: '2026-12-28' },
      { from: '2026-02-29', until: '2026-03-01' },
      { from: '0000-01-01', until: '2026-03-01' },
      { from: '2026-12-28' },
    ]
    for (const each of days) {
      expect(await setSubstitute('ben', { userId, ...each })).toEqual(refused(400, 'INVALID_REQUEST'))
    }
    expect(await setSubstitute('ben', { userId, from: '2026-12-28', until: '2026-12-28' })).toMatchObject([200, {}])
    // A request that lost its body does not take the substitute away.
    expect(await setSubstitute('ben', undefined)).toEqual(refused(400, 'INVALID_REQUEST'))
    expect(await send('ben', 'GET', '/api/people/me')).toMatchObject([200, { substitute: { userId } }])
  })
})

test('the list of people holds the members, and says whose manager cannot decide', async () => {
  const { ada, ben, cleo, dan, fay } = people
  await setManager('dan', ben.id)
  await setManager('cleo', ben.id)
  await setSubstitute('ben', { userId: cleo.id, ...absence })
  const person = (id: string, name: string, roles: Role[], more: object = {}) => ({
    ...{ userId: id, name, roles, teamId: null, managerId: null, managerFrom: null },
    ...{ managerValid: false, substitute: null },
    ...more,
  })
  const list = (managerValid: boolean, benRoles: Role[]) => [
    200,
    {
      people: [
        person(ada.id, 'Ada', ['admin']),
        person(ben.id, 'Ben', benRoles, { substitute: { userId: cleo.id, ...absence } }),
        person(cleo.id, 'Cleo', ['manager', 'accountant'], { managerId: ben.id, managerFrom: 'person', managerValid }),
        person(dan.id, 'Dan', ['employee'], { managerId: ben.id, managerFrom: 'person', managerValid }),
        person(fay.id, 'Fay', ['admin']),
      ],
    },
  ]
  expect(await send('ada', 'GET', '/api/people')).toEqual(list(true, ['manager']))
  await setRoles('ben', ['employee'])
  expect(await send('ada', 'GET', '/api/people')).toEqual(list(false, ['employee']))
  await setRoles('ben', ['manager'])
  expect(await send('ben', 'GET', '/api/people')).toEqual(refused(403, 'FORBIDDEN'))
})

test('every member can see who can approve', async () => {
  const { ben, cleo } = people
  const approvers = [
    { userId: ben.id, name: 'Ben' },
    { userId: cleo.id, name: 'Cleo' },
  ]
  expect(await send('dan', 'GET', '/api/people/approvers')).toEqual([200, { people: approvers }])
})

test('a person is told whether they saw to whom receipts are sent', async () => {
  await superDb.insert(personSettings).values({ companyId: acme, userId: people.dan.id, readingSeenAt: sql`now()` })
  expect(await send('dan', 'GET', '/api/people/me')).toEqual([
    200,
    { manager: null, substitute: null, readingSeen: true },
  ])
})
