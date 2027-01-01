import { Writable } from 'node:stream'
import type { Role } from '@reimbear/core'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { hashPassword } from '../src/auth/passwords.ts'
import { decryptSecret, deriveKey } from '../src/crypto/secrets.ts'
import { bankAccount } from '../src/db/accounting-schema.ts'
import { authUser, membership } from '../src/db/auth-schema.ts'
import { createDb, type Db } from '../src/db/client.ts'
import { notice, noticePreference, settingChange } from '../src/db/expense-schema.ts'
import { auditEvent } from '../src/db/schema.ts'
import { withCompany } from '../src/db/with-company.ts'
import { outboxRow } from '../src/jobs/outbox.ts'
import { renderEmail } from '../src/jobs/render.ts'
import { remind } from '../src/notices/reminders.ts'
import { confirmedAccount } from '../src/people/bank-accounts.ts'
import { queuedEmails, seedCompany, seedMember, seedPerson, seedProvider, seedSession } from './support/identity.ts'
import { lockLog, untilWaiting } from './support/locks.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { actionsOf, rawRows } from './support/rows.ts'
import { startTestServer } from './support/server.ts'
import { key as masterKey } from './valid-env.ts'

const PASSWORD = 'a long enough password'

// The accounts of the examples in the Swiss Payment Standards 2026, chapter 5, and in the IBAN registry.
const FIRST = 'CH7280005000088877766'
const SECOND = 'CH9300762011623852957'
const THIRD = 'DE89370400440532013000'
const FOURTH = 'FR1420041010050500013M02606'
// The example of the Swiss guidelines for the QR-bill.
const QR = 'CH4431999123000889012'

const address = { street: 'Rosenauweg', buildingNumber: '4', postCode: '8036', town: 'Zurich', country: 'CH' }
const entry = (iban: string) => ({ iban, name: 'Peter Haller', address, password: PASSWORD })

let database: TestDatabase
let superDb: Db
let server: Awaited<ReturnType<typeof startTestServer>>
/** Of `PASSWORD`, for everyone: hashing is slow on purpose. */
let passwordHash: string
const log: string[] = []

beforeAll(async () => {
  database = await createTestDatabase()
  superDb = createDb(database.superuserUrl)
  passwordHash = await hashPassword(PASSWORD)
  const logStream = new Writable({
    write(chunk, _encoding, done) {
      log.push(String(chunk))
      done()
    },
  })
  server = await startTestServer(database, { env: { LOG_LEVEL: 'trace' }, build: { logStream } })
})

afterAll(async () => {
  await server?.stop()
  await superDb?.$client.end()
  await database?.drop()
})

let clients = 0

type Path = '/api/bank-account' | '/api/company-account'

/** A company with these people, and what each of them can do there. */
async function team<N extends string>(roles: Record<N, Role[]>) {
  const { id: company } = await seedCompany(superDb)
  const ids = {} as Record<N, string>
  const cookies = {} as Record<N, string>
  for (const name of Object.keys(roles) as N[]) {
    const { id } = await seedPerson(superDb, { email: `${name}@${company}.test`, name })
    await superDb.update(authUser).set({ passwordHash }).where(eq(authUser.id, id))
    await seedMember(superDb, company, id, roles[name])
    ids[name] = id
    cookies[name] = (await seedSession(superDb, id, 'password+totp')).cookie
  }
  /** Each request comes from another address, so that the limits of a client play no part. */
  const send = async (who: N, method: string, url: string, body?: unknown, cookie = cookies[who]) => {
    clients += 1
    const ip = `10.0.${clients >> 8}.${clients & 255}`
    const answer = await server.call(method, url, { cookie, company, body, ip })
    return [answer.statusCode, answer.body === '' ? null : answer.json()] as const
  }
  const accounts = () => superDb.select().from(bankAccount).where(eq(bankAccount.companyId, company))
  /** Enters an account, and returns its id. */
  const enter = async (who: N, iban: string, path: Path = '/api/bank-account'): Promise<string> => {
    const [status, body] = await send(who, 'PUT', path, entry(iban))
    expect([status, body.pending?.ibanEnd]).toEqual([200, iban.slice(-4)])
    return body.pending.id
  }
  const decide = (who: N, id: string, decision: 'confirm' | 'refuse' | 'use-again' = 'confirm') =>
    send(
      who,
      'POST',
      `/api/bank-accounts/${id}/${decision}`,
      decision === 'refuse' ? undefined : { password: PASSWORD },
    )
  const paidTo = async (who: N | null) => {
    const found = await withCompany(server.deps.db, company, (tx) =>
      confirmedAccount(tx, server.deps, company, who === null ? null : ids[who]),
    )
    return found && { ...found, id: undefined }
  }
  const stateOf = async (id: string) => (await accounts()).find((account) => account.id === id)?.state
  const told = async () => {
    const rows = await superDb.select().from(notice).where(eq(notice.companyId, company)).orderBy(notice.createdAt)
    const nameOf = (id: string) => (Object.keys(ids) as N[]).find((name) => ids[name] === id)
    return rows.map(({ userId, kind, data }) => [nameOf(userId), kind, (data as { accountId: string }).accountId])
  }
  const setRoles = async (who: N, changes: { roles?: Role[]; removedAt?: Date }, db: Pick<Db, 'update'> = superDb) => {
    await db
      .update(membership)
      .set(changes)
      .where(and(eq(membership.companyId, company), eq(membership.userId, ids[who])))
  }
  return { company, ids, cookies, send, accounts, enter, decide, paidTo, stateOf, told, setRoles }
}

const refused = (status: number, code: string) => [status, { code }]
const DONE = [204, null]
const NOTHING_YET = { confirmed: null, pending: null, refused: null, held: null }
const NOTHING = [200, NOTHING_YET]

