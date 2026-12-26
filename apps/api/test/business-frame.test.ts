import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Writable } from 'node:stream'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, onTestFinished, test } from 'vitest'
import { declaredRoutes } from '../src/auth/access.ts'
import { cursorTime, decodeCursor, encodeCursor } from '../src/business/cursor.ts'
import { type Created, createOnce, memberOf, notFound, versionGuard } from '../src/business/ids.ts'
import { requireFreshProof } from '../src/business/proof.ts'
import { loadConfig } from '../src/config.ts'
import { createDb, type Db, type Tx } from '../src/db/client.ts'
import { nextNumber } from '../src/db/counters.ts'
import { accountingSettings, expense, expenseRule, receipt, report } from '../src/db/expense-schema.ts'
import { withCompany } from '../src/db/with-company.ts'
import { ApiError } from '../src/errors.ts'
import { notify } from '../src/notices/notify.ts'
import { buildServer } from '../src/server.ts'
import { accountingOf, companyRules } from '../src/settings/service.ts'
import { seedCategory, seedReport } from './support/expenses.ts'
import { seedCompany, seedMember, seedPerson, seedProvider, seedSession } from './support/identity.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { rawRows } from './support/rows.ts'
import { committedRoutes, snapshotLine, startTestServer } from './support/server.ts'
import { quiet } from './valid-env.ts'

const PASSWORD = 'a long enough password'

let database: TestDatabase
let superDb: Db
let server: Awaited<ReturnType<typeof startTestServer>>
let acme: string
let bravo: string
let ada: Awaited<ReturnType<typeof seedPerson>>
let ben: Awaited<ReturnType<typeof seedPerson>>

beforeAll(async () => {
  database = await createTestDatabase()
  superDb = createDb(database.superuserUrl)
  acme = (await seedCompany(superDb, { name: 'Acme', locale: 'fr' })).id
  bravo = (await seedCompany(superDb, { name: 'Bravo' })).id
  ada = await seedPerson(superDb, { email: 'ada@acme.test', password: PASSWORD, secondFactor: true })
  ben = await seedPerson(superDb, { email: 'ben@acme.test' })
  for (const company of [acme, bravo]) await seedMember(superDb, company, ada.id, ['employee'])
  await seedMember(superDb, acme, ben.id, ['employee'])
  server = await startTestServer(database, {
    beforeReady: (app) => {
      app.put(
        '/probe/proof',
        {
          config: { access: 'member', rateLimit: { max: 1_000, windowSeconds: 60, counts: 'all' } },
          schema: {
            body: { type: 'object', additionalProperties: false, properties: { password: { type: 'string' } } },
          },
        },
        async (request) => {
          await requireFreshProof(app.deps, request, (request.body as { password?: string }).password)
          return { userId: memberOf(request).userId }
        },
      )
    },
  })
})

afterAll(async () => {
  await server?.stop()
  await superDb?.$client.end()
  await database?.drop()
})

const inAcme = <T>(fn: (tx: Tx) => Promise<T>) => withCompany(server.deps.db, acme, fn)

/** What a refusal is, without its stack. */
const refused = (statusCode: number, code: string) => expect.objectContaining({ statusCode, code })

test('the frame adds no route by itself', async () => {
  const { app, stop } = await startTestServer(database)
  onTestFinished(stop)
  expect(declaredRoutes(app).map(snapshotLine).sort()).toEqual(committedRoutes('closed'))
})

