import { randomUUID } from 'node:crypto'
import type { Role } from '@reimbear/core'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { resolveSsoIdentity } from '../src/auth/sso/linking.ts'
import { loadProvider } from '../src/auth/sso/providers.ts'
import { takeInvitation } from '../src/companies/invitations.ts'
import { authUser, invitation, membership } from '../src/db/auth-schema.ts'
import { createDb, type Db } from '../src/db/client.ts'
import { expense, personSettings, report, settingChange, team } from '../src/db/expense-schema.ts'
import { auditEvent } from '../src/db/schema.ts'
import { withCompany } from '../src/db/with-company.ts'
import { approversFor } from '../src/reports/access.ts'
import { moveReport } from '../src/reports/engine.ts'
import { seedReport, seedSubmission } from './support/expenses.ts'
import {
  queuedEmails,
  seedCompany,
  seedInvitation,
  seedMember,
  seedPerson,
  seedProvider,
  seedSession,
} from './support/identity.ts'
import { policiesOn, rightsOf } from './support/identity-catalog.ts'
import { untilWaiting } from './support/locks.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { startTestServer } from './support/server.ts'

const NOBODY = '00000000-0000-4000-8000-000000000000'
const denied = { cause: { code: '42501' } }

type Name = 'ada' | 'ben' | 'cleo' | 'dan'

let database: TestDatabase
let superDb: Db
let authDb: Db
let server: Awaited<ReturnType<typeof startTestServer>>
/** Each test has its own company: Ada administers it, Ben and Cleo can approve, and Dan is an employee. */
let acme: string
let domain: string
let people: Record<Name, { id: string; cookie: string }>

beforeAll(async () => {
  database = await createTestDatabase()
  superDb = createDb(database.superuserUrl)
  authDb = createDb(database.authUrl)
  server = await startTestServer(database)
})

afterAll(async () => {
  await server?.stop()
  await Promise.all([superDb, authDb].map((handle) => handle?.$client.end()))
  await database?.drop()
})

beforeEach(async () => {
  acme = (await seedCompany(superDb)).id
  domain = `${acme}.test`
  const add = async (name: Name, roles: Role[]) => {
    const { id } = await seedPerson(superDb, {
      email: `${name}@${domain}`,
      name: name[0]?.toUpperCase() + name.slice(1),
    })
    await seedMember(superDb, acme, id, roles)
    return { id, cookie: (await seedSession(superDb, id, 'password+totp')).cookie }
  }
  people = {
    ada: await add('ada', ['admin']),
    ben: await add('ben', ['manager']),
    cleo: await add('cleo', ['manager']),
    dan: await add('dan', ['employee']),
  }
})

async function send(who: Name, method: string, url: string, body?: unknown, company = acme) {
  const answer = await server.call(method, `/api${url}`, { cookie: people[who].cookie, company, body })
  return [answer.statusCode, answer.json()]
}
const refused = (status: number, code: string) => [status, { code }]

/** Makes a team as Ada does, and returns its id. */
async function newTeam(name: string, input: { managerId?: string | null; newcomers?: boolean } = {}): Promise<string> {
  const id = randomUUID()
  expect(await send('ada', 'POST', '/teams', { id, name, ...input })).toMatchObject([201, { id, name }])
  return id
}
const patchTeam = (id: string, body: object) => send('ada', 'PATCH', `/teams/${id}`, body)
const patchPerson = (userId: string, body: object) => send('ada', 'PATCH', `/people/${userId}`, body)
const setMembers = (id: string, add: string[], remove: string[] = []) =>
  send('ada', 'PUT', `/teams/${id}/members`, { add, remove })

const teamOf = async (userId: string): Promise<string | null> => {
  const [row] = await superDb
    .select({ teamId: personSettings.teamId })
    .from(personSettings)
    .where(and(eq(personSettings.companyId, acme), eq(personSettings.userId, userId)))
  return row?.teamId ?? null
}

/** The changes of teams and of who is in them, in the order of the activity log. */
const teamChanges = () =>
  superDb
    .select({
      actorId: settingChange.actorId,
      target: settingChange.targetId,
      before: settingChange.before,
      after: settingChange.after,
    })
    .from(settingChange)
    .innerJoin(
      auditEvent,
      and(eq(auditEvent.companyId, settingChange.companyId), eq(auditEvent.targetId, sql`${settingChange.id}::text`)),
    )
    .where(and(eq(settingChange.companyId, acme), eq(settingChange.area, 'team')))
    .orderBy(auditEvent.seq)

/** What the activity log keeps of each time someone became a member, or accepted an invitation, in its order. */
const entries = async () => {
  const events = await superDb
    .select({ action: auditEvent.action, actorId: auditEvent.actorId, data: auditEvent.data })
    .from(auditEvent)
    .where(
      and(eq(auditEvent.companyId, acme), inArray(auditEvent.action, ['invitation.accepted', 'member.provisioned'])),
    )
    .orderBy(auditEvent.seq)
  return events.map(({ action, actorId, data }) => [action, actorId, (data as { teamId?: string | null }).teamId])
}