describe('entering an account', () => {
  test('an IBAN cannot be read in the database, the outbox or the log', async () => {
    const { send, enter, decide, company } = await team({
      ada: ['employee'],
      nora: ['accountant'],
      omar: ['accountant'],
    })
    const id = await enter('ada', FIRST)
    await send('nora', 'GET', '/api/bank-accounts/pending')
    await decide('nora', id)
    await enter('ada', SECOND)
    await enter('nora', THIRD, '/api/company-account')
    expect((await send('ada', 'PUT', '/api/bank-account', { ...entry(FOURTH), name: 'http://x' }))[0]).toBe(400)
    expect((await send('ada', 'PUT', '/api/bank-account', entry(`${FOURTH.slice(0, -1)}7`)))[0]).toBe(422)

    const tables = ['bank_account', 'notice', 'audit_event', 'setting_change'].map((name) => `app.${name}`)
    const stored = await Promise.all(
      [...tables, 'auth.outbox', 'auth.rate_limit'].map((name) => rawRows(superDb, name)),
    )
    const outboxKey = deriveKey(masterKey, 'outbox')
    const queued = (await superDb.select().from(outboxRow)).map(({ id, payloadEncrypted }) =>
      decryptSecret(outboxKey, payloadEncrypted, `outbox:${id}`),
    )
    expect(stored[0]?.filter((row) => row.company_id === company)).toHaveLength(3)
    expect(log.some((line) => line.includes('/api/bank-account'))).toBe(true)
    const everything = JSON.stringify([stored, queued, log]).replaceAll(/\s/g, '')
    // Neither whole nor without its last characters, which are kept to be shown.
    for (const iban of [FIRST, SECOND, THIRD, FOURTH]) expect(everything).not.toContain(iban.slice(4, -4))
    expect(everything).not.toContain('Rosenauweg')
  })

  test('shows the account of the company to accountants, with the end of the IBAN alone', async () => {
    const { send, enter, decide } = await team({ ada: ['employee'], nora: ['accountant'], omar: ['accountant'] })
    const read = (who: 'ada' | 'nora' | 'omar') => send(who, 'GET', '/api/company-account')
    expect(await read('nora')).toEqual(NOTHING)
    const id = await enter('nora', THIRD, '/api/company-account')
    const account = { id, ibanEnd: THIRD.slice(-4) }
    expect(await read('omar')).toEqual([200, { ...NOTHING_YET, pending: expect.objectContaining(account) }])
    await decide('omar', id)
    expect(await read('nora')).toEqual([200, { ...NOTHING_YET, confirmed: expect.objectContaining(account) }])
    // The account of a person is another one.
    expect(await send('nora', 'GET', '/api/bank-account')).toEqual(NOTHING)
    expect(await read('ada')).toEqual(refused(403, 'FORBIDDEN'))
  })

  test('shows the person what they entered, with the end of the IBAN alone', async () => {
    const { send, enter, decide } = await team({ ada: ['employee'], nora: ['accountant'] })
    expect(await send('ada', 'GET', '/api/bank-account')).toEqual(NOTHING)
    // As it is printed.
    const typed = { ...entry('CH72 8000 5000 0888 7776 6'), name: '  Peter Haller ' }
    const [status, body] = await send('ada', 'PUT', '/api/bank-account', typed)
    const first = { id: expect.any(String), name: 'Peter Haller', ibanEnd: '7766', national: null, address }
    expect([status, body]).toEqual([200, { ...NOTHING_YET, pending: first }])
    await decide('nora', body.pending.id)
    await enter('ada', SECOND)
    expect(await send('ada', 'GET', '/api/bank-account')).toEqual([
      200,
      { ...NOTHING_YET, confirmed: { ...first, id: body.pending.id }, pending: { ...first, ibanEnd: '2957' } },
    ])
    expect(await send('nora', 'GET', '/api/bank-account')).toEqual(NOTHING)
  })

  test('shows the person an account that was refused, until they enter another one', async () => {
    const { send, enter, decide } = await team({ ada: ['employee'], nora: ['accountant'] })
    const own = async () => (await send('ada', 'GET', '/api/bank-account'))[1]
    const shown = (id: string, iban: string) => ({
      ...{ id, name: 'Peter Haller', ibanEnd: iban.slice(-4) },
      ...{ national: null, address },
    })
    const refusedAt = expect.stringMatching(/^\d{4}-\d\d-\d\dT.*Z$/)
    const first = await enter('ada', FIRST)
    await decide('nora', first, 'refuse')
    expect(await own()).toEqual({ ...NOTHING_YET, refused: { ...shown(first, FIRST), refusedAt } })

    // One that is replaced before anybody decides on it plays no part.
    await enter('ada', THIRD)
    const second = await enter('ada', SECOND)
    expect(await own()).toEqual({ ...NOTHING_YET, pending: shown(second, SECOND) })
    await decide('nora', second)
    expect(await own()).toEqual({ ...NOTHING_YET, confirmed: shown(second, SECOND) })

    // The one before is not paid any more, until someone says that it is right.
    const third = await enter('ada', THIRD)
    await decide('nora', third, 'refuse')
    const refusedOne = { ...shown(third, THIRD), refusedAt }
    expect(await own()).toEqual({ ...NOTHING_YET, held: shown(second, SECOND), refused: refusedOne })
  })

  test('without the password nothing changes', async () => {
    const { send, accounts, told, company, ids } = await team({ ada: ['employee'], nora: ['accountant'] })
    const put = (who: 'ada' | 'nora', path: Path, password: object, cookie?: string) =>
      send(who, 'PUT', path, { ...entry(FIRST), password: undefined, ...password }, cookie)
    for (const [who, path] of [
      ['ada', '/api/bank-account'],
      ['nora', '/api/company-account'],
    ] as const) {
      expect(await put(who, path, {})).toEqual(refused(403, 'PROOF_NEEDED'))
      expect(await put(who, path, { password: 'not the password' })).toEqual(refused(403, 'INVALID_CREDENTIALS'))
    }
    const provider = await seedProvider(superDb, company, { tested: true, verifiedDomain: `${company}.test` })
    const sso = { providerId: provider.id, companyId: company }
    const signedIn = async (createdMinutesAgo: number) =>
      (await seedSession(superDb, ids.ada, 'saml', { sso, createdMinutesAgo })).cookie
    expect(await put('ada', '/api/bank-account', {}, await signedIn(11))).toEqual(refused(403, 'PROOF_NEEDED'))
    expect([await accounts(), await told(), await actionsOf(superDb, company)]).toEqual([[], [], []])
    expect((await put('ada', '/api/bank-account', {}, await signedIn(9)))[0]).toBe(200)
  })

  test('refuses an IBAN that cannot be paid, before it asks for the password', async () => {
    const { send, accounts } = await team({ ada: ['employee'], nora: ['accountant'] })
    for (const [who, path] of [
      ['ada', '/api/bank-account'],
      ['nora', '/api/company-account'],
    ] as const) {
      const put = (iban: string) => send(who, 'PUT', path, { ...entry(iban), password: undefined })
      expect(await put('CH7280005000088877765')).toEqual(refused(422, 'IBAN_INVALID'))
      expect(await put('')).toEqual(refused(422, 'IBAN_INVALID'))
      expect(await put(QR)).toEqual(refused(422, 'QR_IBAN'))
    }
    expect(await accounts()).toEqual([])
  })

  test('needs an address that both payment standards take', async () => {
    const { send, enter } = await team({ ada: ['employee'] })
    const put = (changes: object, others: object = {}) =>
      send('ada', 'PUT', '/api/bank-account', { ...entry(FIRST), ...others, address: { ...address, ...changes } })
    for (const changes of [
      { town: undefined },
      { town: '  ' },
      { town: 'Zurich\nBern' },
      { country: 'XX' },
      { country: undefined },
      { postCode: undefined },
      { postCode: '12345678901234567' },
      { buildingNumber: '12345678901234567' },
      { street: '' },
      { line: 'Rosenauweg 4' },
    ]) {
      expect(await put(changes), JSON.stringify(changes)).toEqual(refused(400, 'INVALID_REQUEST'))
    }
    expect(await put({}, { name: 'Peter\u202eHaller' })).toEqual(refused(400, 'INVALID_REQUEST'))
    // The Bahamas have no post codes.
    const short = { street: undefined, buildingNumber: undefined, postCode: '', town: 'Nassau', country: 'BS' }
    const [status, body] = await put(short)
    expect([status, body.pending.address]).toEqual([200, { postCode: '', town: 'Nassau', country: 'BS' }])
    await enter('ada', SECOND)
  })

  test('a first and a changed IBAN are told to the person, even when the session is theirs', async () => {
    const { enter, decide, told, send } = await team({ ada: ['employee'], nora: ['accountant'], zoe: ['admin'] })
    const first = await enter('ada', FIRST)
    const entered = [
      ['ada', 'bank-account-entered', first],
      ['nora', 'bank-account-to-confirm', first],
    ]
    expect((await told()).sort()).toEqual(entered)
    await decide('nora', first)
    expect((await told()).at(-1)).toEqual(['ada', 'bank-account-changed', first])
    const second = await enter('ada', SECOND)
    const changed = [
      ['ada', 'bank-account-entered', second],
      ['nora', 'bank-account-to-confirm', second],
      // It would take the place of one that is paid.
      ['zoe', 'bank-account-entered', second],
    ]
    expect((await told()).filter(([, , id]) => id === second).sort()).toEqual(changed)
    const company = await enter('nora', THIRD, '/api/company-account')
    expect((await told()).filter(([, , id]) => id === company).sort()).toEqual([
      ['nora', 'bank-account-entered', company],
      // There is no other accountant.
      ['zoe', 'bank-account-to-confirm', company],
    ])
    expect((await send('ada', 'GET', '/api/bank-account'))[1].pending.id).toBe(second)
  })

  test('an account that replaces one that is paid is told to the other administrators, as that of someone else', async () => {
    const { enter, decide, company, ids } = await team({
      ada: ['employee'],
      nora: ['accountant'],
      omar: ['accountant'],
      zoe: ['admin'],
    })
    const dataFor = async (who: 'ada' | 'nora' | 'zoe', id: string) => {
      const rows = await superDb
        .select({ kind: notice.kind, data: notice.data })
        .from(notice)
        .where(and(eq(notice.companyId, company), eq(notice.userId, ids[who])))
      return rows.filter(({ data }) => (data as { accountId: string }).accountId === id)
    }
    // One that was refused was never paid.
    await decide('nora', await enter('ada', FIRST), 'refuse')
    const first = await enter('ada', SECOND)
    expect(await dataFor('zoe', first)).toEqual([])
    await decide('nora', first)
    const second = await enter('ada', THIRD)
    const kind = 'bank-account-entered'
    expect(await dataFor('ada', second)).toEqual([{ kind, data: { accountId: second } }])
    expect(await dataFor('zoe', second)).toEqual([{ kind, data: { accountId: second, replaces: 'true' } }])

    // An administrator knows of their own.
    await decide('nora', await enter('zoe', FIRST))
    const own = await enter('zoe', SECOND)
    expect(await dataFor('zoe', own)).toEqual([{ kind, data: { accountId: own } }])

    await decide('omar', await enter('nora', FIRST, '/api/company-account'))
    const companys = await enter('nora', SECOND, '/api/company-account')
    const about = { accountId: companys, company: 'true' }
    expect(await dataFor('nora', companys)).toEqual([{ kind, data: about }])
    expect(await dataFor('zoe', companys)).toEqual([{ kind, data: { ...about, replaces: 'true' } }])
  })

  test('an account that replaces one that was only refused is not told to the administrators', async () => {
    const { enter, decide, told } = await team({ ada: ['employee'], nora: ['accountant'], zoe: ['admin'] })
    await decide('nora', await enter('ada', FIRST), 'refuse')
    await enter('ada', SECOND)
    expect((await told()).filter(([name]) => name === 'zoe')).toEqual([])
  })

  test('two at once leave one that waits', async () => {
    const { send, accounts } = await team({ ada: ['employee'] })
    const answers = await Promise.all(
      [FIRST, SECOND, THIRD, FOURTH].map((iban) => send('ada', 'PUT', '/api/bank-account', entry(iban))),
    )
    expect(answers.map(([status]) => status)).toEqual([200, 200, 200, 200])
    expect((await accounts()).map(({ state }) => state).sort()).toEqual(['pending', 'replaced', 'replaced', 'replaced'])
  })

  test('is refused to an accountant who lost the role while the change waited', async () => {
    const { enter, send, stateOf, accounts, setRoles } = await team({ nora: ['accountant'] })
    const id = await enter('nora', FIRST, '/api/company-account')
    let answer: ReturnType<typeof send> | undefined
    await superDb.transaction(async (tx) => {
      await tx.select().from(bankAccount).where(eq(bankAccount.id, id)).for('update')
      answer = send('nora', 'PUT', '/api/company-account', entry(SECOND))
      await untilWaiting(superDb, 1)
      await setRoles('nora', { roles: ['employee'] }, tx)
    })
    expect(await answer).toEqual(refused(403, 'FORBIDDEN'))
    expect([await stateOf(id), (await accounts()).length]).toEqual(['pending', 1])
  })

  test('ends after ten attempts of one client in an hour', async () => {
    const { cookies, company } = await team({ ada: ['employee'] })
    const attempt = async () => {
      const options = { cookie: cookies.ada, company, body: entry(QR), ip: '192.0.2.7' }
      return (await server.call('PUT', '/api/bank-account', options)).statusCode
    }
    for (let count = 1; count <= 10; count++) expect(await attempt()).toBe(422)
    expect(await attempt()).toBe(429)
  })
})