describe('the folder of the files', () => {
  const parent = mkdtempSync(join(tmpdir(), 'reimbear-frame-'))
  afterAll(() => rmSync(parent, { recursive: true }))
  const start = async (FILES_DIR: string) => (await buildServer(loadConfig({ ...quiet, FILES_DIR }))).close()

  test('is made at the first start, for the server alone, and kept at the next', async () => {
    const folder = join(parent, 'files')
    await start(folder)
    expect(statSync(folder).mode & 0o777).toBe(0o700)
    writeFileSync(join(folder, 'kept'), '')
    await start(folder)
    expect(existsSync(join(folder, 'kept'))).toBe(true)
  })

  test('is made with the folder above it when nobody chose one, wherever the server starts', async () => {
    const empty = join(parent, 'empty')
    mkdirSync(empty)
    const before = process.cwd()
    onTestFinished(() => process.chdir(before))
    process.chdir(empty)
    const { FILES_DIR: _, ...unset } = quiet
    for (const _start of ['first', 'second']) {
      await (await buildServer(loadConfig(unset))).close()
      expect(statSync(join(empty, 'data', 'files')).mode & 0o777).toBe(0o700)
    }
  })

  test('stops the start, with its path, when it cannot be made', async () => {
    const lost = join(parent, 'not-mounted', 'files')
    await expect(start(lost)).rejects.toThrow(`FILES_DIR cannot be used: ${lost} (ENOENT)`)
    expect(existsSync(join(parent, 'not-mounted'))).toBe(false)
    const file = join(parent, 'a-file')
    writeFileSync(file, '')
    await expect(start(file)).rejects.toThrow(`FILES_DIR cannot be used: ${file} (EEXIST)`)
  })
})

test.each([
  ['', 1],
  ['/run/preview/preview.sock', 0],
])('with PREVIEW_SOCKET "%s", a server from source says %i times that it opens files itself', async (socket, times) => {
  const lines: string[] = []
  const logStream = new Writable({
    write(chunk, _encoding, done) {
      lines.push(String(chunk))
      done()
    },
  })
  const app = await buildServer(loadConfig({ ...quiet, LOG_LEVEL: 'info', PREVIEW_SOCKET: socket }), { logStream })
  await app.close()
  const said = lines.filter((line) => line.includes('for development only'))
  expect(said).toHaveLength(times)
})

test('memberOf gives the member that the guard found, and nothing less', () => {
  expect(() => memberOf({} as Parameters<typeof memberOf>[0])).toThrow('The route has no member')
})

test('the refusals that every area shares', () => {
  expect(notFound()).toEqual(refused(404, 'NOT_FOUND'))
  expect(() => versionGuard(2, 3)).toThrow(refused(409, 'CHANGED_MEANWHILE'))
  expect(() => versionGuard(3, 3)).not.toThrow()
})

describe('a cursor', () => {
  const position = { at: '2026-12-26T14:03:02.123456Z', id: '0193b3a0-7c1e-7000-8000-00000000000a' }

  test('comes back as it was', () => {
    const cursor = encodeCursor(position)
    expect(cursor).toMatch(/^[\w-]+$/)
    expect(decodeCursor(cursor)).toEqual(position)
  })

  test('that was altered anywhere is refused', () => {
    const cursor = encodeCursor(position)
    const altered = [...cursor].map(
      (character, index) => cursor.slice(0, index) + (character === 'A' ? 'B' : 'A') + cursor.slice(index + 1),
    )
    for (const text of [...altered, '', 'x', cursor.slice(1), cursor.slice(0, -1), `${cursor}A`, `${cursor}=`]) {
      expect(() => decodeCursor(text), text).toThrow(refused(400, 'INVALID_REQUEST'))
    }
  })

  test('is refused when what it holds is no moment and no id, although it is whole', () => {
    for (const forged of [
      { ...position, at: '2026-12-26' },
      { ...position, at: '2026-02-30T14:03:02.123456Z' },
      { ...position, at: "2026-12-26T14:03:02.123456Z'" },
      { ...position, id: 'x' },
    ]) {
      expect(() => decodeCursor(encodeCursor(forged)), forged.at).toThrow(refused(400, 'INVALID_REQUEST'))
    }
  })

  test('neither skips nor repeats rows of the same millisecond', async () => {
    const ids = [randomUUID(), randomUUID(), randomUUID()]
    for (const [index, id] of ids.entries()) {
      await superDb.insert(receipt).values({ ...receiptRow(id, bravo, ada.id), objectKey: `cursor/${id}` })
      await superDb.execute(
        sql`update app.receipt set received_at = ${`2026-12-26T14:03:02.12345${index}+01`} where id = ${id}`,
      )
    }
    const seen: string[] = []
    let before: string | undefined
    for (let page = 0; page < 4; page++) {
      const [row] = await withCompany(server.deps.db, bravo, (tx) => {
        const after = before === undefined ? undefined : decodeCursor(before)
        return tx
          .select({ id: receipt.id, at: cursorTime(receipt.receivedAt) })
          .from(receipt)
          .where(after && sql`(${receipt.receivedAt}, ${receipt.id}) < (${after.at}::timestamptz, ${after.id}::uuid)`)
          .orderBy(sql`${receipt.receivedAt} desc, ${receipt.id} desc`)
          .limit(1)
      })
      if (!row) break
      seen.push(row.id)
      before = encodeCursor(row)
    }
    expect(seen).toEqual(ids.toReversed())
  })
})