const invite = (name: string, body: object = {}) =>
  send('ada', 'POST', '/invitations', { email: `${name}@${domain}`, roles: ['employee'], ...body })

/** Accepts the last invitation of an address, with a new account unless `cookie` is a session, and returns the person. */
async function accept(name: string, cookie?: string): Promise<string> {
  const email = `${name}@${domain}`
  const sent = (await queuedEmails(superDb, 'invitation')).filter((message) => message.to === email).at(-1)
  const token = new URL(sent?.data.link ?? '').hash.split('token=')[1]
  const account = cookie === undefined ? { name, password: 'correct horse battery staple' } : {}
  const answer = await server.call('POST', '/api/invitations/accept', {
    cookie,
    body: { companyId: acme, token, email, ...account },
  })
  expect(answer.statusCode).toBe(200)
  return userIdOf(name)
}

async function userIdOf(name: string): Promise<string> {
  const [account] = await superDb
    .select({ id: authUser.id })
    .from(authUser)
    .where(eq(authUser.emailNormalized, `${name}@${domain}`))
  if (!account) throw new Error(`${name} has no account`)
  return account.id
}

/** Signs a person in with the provider of the company for the first time, and returns the person. */
async function signInWithSso(name: string): Promise<string> {
  const { id: providerId } = await seedProvider(superDb, acme, { verifiedDomain: domain })
  const { userId } = await withCompany(server.deps.authDb, acme, async (tx) => {
    const provider = await loadProvider(tx, providerId)
    if (!provider) throw new Error('The provider was not found')
    const assertion = { subject: name, email: `${name}@${domain}`, emailVerified: true, name }
    return resolveSsoIdentity(tx, server.deps, provider, assertion, null)
  })
  return userId
}

const removeMember = (userId: string) =>
  superDb
    .update(membership)
    .set({ removedAt: new Date() })
    .where(and(eq(membership.companyId, acme), eq(membership.userId, userId)))

/** Sends a report with one expense, as its owner does. */
async function sendExpense(ownerId: string): Promise<string> {
  const { id: reportId } = await seedReport(superDb, acme, ownerId, { state: 'draft', expenses: [{ amount: 4650 }] })
  await superDb.update(expense).set({ lockedAt: new Date() }).where(eq(expense.reportId, reportId))
  await seedSubmission(superDb, { companyId: acme, reportId, round: 1, total: 4650 })
  await move(reportId, 'submit', { as: 'owner', userId: ownerId }, { totals: { total: 4650, paidOut: 4650 } })
  return reportId
}

type Move = Parameters<typeof moveReport>[2]
const move = (reportId: string, action: 'submit' | 'approve', by: Move['by'], more: Partial<Move> = {}) =>
  withCompany(server.deps.db, acme, (tx) =>
    moveReport(tx, server.deps, { companyId: acme, reportId, action, by, ...more }),
  )
const approve = (reportId: string, userId: string) =>
  move(reportId, 'approve', { as: 'approver', userId, actingFor: null })

/** Who can approve a report now, and whether that is because nobody was chosen who can. */
const approversNow = (reportId: string) =>
  withCompany(server.deps.db, acme, async (tx) => {
    const [row] = await tx
      .select()
      .from(report)
      .where(and(eq(report.companyId, acme), eq(report.id, reportId)))
    if (!row) throw new Error('The report was not found')
    const { approvers, fallback } = await approversFor(tx, server.deps, row)
    return { approvers: approvers.map(({ userId }) => userId).sort(), fallback }
  })
const only = (userId: string) => ({ approvers: [userId], fallback: false })