describe('confirming an account', () => {
  test('nobody confirms their own, an administrator can when there is no other accountant, and only then', async () => {
    const { enter, decide, stateOf, setRoles } = await team({
      ada: ['employee'],
      nora: ['accountant'],
      omar: ['accountant'],
      zoe: ['admin'],
    })
    const own = refused(409, 'OWN_BANK_ACCOUNT')
    const forbidden = refused(403, 'FORBIDDEN')
    const id = await enter('nora', FIRST)
    for (const decision of ['confirm', 'refuse'] as const) {
      expect(await decide('nora', id, decision)).toEqual(own)
      expect(await decide('ada', id, decision)).toEqual(forbidden)
      expect(await decide('zoe', id, decision)).toEqual(forbidden)
    }
    await setRoles('omar', { roles: ['employee'] })
    expect(await decide('ada', id)).toEqual(forbidden)
    expect(await decide('zoe', id)).toEqual(DONE)
    expect(await stateOf(id)).toBe('confirmed')

    // Nora is the other accountant of everybody else.
    const second = await enter('ada', SECOND)
    expect(await decide('zoe', second)).toEqual(forbidden)
    expect(await decide('nora', second)).toEqual(DONE)
    // An administrator has an account too.
    const third = await enter('zoe', THIRD)
    await setRoles('nora', { removedAt: new Date() })
    expect(await decide('zoe', third)).toEqual(own)
    expect(await stateOf(third)).toBe('pending')
  })

  test('the account of the company is confirmed by someone else than whoever entered it', async () => {
    const { enter, decide, paidTo, setRoles } = await team({
      ada: ['employee'],
      nora: ['accountant'],
      omar: ['accountant'],
      zoe: ['admin'],
    })
    const path = '/api/company-account'
    const id = await enter('nora', FIRST, path)
    expect(await decide('nora', id)).toEqual(refused(409, 'OWN_BANK_ACCOUNT'))
    expect(await decide('zoe', id)).toEqual(refused(403, 'FORBIDDEN'))
    expect(await decide('omar', id)).toEqual(DONE)
    expect(await paidTo(null)).toEqual({ id: undefined, name: 'Peter Haller', iban: FIRST, address })
    expect(await paidTo('nora')).toBeNull()

    await setRoles('omar', { roles: ['employee'] })
    const second = await enter('nora', SECOND, path)
    expect(await decide('zoe', second)).toEqual(DONE)
    expect(await paidTo(null)).toMatchObject({ iban: SECOND })
  })

  test('a changed account is not paid until confirmed, and the older one is not used', async () => {
    const { enter, decide, paidTo, stateOf } = await team({ ada: ['employee'], nora: ['accountant'] })
    const first = await enter('ada', FIRST)
    expect(await paidTo('ada')).toBeNull()
    await decide('nora', first)
    expect(await paidTo('ada')).toMatchObject({ iban: FIRST })

    const second = await enter('ada', SECOND)
    expect(await paidTo('ada')).toBeNull()
    const third = await enter('ada', THIRD)
    expect(await stateOf(second)).toBe('replaced')
    expect(await decide('nora', second)).toEqual(refused(409, 'ALREADY_DECIDED'))
    expect(await decide('nora', third)).toEqual(DONE)
    expect(await paidTo('ada')).toMatchObject({ iban: THIRD })
    expect(await stateOf(first)).toBe('replaced')

    // Once a change is refused, she may have left the older one: somebody has to say that it is right.
    expect(await decide('nora', await enter('ada', FOURTH), 'refuse')).toEqual(DONE)
    expect(await paidTo('ada')).toBeNull()
  })

  test('two accountants who confirm and refuse at once: one wins', async () => {
    const { enter, decide, stateOf, company } = await team({
      ada: ['employee'],
      nora: ['accountant'],
      omar: ['accountant'],
    })
    const id = await enter('ada', FIRST)
    let answers: ReturnType<typeof decide>[] = []
    await superDb.transaction(async (tx) => {
      await tx.select().from(bankAccount).where(eq(bankAccount.id, id)).for('update')
      answers = [decide('nora', id, 'confirm'), decide('omar', id, 'refuse')]
      await untilWaiting(superDb, 2)
    })
    const [confirmed, declined] = await Promise.all(answers)
    const state = await stateOf(id)
    const lost = refused(409, 'ALREADY_DECIDED')
    expect([confirmed, declined]).toEqual(state === 'confirmed' ? [DONE, lost] : [lost, DONE])
    const event = state === 'confirmed' ? 'bank-account.confirmed' : 'bank-account.refused'
    expect(await actionsOf(superDb, company)).toEqual(['bank-account.entered', event])
  })

  test('needs the password to confirm, and not to refuse', async () => {
    const { enter, send, decide, stateOf, company, ids } = await team({ ada: ['employee'], nora: ['accountant'] })
    const id = await enter('ada', FIRST)
    const confirm = (body: object, cookie?: string) =>
      send('nora', 'POST', `/api/bank-accounts/${id}/confirm`, body, cookie)
    expect(await confirm({})).toEqual(refused(403, 'PROOF_NEEDED'))
    expect(await confirm({ password: 'not the password' })).toEqual(refused(403, 'INVALID_CREDENTIALS'))
    const provider = await seedProvider(superDb, company, { tested: true, verifiedDomain: `${company}.test` })
    const sso = { providerId: provider.id, companyId: company }
    const signedIn = async (createdMinutesAgo: number) =>
      (await seedSession(superDb, ids.nora, 'saml', { sso, createdMinutesAgo })).cookie
    expect(await confirm({}, await signedIn(11))).toEqual(refused(403, 'PROOF_NEEDED'))
    expect([await stateOf(id), await actionsOf(superDb, company)]).toEqual(['pending', ['bank-account.entered']])
    expect(await confirm({}, await signedIn(9))).toEqual(DONE)
    expect(await decide('nora', await enter('ada', SECOND), 'refuse')).toEqual(DONE)
  })

  test('is told to the person, whatever was decided, with an email that nobody can switch off', async () => {
    const { enter, decide, told, company, ids } = await team({ ada: ['employee'], nora: ['accountant'] })
    const kinds = ['bank-account-changed', 'bank-account-refused'] as const
    await superDb
      .insert(noticePreference)
      .values(kinds.map((kind) => ({ companyId: company, userId: ids.ada, kind, email: false })))
    const decided = async () => (await told()).filter(([, kind]) => kinds.some((each) => each === kind))
    const first = await enter('ada', FIRST)
    await decide('nora', first, 'refuse')
    expect(await decided()).toEqual([['ada', 'bank-account-refused', first]])
    // A second answer to the same question tells nobody.
    expect(await decide('nora', first, 'refuse')).toEqual(refused(409, 'ALREADY_DECIDED'))
    const second = await enter('ada', SECOND)
    await decide('nora', second)
    expect(await decided()).toEqual([
      ['ada', 'bank-account-refused', first],
      ['ada', 'bank-account-changed', second],
    ])
    const mails = [...(await queuedEmails(superDb, kinds[0])), ...(await queuedEmails(superDb, kinds[1]))]
    expect(mails.filter((mail) => mail.companyId === company).map(({ to, template }) => [to, template])).toEqual([
      [`ada@${company}.test`, 'bank-account-changed'],
      [`ada@${company}.test`, 'bank-account-refused'],
    ])
  })

  test('of the account of the company is told to whoever entered it, when it is refused', async () => {
    const { enter, decide, told, company } = await team({ nora: ['accountant'], omar: ['accountant'] })
    const id = await enter('nora', FIRST, '/api/company-account')
    await decide('omar', id, 'refuse')
    expect((await told()).at(-1)).toEqual(['nora', 'bank-account-refused', id])
    const mails = await queuedEmails(superDb, 'company-account-refused')
    const mail = mails.find((each) => each.companyId === company)
    if (!mail) throw new Error('No email was queued')
    expect(mail.to).toBe(`nora@${company}.test`)
    const { text } = renderEmail(mail)
    expect(text).toContain('omar refused the new bank account of your company')
    expect(text).toContain(`https://reimbear.example/payments?company=${company}`)
    await decide('omar', await enter('nora', SECOND, '/api/company-account'))
    // It is nobody's own.
    expect((await told()).filter(([, kind]) => kind === 'bank-account-changed')).toEqual([])
  })

  test('ends for an accountant who lost the role while the decision waited', async () => {
    const { enter, decide, stateOf, setRoles } = await team({ ada: ['employee'], nora: ['accountant'] })
    const id = await enter('ada', FIRST)
    let answer: ReturnType<typeof decide> | undefined
    await superDb.transaction(async (tx) => {
      await tx.select().from(bankAccount).where(eq(bankAccount.id, id)).for('update')
      answer = decide('nora', id)
      await untilWaiting(superDb, 1)
      await setRoles('nora', { roles: ['employee'] }, tx)
    })
    expect(await answer).toEqual(refused(403, 'FORBIDDEN'))
    expect(await stateOf(id)).toBe('pending')
  })

  test('an account of another company does not exist', async () => {
    const acme = await team({ ada: ['employee'], nora: ['accountant'] })
    const bravo = await team({ ben: ['accountant'] })
    const id = await acme.enter('ada', FIRST)
    expect(await bravo.decide('ben', id)).toEqual(refused(404, 'NOT_FOUND'))
    expect(await bravo.send('ben', 'GET', '/api/bank-accounts/pending')).toEqual([200, { accounts: [], held: [] }])
    expect(await acme.stateOf(id)).toBe('pending')
  })

  test('the events name the account and nothing else', async () => {
    const { enter, decide, company, ids } = await team({ ada: ['employee'], nora: ['accountant'] })
    const first = await enter('ada', FIRST)
    await decide('nora', first)
    const second = await enter('ada', SECOND)
    await decide('nora', second, 'refuse')
    const events = await superDb
      .select({
        action: auditEvent.action,
        target: auditEvent.targetId,
        actor: auditEvent.actorId,
        data: auditEvent.data,
      })
      .from(auditEvent)
      .where(eq(auditEvent.companyId, company))
      .orderBy(auditEvent.seq)
    const event = (action: string, target: string, actor: string) => ({ action, target, actor, data: {} })
    expect(events).toEqual([
      event('bank-account.entered', first, ids.ada),
      event('bank-account.confirmed', first, ids.nora),
      event('bank-account.entered', second, ids.ada),
      event('bank-account.refused', second, ids.nora),
    ])
  })
})