function receiptRow(id: string, companyId: string, ownerId: string, sha256 = digest('a receipt')) {
  const file = { originalName: 'lunch.jpg', mediaType: 'image/jpeg' as const, byteSize: 9 }
  return { id, companyId, ownerId, ...file, sha256, objectKey: `${companyId}/${id}/${randomUUID()}` }
}

const digest = (text: string) => createHash('sha256').update(text).digest()

describe('createOnce', () => {
  /** Sends a receipt as a route does, and says what became of it. */
  const send = (id: string, { companyId = acme, ownerId = ada.id, body = 'a receipt' } = {}): Promise<Created> =>
    withCompany(server.deps.db, companyId, (tx) =>
      createOnce(tx, { table: receipt, id, ownerId, bodySha256: digest(body) }, async (tx) => {
        await tx.insert(receipt).values(receiptRow(id, companyId, ownerId, digest(body)))
      }),
    )
  const stored = (id: string) => superDb.select().from(receipt).where(eq(receipt.id, id))

  test('makes an object once, whoever sends it again', async () => {
    const id = randomUUID()
    expect(await send(id)).toBe('created')
    const [first] = await stored(id)
    expect(await send(id)).toBe('existing')
    expect(await send(id.toUpperCase())).toBe('existing')
    await expect(send(id, { body: 'another receipt' })).rejects.toEqual(refused(409, 'ID_ALREADY_USED'))
    await expect(send(id, { ownerId: ben.id })).rejects.toEqual(refused(409, 'ID_ALREADY_USED'))
    expect(await stored(id)).toEqual([first])
  })

  test('leaves an id free that another company uses', async () => {
    const id = randomUUID()
    expect(await send(id)).toBe('created')
    expect(await send(id, { companyId: bravo, body: 'another receipt' })).toBe('created')
    expect(await send(id, { companyId: bravo, body: 'another receipt' })).toBe('existing')
    expect((await stored(id)).map((row) => row.companyId).sort()).toEqual([acme, bravo].sort())
  })

  test('says nothing more than that the id is used', async () => {
    const id = randomUUID()
    await send(id)
    for (const other of [{ ownerId: ben.id }, { body: 'another receipt' }]) {
      expect(await send(id, other).catch((error: ApiError) => error.extra)).toEqual({})
    }
  })

  test('gives twenty requests at once one object', async () => {
    const id = randomUUID()
    const results = await Promise.all(Array.from({ length: 20 }, () => send(id)))
    expect(results.filter((result) => result === 'created')).toHaveLength(1)
    expect(await stored(id)).toHaveLength(1)
  })

  test('compares no content for an object that keeps none', async () => {
    const id = randomUUID()
    const make = (note: string) =>
      inAcme((tx) =>
        createOnce(tx, { table: expense, id, ownerId: ada.id }, async (tx) => {
          await tx.insert(expense).values({ id, companyId: acme, ownerId: ada.id, kind: 'purchase', note })
        }),
      )
    expect([await make('first'), await make('second')]).toEqual(['created', 'existing'])
    expect(await superDb.select({ note: expense.note }).from(expense).where(eq(expense.id, id))).toEqual([
      { note: 'first' },
    ])
  })

  test('answers the object that a request at the same moment made, even when the insertion is refused for it', async () => {
    const id = randomUUID()
    const answer = await inAcme((tx) =>
      createOnce(tx, { table: receipt, id, ownerId: ada.id, bodySha256: digest('a receipt') }, async () => {
        await send(id)
        throw new ApiError(409, 'TAKEN_BY_THE_OTHER_REQUEST')
      }),
    )
    expect(answer).toBe('existing')
  })

  test('passes on every other failure, and undoes what was inserted', async () => {
    const make = (number: number, id = randomUUID()) =>
      inAcme((tx) =>
        createOnce(tx, { table: report, id, ownerId: ada.id }, async (tx) => {
          await tx.insert(report).values({ id, companyId: acme, ownerId: ada.id, number, title: 'x', currency: 'CHF' })
          if (number === 0) throw new ApiError(422, 'UNKNOWN_EXPENSE')
        }),
      )
    const number = await inAcme((tx) => nextNumber(tx, acme, 'report'))
    const id = randomUUID()
    await make(number)
    // Another unique constraint than the one of the id.
    await expect(make(number, id)).rejects.toMatchObject({ cause: { code: '23505' } })
    await expect(make(0, id)).rejects.toEqual(refused(422, 'UNKNOWN_EXPENSE'))
    expect(await superDb.select().from(report).where(eq(report.id, id))).toEqual([])
  })
})