describe('the manager of a team', () => {
  test('approves the first expense of someone invited into it, without any other setting', async () => {
    const sales = await newTeam('Sales', { managerId: people.ben.id })
    expect(await invite('nora', { teamId: sales })).toMatchObject([201, {}])
    expect(await send('ada', 'GET', '/invitations')).toMatchObject([200, { invitations: [{ teamId: sales }] }])

    const nora = await accept('nora')
    const reportId = await sendExpense(nora)
    expect(await approversNow(reportId)).toEqual(only(people.ben.id))
    await expect(approve(reportId, people.cleo.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(await approve(reportId, people.ben.id)).toMatchObject({ state: 'approved' })
  })

  test('approves the first expense of someone who came through single sign-on, in the team for newcomers', async () => {
    await newTeam('Sales', { managerId: people.cleo.id })
    const everyone = await newTeam('Everyone', { managerId: people.ben.id, newcomers: true })
    const nora = await signInWithSso('nora')
    expect(await teamOf(nora)).toBe(everyone)
    const reportId = await sendExpense(nora)
    expect(await approversNow(reportId)).toEqual(only(people.ben.id))
    expect(await approve(reportId, people.ben.id)).toMatchObject({ state: 'approved' })
  })

  test('counts at once when another one is chosen, for what already waits too', async () => {
    const sales = await newTeam('Sales', { managerId: people.ben.id })
    await patchPerson(people.dan.id, { teamId: sales })
    const reportId = await sendExpense(people.dan.id)
    expect(await approversNow(reportId)).toEqual(only(people.ben.id))
    expect(await patchTeam(sales, { managerId: people.cleo.id })).toMatchObject([200, { manager: { name: 'Cleo' } }])
    expect(await approversNow(reportId)).toEqual(only(people.cleo.id))
    // Without anyone, everyone who can approve is asked.
    expect(await patchTeam(sales, { managerId: null })).toMatchObject([200, { manager: null, managerValid: false }])
    const both = [people.ben.id, people.cleo.id].sort()
    expect(await approversNow(reportId)).toEqual({ approvers: both, fallback: true })
  })

  test('gives way to one chosen for the person, and comes back when that one is taken away', async () => {
    const { ben, cleo, dan } = people
    const sales = await newTeam('Sales', { managerId: ben.id })
    expect(await patchPerson(dan.id, { teamId: sales })).toMatchObject([
      200,
      { teamId: sales, managerId: ben.id, managerFrom: 'team', managerValid: true },
    ])
    const reportId = await sendExpense(dan.id)
    expect(await patchPerson(dan.id, { managerId: cleo.id })).toMatchObject([
      200,
      { teamId: sales, managerId: cleo.id, managerFrom: 'person' },
    ])
    expect(await approversNow(reportId)).toEqual(only(cleo.id))
    expect(await send('dan', 'GET', '/people/me')).toMatchObject([200, { manager: { userId: cleo.id, name: 'Cleo' } }])

    expect(await patchPerson(dan.id, { managerId: null })).toMatchObject([
      200,
      { managerId: ben.id, managerFrom: 'team' },
    ])
    expect(await approversNow(reportId)).toEqual(only(ben.id))
    expect(await send('dan', 'GET', '/people/me')).toMatchObject([200, { manager: { userId: ben.id, name: 'Ben' } }])
    expect(await patchPerson(dan.id, { teamId: null })).toMatchObject([
      200,
      { teamId: null, managerId: null, managerFrom: null, managerValid: false },
    ])
  })

  test('never approves their own expenses, though they are in the team', async () => {
    const { ben, cleo } = people
    const sales = await newTeam('Sales', { managerId: ben.id })
    expect(await patchPerson(ben.id, { teamId: sales })).toMatchObject([
      200,
      { teamId: sales, managerId: null, managerFrom: null },
    ])
    expect(await send('ben', 'GET', '/people/me')).toMatchObject([200, { manager: null }])
    const reportId = await sendExpense(ben.id)
    const { approvers, fallback } = await approversNow(reportId)
    expect(fallback).toBe(true)
    expect(approvers).toContain(cleo.id)
    expect(approvers).not.toContain(ben.id)
    await expect(approve(reportId, ben.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  test('is a member who can approve', async () => {
    const outsider = (await seedPerson(superDb, { email: `gil@${domain}` })).id
    const sales = await newTeam('Sales')
    for (const managerId of [people.dan.id, people.ada.id, outsider, NOBODY]) {
      const notAllowed = refused(422, 'MANAGER_NOT_ALLOWED')
      expect(await send('ada', 'POST', '/teams', { id: randomUUID(), name: 'Other', managerId })).toEqual(notAllowed)
      expect(await patchTeam(sales, { managerId })).toEqual(notAllowed)
    }
    await patchTeam(sales, { managerId: people.ben.id })
    await removeMember(people.ben.id)
    expect(await send('ada', 'GET', '/teams')).toMatchObject([
      200,
      { teams: [{ manager: { name: 'Ben' }, managerValid: false }] },
    ])
  })
})

describe('a manager who leaves', () => {
  const memberIdOf = async (userId: string) => {
    const [found] = await superDb
      .select({ id: membership.id })
      .from(membership)
      .where(and(eq(membership.companyId, acme), eq(membership.userId, userId)))
    return found?.id ?? ''
  }
  const remove = async (userId: string) => send('ada', 'DELETE', `/members/${await memberIdOf(userId)}`)

  test('is said to leave teams and people without an approver, and the lists say which', async () => {
    const { ben, cleo, dan } = people
    const [sales, support, old] = [
      await newTeam('Sales', { managerId: ben.id }),
      await newTeam('Support', { managerId: ben.id }),
      await newTeam('Old', { managerId: ben.id }),
    ]
    const other = await newTeam('Other', { managerId: cleo.id })
    await patchTeam(old, { archived: true })
    // Dan has the manager of his team, Cleo a manager of her own, and Ben would have been his own.
    await setMembers(sales, [dan.id, ben.id])
    await setMembers(other, [cleo.id])
    await patchPerson(cleo.id, { managerId: ben.id })
    await invite('gone', { teamId: support })
    const gone = await accept('gone')
    await removeMember(gone)

    expect(await remove(ben.id)).toEqual([200, { teams: 2, people: 2 }])
    const [, { teams }] = await send('ada', 'GET', '/teams')
    expect(teams.map(({ id, managerValid }: { id: string; managerValid: boolean }) => [id, managerValid])).toEqual([
      [other, true],
      [sales, false],
      [support, false],
    ])
    const [, listed] = await send('ada', 'GET', '/people')
    const without = listed.people.filter((each: { managerId: string | null; managerValid: boolean }) => {
      return each.managerId !== null && !each.managerValid
    })
    expect(without.map(({ userId }: { userId: string }) => userId).sort()).toEqual([cleo.id, dan.id].sort())
  })

  test('leaves nobody when nothing names them', async () => {
    await newTeam('Sales', { managerId: people.ben.id })
    expect(await remove(people.cleo.id)).toEqual([200, { teams: 0, people: 0 }])
    expect(await remove(people.dan.id)).toEqual([200, { teams: 0, people: 0 }])
  })
})

describe('the team that a newcomer enters', () => {
  test('is the one for newcomers when the invitation names none, or one that was archived meanwhile', async () => {
    const [sales, everyone] = [await newTeam('Sales'), await newTeam('Everyone', { newcomers: true })]
    await invite('nora')
    await invite('omar', { teamId: sales })
    expect(await patchTeam(sales, { archived: true })).toMatchObject([200, { id: sales }])
    expect(await teamOf(await accept('nora'))).toBe(everyone)
    expect(await teamOf(await accept('omar'))).toBe(everyone)
  })

  test('is on the invitation, with who approves for it', async () => {
    const { ben, cleo } = people
    const place = async (name: string, teamId: string | null) => {
      const email = `${name}@${domain}`
      const { id, token } = await seedInvitation(superDb, acme, email, ['employee'])
      await superDb.update(invitation).set({ teamId }).where(eq(invitation.id, id))
      const answer = await server.call('POST', '/api/invitations/inspect', { body: { companyId: acme, token } })
      expect(answer.statusCode).toBe(200)
      const { team: entered, approver, ...rest } = answer.json()
      expect(rest).toEqual({
        companyName: expect.any(String),
        email,
        accountExists: name === 'cleo',
        needsPassword: name === 'cleo',
      })
      return [entered, approver]
    }
    expect(await place('nora', null)).toEqual([null, null])

    const sales = await newTeam('Sales', { managerId: ben.id })
    // Without a team named, and without one for newcomers, no team is entered.
    expect(await place('omar', null)).toEqual([null, null])
    expect(await place('pia', sales)).toEqual(['Sales', 'Ben'])
    await newTeam('Everyone', { managerId: cleo.id, newcomers: true })
    expect(await place('quinn', null)).toEqual(['Everyone', 'Cleo'])
    // Nobody approves their own expenses.
    await removeMember(cleo.id)
    await superDb.update(membership).set({ removedAt: null }).where(eq(membership.userId, cleo.id))
    expect(await place('cleo', null)).toEqual(['Everyone', null])

    // Who left, or can approve no more, is not the one who will.
    await superDb
      .update(membership)
      .set({ roles: ['employee'] })
      .where(eq(membership.userId, ben.id))
    expect(await place('rosa', sales)).toEqual(['Sales', null])
    await superDb
      .update(membership)
      .set({ roles: ['manager'] })
      .where(eq(membership.userId, ben.id))
    await removeMember(ben.id)
    expect(await place('sam', sales)).toEqual(['Sales', null])
    await superDb.update(team).set({ managerId: null }).where(eq(team.id, sales))
    expect(await place('tom', sales)).toEqual(['Sales', null])

    // Archived meanwhile: the person enters the one for newcomers, and is told so.
    expect(await patchTeam(sales, { archived: true })).toMatchObject([200, { id: sales }])
    expect(await place('uma', sales)).toEqual(['Everyone', 'Cleo'])
  })

  test('is in the activity log, whichever way the person came', async () => {
    const [sales, support] = [await newTeam('Sales'), await newTeam('Support')]
    const everyone = await newTeam('Everyone', { newcomers: true })
    await setMembers(sales, [people.dan.id])
    await removeMember(people.dan.id)
    await invite('nora', { teamId: sales })
    await invite('omar')
    await invite('pia', { teamId: support })
    await invite('dan')
    await patchTeam(support, { archived: true })
    const [nora, omar, pia] = [await accept('nora'), await accept('omar'), await accept('pia')]
    await accept('dan', people.dan.cookie)
    const quinn = await signInWithSso('quinn')
    // A member already: no team is entered, whatever the invitation names.
    const { id: invitationId } = await seedInvitation(superDb, acme, `ben@${domain}`, ['employee'])
    await superDb.update(invitation).set({ teamId: sales }).where(eq(invitation.id, invitationId))
    await withCompany(server.deps.authDb, acme, (tx) =>
      takeInvitation(tx, server.deps, { companyId: acme, invitationId, userId: people.ben.id }),
    )
    expect(await teamOf(people.ben.id)).toBeNull()
    expect(await entries()).toEqual([
      ['invitation.accepted', nora, sales],
      ['invitation.accepted', omar, everyone],
      ['invitation.accepted', pia, everyone],
      ['invitation.accepted', people.dan.id, everyone],
      ['member.provisioned', quinn, everyone],
      ['invitation.accepted', people.ben.id, undefined],
    ])
  })

  test('is in the history of the teams, in the order of time and page by page', async () => {
    const everyone = await newTeam('Everyone', { newcomers: true })
    const sales = await newTeam('Sales')
    await invite('nora', { teamId: sales })
    await invite('omar')
    const nora = await accept('nora')
    await setMembers(everyone, [nora])
    const quinn = await signInWithSso('quinn')
    const omar = await accept('omar')
    await patchTeam(sales, { name: 'Sales and support' })

    const { ada } = people
    const moved = (userId: string, from: string | null, to: string | null) => ({
      before: { people: [{ userId, teamId: from }] },
      after: { people: [{ userId, teamId: to }] },
    })
    const change = (actor: { userId: string; name: string }, targetId: string, values: object) =>
      expect.objectContaining({ actor, area: 'team', targetId, ...values })
    const byAda = { userId: ada.id, name: 'Ada' }
    const newest = [
      change(byAda, sales, { before: { name: 'Sales' }, after: { name: 'Sales and support' } }),
      change({ userId: omar, name: 'omar' }, everyone, moved(omar, null, everyone)),
      change({ userId: quinn, name: 'quinn' }, everyone, moved(quinn, null, everyone)),
      change(byAda, everyone, moved(nora, sales, everyone)),
      change({ userId: nora, name: 'nora' }, sales, moved(nora, null, sales)),
      change(byAda, sales, { before: null }),
      change(byAda, everyone, { before: null }),
    ]
    type Change = { id: string; at: string }
    const list = async (query: string) => {
      const [status, body] = await send('ada', 'GET', `/setting-changes?${query}`)
      expect(status).toBe(200)
      return body as { changes: Change[]; next: string | null }
    }
    const whole = await list('area=team')
    expect(whole).toEqual({ changes: newest, next: null })
    expect((await list('')).changes).toEqual(newest)
    expect((await list('area=manager')).changes).toEqual([])

    // Each has an id of its own, the same each time, and no page repeats or loses one.
    const paged: Change[] = []
    for (let next: string | null = ''; next !== null; ) {
      const page: Awaited<ReturnType<typeof list>> = await list(`area=team&limit=2${next && `&before=${next}`}`)
      paged.push(...page.changes)
      next = page.next
    }
    expect(paged).toEqual(whole.changes)
    expect(new Set(paged.map(({ id }) => id)).size).toBe(newest.length)
  })

  test('leaves no trace in the history for whoever enters none', async () => {
    await invite('nora')
    await accept('nora')
    expect((await send('ada', 'GET', '/setting-changes?area=team'))[1]).toEqual({ changes: [], next: null })
  })

  test('is none when no team is for newcomers', async () => {
    await newTeam('Sales')
    await invite('nora')
    expect(await teamOf(await accept('nora'))).toBeNull()
    expect(await teamOf(await signInWithSso('omar'))).toBeNull()
  })

  test('is not one that is being archived while the person arrives', async () => {
    const [sales, everyone] = [await newTeam('Sales'), await newTeam('Everyone', { newcomers: true })]
    await invite('nora', { teamId: sales })
    let archiving: Promise<unknown> | undefined
    let accepting: Promise<string> | undefined
    await superDb.transaction(async (tx) => {
      // The archiving has the lock of the teams and waits for this row, and the acceptance waits for the archiving.
      await tx.select().from(team).where(eq(team.id, sales)).for('update')
      archiving = patchTeam(sales, { archived: true })
      await untilWaiting(superDb, 1)
      accepting = accept('nora')
      await untilWaiting(superDb, 2)
    })
    expect(await archiving).toMatchObject([200, {}])
    expect(await teamOf((await accepting) ?? '')).toBe(everyone)
  })

  test('is chosen again for someone who comes back', async () => {
    const [sales, support] = [await newTeam('Sales'), await newTeam('Support')]
    await setMembers(sales, [people.dan.id])
    await removeMember(people.dan.id)
    await invite('dan', { teamId: support })
    expect(await accept('dan', people.dan.cookie)).toBe(people.dan.id)
    expect(await teamOf(people.dan.id)).toBe(support)

    await removeMember(people.dan.id)
    await invite('dan')
    await accept('dan', people.dan.cookie)
    expect(await teamOf(people.dan.id)).toBeNull()
    expect((await entries()).map(([, , teamId]) => teamId)).toEqual([support, null])
  })

  test('brings its manager to someone who comes back, in place of the manager and the substitute of before', async () => {
    const { ben, cleo, dan } = people
    await newTeam('Everyone', { managerId: ben.id, newcomers: true })
    await patchPerson(dan.id, { managerId: cleo.id })
    const absence = { substituteId: cleo.id, substituteFrom: '2026-12-24', substituteUntil: '2126-12-31' }
    const ofDan = and(eq(personSettings.companyId, acme), eq(personSettings.userId, dan.id))
    await superDb.update(personSettings).set(absence).where(ofDan)
    const waiting = await sendExpense(dan.id)
    await removeMember(dan.id)
    // What still waits stays with the manager of before for as long as the person is away.
    expect(await approversNow(waiting)).toEqual(only(cleo.id))

    await invite('dan')
    await accept('dan', dan.cookie)
    expect(await superDb.select().from(personSettings).where(ofDan)).toMatchObject([
      { managerId: null, substituteId: null, substituteFrom: null, substituteUntil: null },
    ])
    expect(await approversNow(waiting)).toEqual(only(ben.id))
    expect(await approversNow(await sendExpense(dan.id))).toEqual(only(ben.id))
  })

  test('is one at most: of two chosen at once, one wins', async () => {
    const teams = [await newTeam('Sales'), await newTeam('Support')]
    const answers = await Promise.all(teams.map((id) => patchTeam(id, { newcomers: true })))
    expect(answers.map(([status]) => status)).toEqual([200, 200])
    const chosen = await superDb
      .select({ id: team.id })
      .from(team)
      .where(and(eq(team.companyId, acme), team.newcomers))
    expect(chosen).toHaveLength(1)
    // The one that lost it is in the history as well.
    const [winner] = chosen
    const loser = teams.find((id) => id !== winner?.id)
    expect((await teamChanges()).filter(({ before }) => before !== null)).toEqual([
      { actorId: people.ada.id, target: loser, before: { newcomers: false }, after: { newcomers: true } },
      { actorId: people.ada.id, target: loser, before: { newcomers: true }, after: { newcomers: false } },
      { actorId: people.ada.id, target: winner?.id, before: { newcomers: false }, after: { newcomers: true } },
    ])
    await expect(
      superDb.insert(team).values({ companyId: acme, name: 'Third', newcomers: true }),
    ).rejects.toMatchObject({ cause: { code: '23505' } })
  })
})

describe('a team', () => {
  test('is made once, listed with how many people it has, and changed with its older values', async () => {
    const { ada, ben, dan } = people
    const id = randomUUID()
    const body = { id, name: 'Sales', managerId: ben.id }
    const sales = {
      ...{ id, name: 'Sales', manager: { userId: ben.id, name: 'Ben' }, managerValid: true },
      ...{ members: 0, newcomers: false },
    }
    expect(await send('ada', 'POST', '/teams', body)).toEqual([201, sales])
    expect(await send('ada', 'POST', '/teams', body)).toEqual([200, sales])
    const support = await newTeam('support')
    await setMembers(id, [ben.id, dan.id])
    await removeMember(ben.id)
    expect(await patchTeam(id, { name: ' Verkauf ' })).toMatchObject([200, { name: 'Verkauf', members: 1 }])
    // The same again changes nothing, so nothing is kept.
    expect(await patchTeam(id, { name: 'Verkauf' })).toMatchObject([200, { name: 'Verkauf' }])
    expect(await send('ada', 'GET', '/teams')).toEqual([
      200,
      {
        teams: [
          { id: support, name: 'support', manager: null, managerValid: false, members: 0, newcomers: false },
          { ...sales, name: 'Verkauf', managerValid: false, members: 1 },
        ],
      },
    ])
    const changes = await teamChanges()
    expect(changes).toHaveLength(4)
    expect(changes[0]).toEqual({
      actorId: ada.id,
      target: id,
      before: null,
      after: { name: 'Sales', managerId: ben.id, newcomers: false },
    })
    expect(changes[3]).toEqual({
      actorId: ada.id,
      target: id,
      before: { name: 'Sales' },
      after: { name: 'Verkauf' },
    })
  })

  test('has a name of its own among those that are not archived', async () => {
    const [sales, support] = [await newTeam('Sales'), await newTeam('Support')]
    const taken = refused(409, 'NAME_TAKEN')
    expect(await send('ada', 'POST', '/teams', { id: randomUUID(), name: 'SALES' })).toEqual(taken)
    expect(await patchTeam(support, { name: 'sales' })).toEqual(taken)
    await patchTeam(sales, { archived: true })
    expect(await patchTeam(support, { name: 'Sales' })).toMatchObject([200, { name: 'Sales' }])
    expect(await patchTeam(sales, { archived: false })).toEqual(taken)
    for (const name of ['', 'a'.repeat(101), 'two\nlines']) {
      expect(await patchTeam(support, { name })).toEqual(refused(400, 'INVALID_REQUEST'))
    }
  })

  test('is not archived while it has people', async () => {
    const sales = await newTeam('Sales', { newcomers: true })
    await setMembers(sales, [people.dan.id])
    expect(await patchTeam(sales, { archived: true })).toEqual(refused(409, 'TEAM_NOT_EMPTY'))
    await removeMember(people.dan.id)
    expect(await patchTeam(sales, { archived: true, newcomers: true })).toEqual(refused(400, 'INVALID_REQUEST'))
    expect(await patchTeam(sales, { archived: true })).toMatchObject([200, { newcomers: false }])
    expect(await send('ada', 'GET', '/teams')).toEqual([200, { teams: [] }])
    expect(await patchTeam(sales, { newcomers: true })).toEqual(refused(400, 'INVALID_REQUEST'))
    expect(await patchPerson(people.ben.id, { teamId: sales })).toEqual(refused(422, 'UNKNOWN_TEAM'))
    expect(await setMembers(sales, [people.ben.id])).toEqual(refused(404, 'NOT_FOUND'))
  })

  test('of another company is unknown, in an invitation too', async () => {
    const bravo = (await seedCompany(superDb, { name: 'Bravo' })).id
    const theirs = randomUUID()
    await superDb.insert(team).values({ id: theirs, companyId: bravo, name: 'Sales', newcomers: true })
    for (const teamId of [theirs, NOBODY]) {
      expect(await patchPerson(people.dan.id, { teamId })).toEqual(refused(422, 'UNKNOWN_TEAM'))
      expect(await invite('nora', { teamId })).toEqual(refused(422, 'UNKNOWN_TEAM'))
      expect(await patchTeam(teamId, { name: 'Mine' })).toEqual(refused(404, 'NOT_FOUND'))
      expect(await setMembers(teamId, [people.dan.id])).toEqual(refused(404, 'NOT_FOUND'))
    }
    expect(await superDb.$count(invitation, eq(invitation.companyId, acme))).toBe(0)
    expect(await teamOf(await signInWithSso('omar'))).toBeNull()
    // Their id is as free here as any other.
    expect(await send('ada', 'POST', '/teams', { id: theirs, name: 'Sales' })).toMatchObject([201, { members: 0 }])
  })

  test('is an administrator’s to change', async () => {
    const sales = await newTeam('Sales')
    const forbidden = refused(403, 'FORBIDDEN')
    expect(await send('ben', 'GET', '/teams')).toEqual(forbidden)
    expect(await send('ben', 'POST', '/teams', { id: randomUUID(), name: 'Mine' })).toEqual(forbidden)
    expect(await send('ben', 'PATCH', `/teams/${sales}`, { managerId: people.ben.id })).toEqual(forbidden)
    expect(await send('ben', 'PUT', `/teams/${sales}/members`, { add: [], remove: [] })).toEqual(forbidden)
  })

  test('is not changed by an administrator who lost the role while the change waited', async () => {
    const sales = await newTeam('Sales')
    await setMembers(sales, [people.dan.id])
    // A company keeps an administrator.
    await seedMember(superDb, acme, (await seedPerson(superDb, { email: `fay@${domain}` })).id, ['admin'])
    const ofDan = and(eq(personSettings.companyId, acme), eq(personSettings.userId, people.dan.id))
    let changes: Promise<unknown>[] = []
    await superDb.transaction(async (tx) => {
      await tx.select().from(personSettings).where(ofDan).for('update')
      changes = [setMembers(sales, [], [people.dan.id])]
      await untilWaiting(superDb, 1)
      changes.push(patchTeam(sales, { managerId: people.ben.id }))
      await untilWaiting(superDb, 2)
      await tx
        .update(membership)
        .set({ roles: ['employee'] })
        .where(and(eq(membership.companyId, acme), eq(membership.userId, people.ada.id)))
    })
    expect(await Promise.all(changes)).toEqual([refused(403, 'FORBIDDEN'), refused(403, 'FORBIDDEN')])
    expect(await teamOf(people.dan.id)).toBe(sales)
  })
})

describe('the people of a team', () => {
  test('are moved together, 500 in one request, and kept with where each came from', async () => {
    const [sales, support] = [await newTeam('Sales'), await newTeam('Support')]
    const ids = Array.from({ length: 500 }, () => randomUUID())
    const rows = sql`unnest(${sql.param(ids)}::uuid[]) as id`
    await superDb.execute(sql`
      insert into auth."user" (id, name, email, email_normalized, email_verified_at)
      select id, 'Someone', id || '@many.test', id || '@many.test', now() from ${rows}`)
    await superDb.execute(sql`
      insert into auth.membership (company_id, user_id, roles, origin)
      select ${acme}, id, '{employee}', 'invitation' from ${rows}`)
    expect(await setMembers(sales, ids)).toMatchObject([200, { id: sales, members: 500 }])
    expect(await setMembers(support, ids)).toMatchObject([200, { id: support, members: 500 }])
    const inSupport = and(eq(personSettings.companyId, acme), eq(personSettings.teamId, support))
    expect(await superDb.$count(personSettings, inSupport)).toBe(500)
    const last = (await teamChanges()).at(-1)
    const everyone = (teamId: string) => ({ people: [...ids].sort().map((userId) => ({ userId, teamId })) })
    expect(last).toEqual({ actorId: people.ada.id, target: support, before: everyone(sales), after: everyone(support) })
    expect(await setMembers(sales, [...ids, people.dan.id])).toEqual(refused(400, 'INVALID_REQUEST'))
  })

  test('leave it without entering another one, and only those who are in it', async () => {
    const { ben, cleo, dan } = people
    const [sales, support] = [await newTeam('Sales'), await newTeam('Support')]
    await setMembers(sales, [ben.id, dan.id])
    await setMembers(support, [cleo.id])
    expect(await setMembers(sales, [ben.id], [dan.id.toUpperCase(), cleo.id])).toMatchObject([200, { members: 1 }])
    expect(await Promise.all([ben, cleo, dan].map(({ id }) => teamOf(id)))).toEqual([sales, support, null])
    expect((await teamChanges()).at(-1)).toEqual({
      actorId: people.ada.id,
      target: sales,
      before: { people: [{ userId: dan.id, teamId: sales }] },
      after: { people: [{ userId: dan.id, teamId: null }] },
    })
  })

  test('are members, and a person is not added and removed at once', async () => {
    const sales = await newTeam('Sales')
    const outsider = (await seedPerson(superDb, { email: `gil@${domain}` })).id
    await removeMember(people.cleo.id)
    for (const id of [outsider, people.cleo.id, NOBODY]) {
      expect(await setMembers(sales, [people.dan.id, id])).toEqual(refused(422, 'UNKNOWN_PERSON'))
      expect(await setMembers(sales, [], [id])).toEqual(refused(422, 'UNKNOWN_PERSON'))
    }
    expect(await setMembers(sales, [people.dan.id], [people.dan.id])).toEqual(refused(400, 'INVALID_REQUEST'))
    expect(await teamOf(people.dan.id)).toBeNull()
  })

  test('are kept in the history when one is moved alone', async () => {
    const sales = await newTeam('Sales')
    await patchPerson(people.dan.id, { teamId: sales })
    await patchPerson(people.dan.id, { teamId: sales })
    await patchPerson(people.dan.id, { teamId: null })
    const dan = (teamId: string | null) => ({ people: [{ userId: people.dan.id, teamId }] })
    expect((await teamChanges()).slice(1)).toEqual([
      { actorId: people.ada.id, target: sales, before: dan(null), after: dan(sales) },
      { actorId: people.ada.id, target: sales, before: dan(sales), after: dan(null) },
    ])
    expect(await patchPerson(people.dan.id, {})).toEqual(refused(400, 'INVALID_REQUEST'))
  })
})

describe('the identity role', () => {
  const TABLES = ['app.person_settings', 'app.team']

  test('has these rights and no other', async () => {
    expect(await rightsOf(superDb, 'reimbear_auth', TABLES)).toEqual([
      'app.person_settings: INSERT (company_id, team_id, user_id), SELECT (company_id, user_id), ' +
        'UPDATE (manager_id, substitute_from, substitute_id, substitute_until, team_id)',
      'app.team: SELECT (archived_at, company_id, id, manager_id, name, newcomers)',
    ])
    expect(await policiesOn(superDb, TABLES)).toEqual([
      'app.person_settings: company_isolation ALL to reimbear_app',
      // What erases the settings of someone who has left, as the owner of the tables.
      'app.person_settings: erasure ALL to reimbear_owner',
      'app.person_settings: identity_company ALL to reimbear_auth',
      'app.team: company_isolation ALL to reimbear_app',
      'app.team: identity_company SELECT to reimbear_auth',
    ])
  })

  test('sees and moves the people of the company of its transaction alone', async () => {
    const bravo = (await seedCompany(superDb, { name: 'Bravo' })).id
    await seedMember(superDb, bravo, people.dan.id, ['employee'])
    const sales = await newTeam('Sales')
    await setMembers(sales, [people.dan.id])

    await withCompany(authDb, bravo, async (tx) => {
      expect(await tx.select({ id: team.id }).from(team).where(eq(team.companyId, acme))).toEqual([])
      const moved = await tx
        .update(personSettings)
        .set({ teamId: null })
        .where(eq(personSettings.companyId, acme))
        .returning({ userId: personSettings.userId })
      expect(moved).toEqual([])
    })
    expect(await authDb.select({ id: team.id }).from(team)).toEqual([])
    const enter = sql`insert into app.person_settings (company_id, user_id) values (${acme}, ${people.ben.id})`
    await expect(withCompany(authDb, bravo, (tx) => tx.execute(enter))).rejects.toMatchObject(denied)
    for (const statement of [
      sql`select created_at from app.team`,
      sql`update app.team set newcomers = true`,
      sql`select manager_id from app.person_settings`,
      sql`select team_id from app.person_settings`,
      sql`select substitute_id from app.person_settings`,
      // It takes a manager or a substitute away, and chooses none.
      sql`update app.person_settings set manager_id = ${people.ben.id}`,
      sql`update app.person_settings
        set substitute_id = ${people.ben.id}, substitute_from = '2026-12-24', substitute_until = '2026-12-31'`,
      sql`insert into app.person_settings (company_id, user_id, manager_id)
        values (${acme}, ${people.cleo.id}, ${people.ben.id})`,
      sql`update app.person_settings set reading_seen_at = now()`,
      sql`select 1 from app.setting_change`,
      sql`delete from app.person_settings`,
    ]) {
      await expect(withCompany(authDb, acme, (tx) => tx.execute(statement))).rejects.toMatchObject(denied)
    }
  })
})