describe('the older account, once a new one was refused', () => {
  /** Ada's first account was confirmed, and her second one refused. */
  async function heldTeam<N extends string = never>(others: Record<N, Role[]> = {} as Record<N, Role[]>) {
    const people = { ada: ['employee'], nora: ['accountant'], ...others } as Record<N | 'ada' | 'nora', Role[]>
    const acme = await team(people)
    const id = await acme.enter('ada', FIRST)
    expect(await acme.decide('nora', id)).toEqual(DONE)
    expect(await acme.decide('nora', await acme.enter('ada', SECOND), 'refuse')).toEqual(DONE)
    return { ...acme, id }
  }

  test('is held: it is paid once somebody says that it is right, who gives a fresh proof', async () => {
    const { id, send, decide, enter, paidTo, ids } = await heldTeam()
    const own = async () => (await send('ada', 'GET', '/api/bank-account'))[1]
    const list = async () => (await send('nora', 'GET', '/api/bank-accounts/pending'))[1]
    const shown = { id, name: 'Peter Haller', ibanEnd: '7766', national: null, address }
    const newer = expect.objectContaining({ ibanEnd: '2957', refusedAt: expect.any(String) })
    expect(await paidTo('ada')).toBeNull()
    expect(await own()).toEqual({ ...NOTHING_YET, held: shown, refused: newer })
    // Two people can have one name, and anyone changes theirs: the address says whose account it is.
    const person = { userId: ids.ada, name: 'ada', email: expect.stringMatching(/^ada@/) }
    const held = { id, person, name: 'Peter Haller', ibanEnd: '7766', heldAt: expect.stringMatching(/Z$/) }
    expect(await list()).toEqual({ accounts: [], held: [held] })

    const useAgain = (body: object) => send('nora', 'POST', `/api/bank-accounts/${id}/use-again`, body)
    expect(await useAgain({})).toEqual(refused(403, 'PROOF_NEEDED'))
    expect(await useAgain({ password: 'not the password' })).toEqual(refused(403, 'INVALID_CREDENTIALS'))
    expect(await paidTo('ada')).toBeNull()
    expect(await decide('nora', id, 'use-again')).toEqual(DONE)
    expect(await paidTo('ada')).toMatchObject({ iban: FIRST })
    expect(await own()).toEqual({ ...NOTHING_YET, confirmed: shown, refused: newer })
    expect(await list()).toEqual({ accounts: [], held: [] })
    // Once is enough.
    expect(await decide('nora', id, 'use-again')).toEqual(refused(409, 'ALREADY_DECIDED'))

    // The next refusal holds it again.
    await decide('nora', await enter('ada', THIRD), 'refuse')
    expect(await paidTo('ada')).toBeNull()
  })

  test('is told to the person when it is used again, and kept in the history and in the log', async () => {
    const { id, decide, told, company, ids } = await heldTeam()
    await decide('nora', id, 'use-again')
    expect((await told()).at(-1)).toEqual(['ada', 'bank-account-changed', id])
    const emails = await queuedEmails(superDb, 'bank-account-used-again')
    expect(emails.filter(({ companyId }) => companyId === company).map(({ to }) => to)).toEqual([`ada@${company}.test`])
    const changes = await superDb.select().from(settingChange).where(eq(settingChange.companyId, company))
    expect(changes).toMatchObject([
      { area: 'bank-account', targetId: id, actorId: ids.nora, before: { held: true }, after: { held: false } },
    ])
    expect((await actionsOf(superDb, company)).slice(-2)).toEqual(['bank-account.used-again', 'settings.changed'])
  })

  test('is replaced by a new one that is confirmed, and by nothing less', async () => {
    const { id, enter, decide, paidTo, stateOf, send } = await heldTeam()
    const third = await enter('ada', THIRD)
    expect((await send('ada', 'GET', '/api/bank-account'))[1]).toMatchObject({
      confirmed: null,
      pending: { id: third },
      held: { id },
    })
    // The new one is decided on first.
    const [, { accounts, held }] = await send('nora', 'GET', '/api/bank-accounts/pending')
    expect([accounts, held]).toMatchObject([[{ id: third, paidEnd: '7766' }], []])
    expect(await paidTo('ada')).toBeNull()
    expect(await decide('nora', third)).toEqual(DONE)
    expect(await paidTo('ada')).toMatchObject({ iban: THIRD })
    expect(await stateOf(id)).toBe('replaced')
    expect(await decide('nora', id, 'use-again')).toEqual(refused(409, 'ALREADY_DECIDED'))
  })

  test('is not used again while a newer one waits, and nobody is told that it is', async () => {
    const { id, enter, decide, paidTo, told, accounts, company } = await heldTeam({ omar: ['accountant'] })
    const third = await enter('ada', THIRD)
    const before = [await told(), await actionsOf(superDb, company)]
    // His page can still show the one that is held.
    expect(await decide('omar', id, 'use-again')).toEqual(refused(409, 'NEWER_ACCOUNT_WAITS'))
    expect((await accounts()).find((account) => account.id === id)?.heldAt).not.toBeNull()
    expect([await told(), await actionsOf(superDb, company)]).toEqual(before)
    const emails = await queuedEmails(superDb, 'bank-account-used-again')
    expect(emails.filter(({ companyId }) => companyId === company)).toEqual([])
    expect(await decide('nora', third, 'refuse')).toEqual(DONE)
    expect(await decide('omar', id, 'use-again')).toEqual(DONE)
    expect(await paidTo('ada')).toMatchObject({ iban: FIRST })
  })

  test('is not used again when a newer one is entered at the same moment', async () => {
    const { id, send, decide, told, company } = await heldTeam()
    let answers: ReturnType<typeof send>[] = []
    await superDb.transaction(async (tx) => {
      // She waits for the log, with an entry that nobody else sees yet.
      await lockLog(tx, company)
      const entered = send('ada', 'PUT', '/api/bank-account', entry(THIRD))
      await untilWaiting(superDb, 1)
      answers = [entered, decide('nora', id, 'use-again')]
      await untilWaiting(superDb, 2)
    })
    const [entered, usedAgain] = await Promise.all(answers)
    expect(entered?.[0]).toBe(200)
    expect(usedAgain).toEqual(refused(409, 'NEWER_ACCOUNT_WAITS'))
    // When it was confirmed first, and never since.
    expect((await told()).filter(([who, , about]) => who === 'ada' && about === id)).toEqual([
      ['ada', 'bank-account-entered', id],
      ['ada', 'bank-account-changed', id],
    ])
  })

  test('is used again by whoever may confirm it, and by no one else', async () => {
    const { id, decide, paidTo, setRoles } = await heldTeam({ omar: ['accountant'], zoe: ['admin'] })
    // Even once she is an accountant.
    await setRoles('ada', { roles: ['accountant'] })
    expect(await decide('ada', id, 'use-again')).toEqual(refused(409, 'OWN_BANK_ACCOUNT'))
    expect(await decide('zoe', id, 'use-again')).toEqual(refused(403, 'FORBIDDEN'))
    const bravo = await team({ ben: ['accountant'] })
    expect(await bravo.decide('ben', id, 'use-again')).toEqual(refused(404, 'NOT_FOUND'))
    expect(await paidTo('ada')).toBeNull()
    await setRoles('ada', { roles: ['employee'] })
    expect(await decide('omar', id, 'use-again')).toEqual(DONE)
    expect(await paidTo('ada')).toMatchObject({ iban: FIRST })
  })

  test('is the same for the account of the company', async () => {
    const { enter, decide, paidTo, send, told } = await team({ nora: ['accountant'], omar: ['accountant'] })
    const path = '/api/company-account'
    const id = await enter('nora', FIRST, path)
    await decide('omar', id)
    await decide('omar', await enter('nora', SECOND, path), 'refuse')
    expect(await paidTo(null)).toBeNull()
    expect((await send('omar', 'GET', path))[1]).toMatchObject({ confirmed: null, held: { id } })
    const list = async (who: 'nora' | 'omar') => (await send(who, 'GET', '/api/bank-accounts/pending'))[1].held
    expect(await list('omar')).toMatchObject([{ id, person: null, name: 'Peter Haller' }])
    // She entered it.
    expect(await list('nora')).toEqual([])
    expect(await decide('nora', id, 'use-again')).toEqual(refused(409, 'OWN_BANK_ACCOUNT'))
    const before = await told()
    expect(await decide('omar', id, 'use-again')).toEqual(DONE)
    expect(await paidTo(null)).toMatchObject({ iban: FIRST })
    expect(await told()).toEqual(before)
  })

  test('stays held when the accountant lost the role while the answer waited for the log', async () => {
    const { id, decide, paidTo, setRoles, company } = await heldTeam()
    let answer: ReturnType<typeof decide> | undefined
    await superDb.transaction(async (tx) => {
      await lockLog(tx, company)
      answer = decide('nora', id, 'use-again')
      await untilWaiting(superDb, 1)
      await setRoles('nora', { roles: ['employee'] }, tx)
    })
    expect(await answer).toEqual(refused(403, 'FORBIDDEN'))
    expect(await paidTo('ada')).toBeNull()
  })
})