describe('a fresh proof', () => {
  beforeEach(() => superDb.execute(sql`delete from auth.rate_limit`))

  const prove = async (cookie: string, body: object, ip?: string) => {
    const answer = await server.call('PUT', '/probe/proof', { cookie, company: acme, body, ip })
    return [answer.statusCode, answer.json().code ?? 'proven']
  }
  const session = async () => (await seedSession(superDb, ada.id, 'password+totp')).cookie

  test('is the password, for a session that was opened with one', async () => {
    const cookie = await session()
    expect(await prove(cookie, {})).toEqual([403, 'PROOF_NEEDED'])
    expect(await prove(cookie, { password: 'not the password' })).toEqual([403, 'INVALID_CREDENTIALS'])
    expect(await prove(cookie, { password: PASSWORD })).toEqual([200, 'proven'])
  })

  test('a stolen session without the password gets five attempts, and is then over', async () => {
    const cookie = await session()
    for (let attempt = 1; attempt <= 5; attempt++) {
      expect(await prove(cookie, { password: `guess ${attempt}` })).toEqual([403, 'INVALID_CREDENTIALS'])
    }
    expect(await prove(cookie, { password: PASSWORD })).toEqual([401, 'UNAUTHENTICATED'])
  })

  test('wrong passwords count with those of sign-in, whatever the session and the address', async () => {
    const signIn = { name: 'sign-in:account', max: 10, windowSeconds: 900 }
    for (let attempt = 1; attempt <= 4; attempt++) await server.deps.limiter.hit(signIn, 'ada@acme.test')
    const guess = async (attempt: number) =>
      prove(await session(), { password: `guess ${attempt}` }, `203.0.113.${attempt}`)
    // A right one is given back.
    expect(await prove(await session(), { password: PASSWORD })).toEqual([200, 'proven'])
    for (let attempt = 1; attempt <= 6; attempt++) expect(await guess(attempt)).toEqual([403, 'INVALID_CREDENTIALS'])
    expect(await guess(7)).toEqual([429, 'RATE_LIMITED'])
    expect(await prove(await session(), { password: PASSWORD })).toEqual([429, 'RATE_LIMITED'])
    expect((await server.deps.limiter.hit(signIn, 'ada@acme.test')).allowed).toBe(false)
  })

  test('one client gets two hundred attempts a minute, right or wrong', async () => {
    const client = { name: 'sign-in:client', max: 200, windowSeconds: 60 }
    for (let attempt = 1; attempt <= 199; attempt++) await server.deps.limiter.hit(client, '198.51.100.1')
    const cookie = await session()
    expect(await prove(cookie, { password: PASSWORD })).toEqual([200, 'proven'])
    expect(await prove(cookie, { password: PASSWORD })).toEqual([429, 'RATE_LIMITED'])
  })

  test('is a sign-in of the last ten minutes, for a session of an identity provider', async () => {
    const provider = await seedProvider(superDb, acme, { tested: true, verifiedDomain: 'acme.test' })
    const sso = { providerId: provider.id, companyId: acme }
    const recent = await seedSession(superDb, ada.id, 'oidc', { sso, createdMinutesAgo: 9 })
    const old = await seedSession(superDb, ada.id, 'saml', { sso, createdMinutesAgo: 11 })
    expect(await prove(recent.cookie, {})).toEqual([200, 'proven'])
    expect(await prove(old.cookie, {})).toEqual([403, 'PROOF_NEEDED'])
    // The session says nothing of a password, so one does not help.
    expect(await prove(old.cookie, { password: PASSWORD })).toEqual([403, 'PROOF_NEEDED'])
  })
})