describe('an account without an IBAN', () => {
  const AMERICAN = { country: 'US', bankCode: '021000021', accountNumber: '00123456789', bankName: 'First Bank' }
  const READ = { ...AMERICAN, branchCode: '' }
  const nationalEntry = (changes: object = {}) => ({
    ...{ name: 'Peter Haller', address, password: PASSWORD },
    national: { ...AMERICAN, ...changes },
  })

  test('is shown whole to its owner and to whoever confirms it, and by its end to everybody else', async () => {
    const { send, decide, paidTo, told, ids } = await team({ ada: ['employee'], nora: ['accountant'] })
    const typed = nationalEntry({ bankCode: '0210 0002 1', accountNumber: '00123-456-789' })
    const [status, body] = await send('ada', 'PUT', '/api/bank-account', typed)
    const shown = { id: expect.any(String), name: 'Peter Haller', ibanEnd: '6789', national: READ, address }
    expect([status, body]).toEqual([200, { ...NOTHING_YET, pending: shown }])
    const { id } = body.pending

    const [, { accounts }] = await send('nora', 'GET', '/api/bank-accounts/pending')
    expect(accounts).toMatchObject([
      // A client that does not know these accounts still has every number to compare.
      { id, person: { userId: ids.ada }, national: READ, iban: '021000021 / 00123456789', changed: false },
    ])
    await decide('nora', id)
    expect(await send('ada', 'GET', '/api/bank-account')).toEqual([200, { ...NOTHING_YET, confirmed: shown }])
    expect(await paidTo('ada')).toEqual({ name: 'Peter Haller', national: READ, address })
    expect((await told()).map(([name, kind]) => [name, kind])).toEqual([
      ['ada', 'bank-account-entered'],
      ['nora', 'bank-account-to-confirm'],
      ['ada', 'bank-account-changed'],
    ])
  })

  test('replaces an IBAN and is replaced by one, and nothing is paid while it waits or is held', async () => {
    const { send, enter, decide, paidTo } = await team({ ada: ['employee'], nora: ['accountant'] })
    await decide('nora', await enter('ada', FIRST))
    const [, { pending }] = await send('ada', 'PUT', '/api/bank-account', nationalEntry())
    expect(await paidTo('ada')).toBeNull()
    await decide('nora', pending.id)
    await decide('nora', await enter('ada', SECOND), 'refuse')
    expect(await paidTo('ada')).toBeNull()
    expect((await send('nora', 'GET', '/api/bank-accounts/pending'))[1].held).toMatchObject([{ ibanEnd: '6789' }])
    await decide('nora', pending.id, 'use-again')
    expect(await paidTo('ada')).toMatchObject({ national: READ })
  })

  test('cannot be read in the database, the outbox or the log', async () => {
    const { send, decide } = await team({ ada: ['employee'], nora: ['accountant'] })
    const secret = nationalEntry({ accountNumber: '9917755331188664' })
    const [, { pending }] = await send('ada', 'PUT', '/api/bank-account', secret)
    await send('nora', 'GET', '/api/bank-accounts/pending')
    await decide('nora', pending.id)
    const tables = ['app.bank_account', 'app.notice', 'app.audit_event', 'app.setting_change', 'auth.outbox']
    const stored = await Promise.all(tables.map((name) => rawRows(superDb, name)))
    const outboxKey = deriveKey(masterKey, 'outbox')
    const queued = (await superDb.select().from(outboxRow)).map(({ id, payloadEncrypted }) =>
      decryptSecret(outboxKey, payloadEncrypted, `outbox:${id}`),
    )
    expect(JSON.stringify([stored, queued, log])).not.toContain('991775533118')
  })

  test('is refused with the part that is not right, before the password is asked for', async () => {
    const { send, accounts } = await team({ ada: ['employee'], nora: ['accountant'] })
    const put = (changes: object, others: object = {}) =>
      send('ada', 'PUT', '/api/bank-account', { ...nationalEntry(changes), password: undefined, ...others })
    for (const [changes, code] of [
      [{ bankCode: '021000022' }, 'BANK_CODE_INVALID'],
      [{ bankCode: undefined }, 'BANK_CODE_INVALID'],
      [{ country: 'CA', bankCode: '003' }, 'BRANCH_CODE_INVALID'],
      [{ accountNumber: '1'.repeat(18) }, 'ACCOUNT_NUMBER_INVALID'],
      [{ bankName: ' ' }, 'BANK_NAME_INVALID'],
      [{ accountNumber: 'ß123' }, 'ACCOUNT_NUMBER_INVALID'],
      [{ accountType: 'ordinary' }, 'ACCOUNT_TYPE_INVALID'],
      // Everybody has an IBAN there.
      [{ country: 'CH' }, 'IBAN_NEEDED'],
    ] as const) {
      expect(await put(changes), code).toEqual(refused(422, code))
    }
    const invalid = refused(400, 'INVALID_REQUEST')
    expect(await put({ country: 'ZZ' })).toEqual(invalid)
    expect(await put({ accountType: 'gold' })).toEqual(invalid)
    expect(await put({ bankName: 'First\nBank' })).toEqual(invalid)
    // Both, or neither: nobody could say which one is paid.
    expect(await put({}, { iban: FIRST })).toEqual(invalid)
    expect(await put({}, { national: undefined })).toEqual(invalid)
    expect(await put({})).toEqual(refused(403, 'PROOF_NEEDED'))
    expect(await accounts()).toEqual([])
  })

  test('can be that of the company, and its holder can live in Kosovo', async () => {
    const { send, decide } = await team({ nora: ['accountant'], omar: ['accountant'] })
    const inKosovo = { postCode: '', town: 'Pristina', country: 'XK' }
    const entered = { ...nationalEntry({ country: 'XK', bankCode: '' }), address: inKosovo }
    const [status, { pending }] = await send('nora', 'PUT', '/api/company-account', entered)
    expect([status, pending.address, pending.national.country]).toEqual([200, inKosovo, 'XK'])
    expect(await decide('omar', pending.id)).toEqual(DONE)
  })

  test('of the company is whole for the accountant who entered it, and its end for the others', async () => {
    const { send, enter, decide } = await team({ nora: ['accountant'], omar: ['accountant'], tess: ['accountant'] })
    const read = async (who: 'nora' | 'omar' | 'tess') => (await send(who, 'GET', '/api/company-account'))[1]
    const typed = nationalEntry({ accountType: 'checking' })
    const [, { pending }] = await send('nora', 'PUT', '/api/company-account', typed)
    const whole = { ...READ, accountType: 'checking' }
    const shown = { id: pending.id, name: 'Peter Haller', ibanEnd: '6789', address }
    expect(pending).toEqual({ ...shown, national: whole })
    expect(await read('tess')).toEqual({ ...NOTHING_YET, pending: { ...shown, national: null } })
    // Where they confirm it they see all of it, and that is an event.
    expect((await send('omar', 'GET', '/api/bank-accounts/pending'))[1].accounts).toMatchObject([{ national: whole }])
    await decide('omar', pending.id)
    expect(await read('nora')).toEqual({ ...NOTHING_YET, confirmed: { ...shown, national: whole } })
    for (const other of ['omar', 'tess'] as const)
      expect(await read(other)).toEqual({ ...NOTHING_YET, confirmed: { ...shown, national: null } })
    // Nor does whoever replaces it learn the one before.
    await enter('tess', FIRST, '/api/company-account')
    expect(await read('tess')).toMatchObject({ confirmed: { national: null }, pending: { ibanEnd: '7766' } })
  })
})

test('whoever confirms sees the whole IBAN, whether it changed and the end of the one before', async () => {
  const { enter, decide, send, company, ids } = await team({
    ada: ['employee'],
    ben: ['employee'],
    nora: ['accountant'],
    omar: ['accountant'],
  })
  await superDb.update(authUser).set({ name: 'Ada L.' }).where(eq(authUser.id, ids.ada))
  const list = async () => (await send('omar', 'GET', '/api/bank-accounts/pending'))[1].accounts
  const first = await enter('ada', FIRST)
  const entered = {
    name: 'Peter Haller',
    national: null,
    address,
    enteredAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT.*Z$/),
  }
  const ada = { person: { userId: ids.ada, name: 'Ada L.', email: expect.stringMatching(/^ada@/) }, ...entered }
  expect(await list()).toEqual([{ id: first, iban: FIRST, changed: false, previousEnd: null, paidEnd: null, ...ada }])
  await decide('nora', first)
  // One that nobody confirmed is not the one before: the money still goes to the first.
  await enter('ada', SECOND)
  const third = await enter('ada', THIRD)
  const ben = await enter('ben', SECOND)
  await decide('nora', ben, 'refuse')
  const bens = await enter('ben', FOURTH)
  const own = await enter('nora', SECOND, '/api/company-account')
  const person = { userId: ids.ben, name: 'ben', email: expect.stringMatching(/^ben@/) }
  expect(await list()).toEqual([
    { id: third, iban: THIRD, changed: true, previousEnd: '7766', paidEnd: '7766', ...ada },
    // Ben's first account was refused: none is used again if this one is refused too.
    { id: bens, iban: FOURTH, changed: true, previousEnd: '2957', paidEnd: null, person, ...entered },
    { id: own, iban: SECOND, changed: false, previousEnd: null, paidEnd: null, person: null, ...entered },
  ])
  const events = await superDb
    .select({ data: auditEvent.data, actorId: auditEvent.actorId })
    .from(auditEvent)
    .where(and(eq(auditEvent.companyId, company), eq(auditEvent.action, 'bank-accounts.read')))
    .orderBy(auditEvent.seq)
  expect(events).toEqual([
    { data: { accountIds: [first] }, actorId: ids.omar },
    { data: { accountIds: [third, bens, own] }, actorId: ids.omar },
  ])
  expect(await send('ada', 'GET', '/api/bank-accounts/pending')).toEqual(refused(403, 'FORBIDDEN'))
  expect(await send('ada', 'GET', '/api/company-account')).toEqual(refused(403, 'FORBIDDEN'))
})