describe('what the areas ask of one another', () => {
  test('a notice is written for each person once, and not for whoever acted', async () => {
    const { id: reportId } = await seedReport(superDb, acme, ada.id, { state: 'submitted', expenses: [{}] })
    const tell = (kind: 'report-submitted' | 'bank-account-entered', to: string[], includeActor?: boolean) =>
      inAcme((tx) =>
        notify(tx, server.deps, {
          companyId: acme,
          kind,
          to,
          actorId: ada.id,
          ...(includeActor === undefined ? { reportId, data: { round: '1' } } : { includeActor }),
        }),
      )
    await tell('report-submitted', [ben.id, ada.id, ben.id])
    await tell('report-submitted', [ada.id])
    await tell('bank-account-entered', [ada.id], true)
    const rows = await rawRows(superDb, 'app.notice')
    expect(rows.map(({ kind, user_id, report_id, data }) => ({ kind, user_id, report_id, data }))).toEqual([
      { kind: 'report-submitted', user_id: ben.id, report_id: reportId, data: { round: '1' } },
      { kind: 'bank-account-entered', user_id: ada.id, report_id: null, data: {} },
    ])
  })

  test('the settings of a company, before and after it chose any', async () => {
    const read = () => inAcme((tx) => accountingOf(tx, server.deps, acme))
    const company = { companyId: acme, country: 'CH', currency: 'CHF', locale: 'fr' }
    // The Swiss Code of Obligations, article 958f: ten years. https://www.fedlex.admin.ch/eli/cc/27/317_321_377/en
    expect(await read()).toMatchObject({
      ...company,
      vatRegistered: true,
      retentionYears: 10,
      secondApprovalAbove: null,
    })
    await superDb
      .update(accountingSettings)
      .set({ vatRegistered: false, retentionYears: 12, secondApprovalAbove: 100_000 })
      .where(eq(accountingSettings.companyId, acme))
    expect(await read()).toMatchObject({
      ...company,
      vatRegistered: false,
      retentionYears: 12,
      secondApprovalAbove: 100_000,
    })
  })

  test('the rules of a company, with its currency', async () => {
    const meals = await seedCategory(superDb, acme)
    // Without those that a company starts with.
    await inAcme((tx) => accountingOf(tx, server.deps, acme))
    await superDb.delete(expenseRule).where(eq(expenseRule.companyId, acme))
    const rows = [
      { kind: 'limit', categoryId: meals, amount: 5_000, level: 'warn' },
      { kind: 'receipt-required', amount: 0, level: 'block' },
      { kind: 'max-delay', days: 90, level: 'warn' },
      { kind: 'duplicate', level: 'warn' },
    ] as const
    for (const row of rows) await superDb.insert(expenseRule).values({ companyId: acme, ...row })
    const rules = await inAcme((tx) => companyRules(tx))
    expect(rules.map(({ rule }) => rule)).toEqual([
      { kind: 'limit', category: meals, max: 5_000, currency: 'CHF', level: 'warn' },
      { kind: 'receipt-required', above: 0, currency: 'CHF', level: 'block' },
      { kind: 'max-delay', days: 90, level: 'warn' },
      { kind: 'duplicate', level: 'warn' },
    ])
    expect(new Set(rules.map(({ id }) => id)).size).toBe(4)
    const others = await withCompany(server.deps.db, bravo, (tx) => companyRules(tx))
    expect(others.filter(({ id }) => rules.some((rule) => rule.id === id))).toEqual([])
  })
})