describe('an account that waits when nobody who was told can confirm it any more', () => {
  const toConfirm = async (told: () => Promise<(string | undefined)[][]>) =>
    (await told()).filter(([, kind]) => kind === 'bank-account-to-confirm').map(([name, , id]) => [name, id])
  const memberOf = async (company: string, userId: string) => {
    const [found] = await superDb
      .select({ id: membership.id })
      .from(membership)
      .where(and(eq(membership.companyId, company), eq(membership.userId, userId)))
    return found?.id ?? ''
  }

  test('is told at once to whoever can, when the others are removed or lose the role', async () => {
    const people = await team({
      ada: ['employee'],
      nora: ['accountant'],
      omar: ['accountant'],
      yves: ['admin'],
      zoe: ['admin'],
    })
    const { enter, told, send, company, ids } = people
    const first = await enter('ada', FIRST)
    const both = [
      ['nora', first],
      ['omar', first],
    ]
    expect((await toConfirm(told)).sort()).toEqual(both)
    // One who was told can still confirm it.
    const [status] = await send('zoe', 'DELETE', `/api/members/${await memberOf(company, ids.omar)}`)
    expect(status).toBeLessThan(300)
    expect((await toConfirm(told)).sort()).toEqual(both)
    expect(
      await send('zoe', 'PATCH', `/api/members/${await memberOf(company, ids.nora)}`, { roles: ['manager'] }),
    ).toEqual([200, {}])
    expect((await toConfirm(told)).sort()).toEqual([...both, ['yves', first], ['zoe', first]])
    // Each is told once, also by the periodic pass.
    await remind(server.deps)
    expect(await toConfirm(told)).toHaveLength(4)
  })

  test('is told to the accountant who joined after it was entered, once alone', async () => {
    const { enter, told, setRoles } = await team({
      ada: ['employee'],
      nora: ['accountant'],
      omar: ['employee'],
    })
    const waiting = await enter('ada', FIRST)
    const decided = await enter('omar', SECOND)
    await superDb.update(bankAccount).set({ state: 'replaced' }).where(eq(bankAccount.id, decided))
    await setRoles('omar', { roles: ['accountant'] })
    await remind(server.deps)
    expect((await toConfirm(told)).filter(([name]) => name === 'omar')).toEqual([])
    await setRoles('nora', { removedAt: new Date() })
    await remind(server.deps)
    expect((await toConfirm(told)).filter(([name]) => name === 'omar')).toEqual([['omar', waiting]])
  })

  test('waits in silence when there is nobody', async () => {
    const { enter, told, setRoles } = await team({ nora: ['accountant'] })
    await enter('nora', FIRST)
    await remind(server.deps)
    expect(await toConfirm(told)).toEqual([])
    await setRoles('nora', { roles: ['admin', 'accountant'] })
    await remind(server.deps)
    expect(await toConfirm(told)).toEqual([])
  })
})

test('an administrator sees the accounts that they can confirm, and no other', async () => {
  const { enter, decide, send, setRoles, company, ids } = await team({
    ada: ['employee'],
    nora: ['accountant'],
    omar: ['accountant'],
    zoe: ['admin'],
  })
  const list = async (who: 'nora' | 'omar' | 'zoe') => {
    const [status, body] = await send(who, 'GET', '/api/bank-accounts/pending')
    expect(status).toBe(200)
    return body.accounts
  }
  const idsOf = (accounts: { id: string }[]) => accounts.map(({ id }) => id)
  const first = await enter('nora', FIRST)
  await decide('omar', first)
  const changed = await enter('nora', SECOND)
  const adas = await enter('ada', THIRD)
  const zoes = await enter('zoe', FOURTH)
  const companys = await enter('nora', THIRD, '/api/company-account')
  expect(await list('zoe')).toEqual([])
  expect(idsOf(await list('omar'))).toEqual([changed, adas, zoes, companys])
  // Neither their own nor the one that they entered.
  expect(idsOf(await list('nora'))).toEqual([adas, zoes])

  // The other accountant leaves once everything is entered.
  await setRoles('omar', { removedAt: new Date() })
  const seen = await list('zoe')
  expect(seen).toMatchObject([
    { id: changed, iban: SECOND, changed: true, previousEnd: '7766', paidEnd: '7766', person: { userId: ids.nora } },
    { id: companys, iban: THIRD, changed: false, previousEnd: null, paidEnd: null, person: null },
  ])
  expect(seen).toHaveLength(2)
  expect(await decide('zoe', adas)).toEqual(refused(403, 'FORBIDDEN'))
  for (const id of idsOf(seen)) expect(await decide('zoe', id)).toEqual(DONE)
  expect(await list('zoe')).toEqual([])

  const events = await superDb
    .select({ data: auditEvent.data })
    .from(auditEvent)
    .where(
      and(
        eq(auditEvent.companyId, company),
        eq(auditEvent.actorId, ids.zoe),
        eq(auditEvent.action, 'bank-accounts.read'),
      ),
    )
    .orderBy(auditEvent.seq)
  expect(events.map(({ data }) => data)).toEqual([
    { accountIds: [] },
    { accountIds: [changed, companys] },
    { accountIds: [] },
  ])
})
