import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { bankAccount, paymentBatch } from '../src/db/accounting-schema.ts'
import { createDb, type Db } from '../src/db/client.ts'
import { notice } from '../src/db/expense-schema.ts'
import { auditEvent } from '../src/db/schema.ts'
import { renderEmail } from '../src/jobs/render.ts'
import { queuedEmails } from './support/identity.ts'
import { untilWaiting } from './support/locks.ts'
import { newSwissIban, paymentTeam } from './support/payments.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { actionsOf } from './support/rows.ts'
import { startTestServer } from './support/server.ts'

// What becomes of a batch: its file leaves, the bank pays it, or it is cancelled.

let database: TestDatabase
let superDb: Db
let server: Awaited<ReturnType<typeof startTestServer>>

beforeAll(async () => {
  database = await createTestDatabase()
  superDb = createDb(database.superuserUrl)
  server = await startTestServer(database)
})

afterAll(async () => {
  await server?.stop()
  await superDb?.$client.end()
  await database?.drop()
})

const refused = (status: number, code: string) => [status, { code }]

/** Ada and Ben are employees, and Eve is an administrator. */
async function acme() {
  const people = { ada: ['employee'], ben: ['employee'], eve: ['admin'] } as const
  const team = await paymentTeam(superDb, server, {
    ada: [...people.ada],
    ben: [...people.ben],
    eve: [...people.eve],
  })
  for (const who of [null, 'ada', 'ben'] as const) await team.account(who, newSwissIban())
  return team
}

describe('the file', () => {
  test('keeps who took it first, and each download is an event', async () => {
    const { owes, prepared, download, stored, ids, company } = await acme()
    const id = await prepared([await owes('ada', 4650)])
    const first = await download('omar', id)
    const { firstDownloadedAt } = (await stored()).batches[0] ?? {}
    const second = await download('nora', id)
    expect(second.rawPayload.equals(first.rawPayload)).toBe(true)
    expect((await stored()).batches).toMatchObject([{ downloadedBy: ids.omar, firstDownloadedAt }])
    const events = await superDb.select().from(auditEvent).where(eq(auditEvent.companyId, company))
    const downloads = events.filter(({ action }) => action === 'payment-batch.downloaded')
    expect(downloads.map(({ actorId, targetId }) => [actorId, targetId])).toEqual([
      [ids.omar, id],
      [ids.nora, id],
    ])
    expect(downloads[0]?.data).toEqual({ number: 1, fileSha256: first.headers['x-content-sha256'] })
  })

  test('of a cancelled batch does not leave, whether or not it had left before', async () => {
    const { owes, prepared, download, close } = await acme()
    const reports = [await owes('ada', 4650)]
    const kept = await prepared(reports)
    await close('nora', kept, 'cancel')
    const left = await prepared(reports)
    await download('nora', left)
    await close('nora', left, 'cancel', { notSent: true, reason: 'Wrong day' })
    for (const id of [kept, left]) {
      const answer = await download('nora', id)
      expect([answer.statusCode, answer.json()]).toEqual(refused(409, 'BATCH_CLOSED'))
    }
  })

  test('of another company does not exist, nor does the batch', async () => {
    const [one, other] = [await acme(), await acme()]
    const id = await one.prepared([await one.owes('ada', 4650)])
    for (const missing of [id, randomUUID()]) {
      expect((await other.download('nora', missing)).json()).toEqual({ code: 'NOT_FOUND' })
      expect(await other.close('nora', missing, 'reimbursed')).toEqual(refused(404, 'NOT_FOUND'))
      expect(await other.close('nora', missing, 'cancel')).toEqual(refused(404, 'NOT_FOUND'))
    }
    expect((await one.stored()).batches).toMatchObject([{ state: 'prepared', firstDownloadedAt: null }])
  })

  test('is not given to someone who loses the right while they wait', async () => {
    const { owes, prepared, request, setMember, stored } = await acme()
    const id = await prepared([await owes('ada', 4650)])
    let answer: ReturnType<typeof request> | undefined
    await superDb.transaction(async (tx) => {
      await tx.select().from(paymentBatch).where(eq(paymentBatch.id, id)).for('update')
      answer = request('nora', 'GET', `/api/payments/${id}/file`)
      await untilWaiting(superDb, 1)
      await setMember('nora', { roles: ['employee'] }, tx)
    })
    expect((await answer)?.json()).toEqual({ code: 'FORBIDDEN' })
    expect((await stored()).batches).toMatchObject([{ firstDownloadedAt: null }])
  })
})

describe('an account that is held or replaced once the payment was prepared', () => {
  const HELD = { heldAt: new Date() }
  const change = (
    id: string,
    changes: { heldAt: Date | null } | { state: 'replaced' },
    db: Pick<Db, 'update'> = superDb,
  ) => db.update(bankAccount).set(changes).where(eq(bankAccount.id, id))

  test.each([
    ['the person, held', 'ada', HELD],
    ['the person, replaced', 'ada', { state: 'replaced' }],
    ['the company, held', null, HELD],
    ['the company, replaced', null, { state: 'replaced' }],
  ] as const)('keeps the file here, and the payment is cancelled and prepared again: %s', async (_, who, changes) => {
    const { owes, prepared, download, close, stored, stateOf, ids, send } = await acme()
    const reports = [await owes('ada', 4650), await owes('ben', 990)]
    const id = await prepared(reports)
    const list = async () => (await send('nora', 'GET', '/api/payments'))[1].batches[0]
    const said = (hers: boolean, ofCompany: boolean) => ({
      companyAccountStopped: ofCompany,
      payments: [
        { person: { name: 'ada' }, accountStopped: hers },
        { person: { name: 'ben' }, accountStopped: false },
      ],
    })
    expect(await list()).toMatchObject(said(false, false))
    const account = (await stored()).accounts.find(({ ownerId }) => ownerId === (who && ids[who]))
    await change(account?.id ?? '', changes)

    expect(await list()).toMatchObject(said(who === 'ada', who === null))
    const answer = await download('omar', id)
    expect([answer.statusCode, answer.json()]).toEqual(refused(409, 'ACCOUNT_STOPPED'))
    // The bank cannot have paid what never left.
    expect(await close('omar', id, 'reimbursed')).toEqual(refused(409, 'ACCOUNT_STOPPED'))
    expect((await stored()).batches).toMatchObject([{ state: 'prepared', firstDownloadedAt: null }])
    expect(await Promise.all(reports.map(stateOf))).toEqual(['exported', 'exported'])
    const [status, batch] = await close('omar', id, 'cancel')
    expect([status, batch]).toMatchObject([200, { state: 'cancelled', ...said(false, false) }])
  })

  test('is what a refusal does to a payment that is prepared, until the account is used again', async () => {
    const { owes, account, prepared, download, send, stored, ids } = await acme()
    const id = await prepared([await owes('ada', 4650)])
    const newer = await account('ada', newSwissIban(), { state: 'pending' })
    expect((await send('nora', 'POST', `/api/bank-accounts/${newer}/refuse`))[0]).toBe(204)
    expect((await download('omar', id)).json()).toEqual({ code: 'ACCOUNT_STOPPED' })
    const hers = (await stored()).accounts.find(({ ownerId, state }) => ownerId === ids.ada && state === 'confirmed')
    await change(hers?.id ?? '', { heldAt: null })
    expect((await download('omar', id)).statusCode).toBe(200)
  })

  test('gives a file that already left again, and the payment can be marked: the bank may have paid it', async () => {
    const { owes, prepared, download, close, stored, ids, send } = await acme()
    const id = await prepared([await owes('ada', 4650)])
    const first = await download('nora', id)
    const hers = (await stored()).accounts.find(({ ownerId }) => ownerId === ids.ada)
    await change(hers?.id ?? '', HELD)
    const second = await download('omar', id)
    expect(second.rawPayload.equals(first.rawPayload)).toBe(true)
    const [, { batches }] = await send('nora', 'GET', '/api/payments')
    expect(batches).toMatchObject([{ payments: [{ accountStopped: true }] }])
    expect(await close('omar', id, 'reimbursed')).toMatchObject([200, { payments: [{ accountStopped: false }] }])
  })

  test('changes nothing for someone who is paid another way', async () => {
    const { owes, prepared, download, close, stored, ids } = await acme()
    const both = await prepared([await owes('ada', 4650), await owes('ben', 990)], { byHand: [ids.ada] })
    const byHand = await prepared([await owes('ada', 100)], { byHand: [ids.ada] })
    const { accounts } = await stored()
    await change(accounts.find(({ ownerId }) => ownerId === ids.ada)?.id ?? '', HELD)
    expect((await download('omar', both)).statusCode).toBe(200)
    await change(accounts.find(({ ownerId }) => ownerId === null)?.id ?? '', HELD)
    // It has no file.
    expect((await close('omar', byHand, 'reimbursed'))[0]).toBe(200)
  })

  test('is seen by a download that waited for the refusal', async () => {
    const { owes, prepared, download, stored, ids } = await acme()
    const id = await prepared([await owes('ada', 4650)])
    const hers = (await stored()).accounts.find(({ ownerId }) => ownerId === ids.ada)
    let answer: ReturnType<typeof download> | undefined
    await superDb.transaction(async (tx) => {
      await change(hers?.id ?? '', HELD, tx)
      answer = download('omar', id)
      await untilWaiting(superDb, 1)
    })
    expect((await answer)?.json()).toEqual({ code: 'ACCOUNT_STOPPED' })
    expect((await stored()).batches).toMatchObject([{ firstDownloadedAt: null }])
  })
})

describe('reimbursed', () => {
  test('closes the batch and its reports, and tells who was paid', async () => {
    const { owes, prepared, close, stored, stateOf, told, ids, company, prepare } = await acme()
    const reports = [await owes('ada', 4650), await owes('ada', 1200), await owes('ben', 990)]
    const id = await prepared(reports)
    const [status, batch] = await close('omar', id, 'reimbursed')
    expect([status, batch.state, batch.closedBy]).toEqual([200, 'reimbursed', { userId: ids.omar, name: 'omar' }])
    expect(await Promise.all(reports.map(stateOf))).toEqual(['reimbursed', 'reimbursed', 'reimbursed'])
    expect((await stored()).batches).toMatchObject([{ state: 'reimbursed', closedBy: ids.omar }])
    const paid = 'report-reimbursed'
    expect(await told()).toEqual([`${paid}: ada`, `${paid}: ben`])
    expect(await actionsOf(superDb, company)).toEqual([
      'payment-batch.prepared',
      ...reports.map(() => 'report.reimburse'),
      'payment-batch.reimbursed',
    ])

    const closed = refused(409, 'BATCH_CLOSED')
    expect(await close('omar', id, 'reimbursed')).toEqual(closed)
    expect(await close('nora', id, 'cancel', { notSent: true, reason: 'Too late' })).toEqual(closed)
    expect(await prepare('nora', reports)).toEqual(refused(409, 'ALREADY_IN_A_BATCH'))
  })

  /** What each person was told, in the app and by email, by name. */
  async function saidIn({ company, ids }: Awaited<ReturnType<typeof acme>>) {
    const notices = await superDb.select().from(notice).where(eq(notice.companyId, company))
    const templates = ['report-reimbursed', 'reports-reimbursed', 'reports-settled'] as const
    const queued = (await Promise.all(templates.map((template) => queuedEmails(superDb, template)))).flat()
    const emails = queued.filter(({ companyId }) => companyId === company)
    return (['ada', 'ben'] as const).map((name) => ({
      notices: notices
        .filter(({ userId }) => userId === ids[name])
        .map(({ kind, reportId, data }) => ({ kind, reportId, data })),
      emails: emails.filter(({ to }) => to.startsWith(`${name}@`)).map((message) => renderEmail(message)),
    }))
  }

  test('tells each person once, with what they get after the reversals', async () => {
    const team = await acme()
    const { owes, takeBack, prepared, close, stateOf, company } = team
    const [kept, wrong, his] = [await owes('ada', 4650), await owes('ada', 1200), await owes('ben', 990)]
    const reversal = await takeBack(wrong)
    const reports = [kept, wrong, his, reversal]
    expect((await close('nora', await prepared(reports), 'reimbursed'))[0]).toBe(200)
    expect(await Promise.all(reports.map(stateOf))).toEqual(reports.map(() => 'reimbursed'))

    const [ada, ben] = await saidIn(team)
    const numbers = [kept, wrong, reversal].map(({ number }) => number).join(', ')
    expect(ada?.notices).toEqual([
      { kind: 'report-reimbursed', reportId: null, data: { amount: '4650', currency: 'CHF', numbers } },
    ])
    expect(ada?.emails).toHaveLength(1)
    expect(ada?.emails[0]?.subject).toBe('Your expenses were reimbursed')
    // Each by its title, once: the reversal has the one of what it takes back.
    const titles = [kept, wrong].map(({ number }) => `Report ${number}`).join(', ')
    expect(ada?.emails[0]?.text).toContain(`Your expenses were marked as reimbursed: ${titles}. They come to`)
    expect(ada?.emails[0]?.text).toContain(`can show their numbers: ${numbers}.`)
    expect(ada?.emails[0]?.text).toContain(`\n\nhttps://reimbear.example/?company=${company}`)
    expect(ada?.emails[0]?.text.match(/-?CHF [-\d.]+\d/g)).toEqual(['CHF 46.50'])

    expect(ben?.notices).toEqual([
      { kind: 'report-reimbursed', reportId: his.id, data: { amount: '990', currency: 'CHF', single: 'false' } },
    ])
    expect(ben?.emails).toHaveLength(1)
    expect(ben?.emails[0]?.text).toContain('for CHF 9.90 was marked as reimbursed')
    expect(ben?.emails[0]?.text).toContain(`/reports/${his.id}?company=${company}`)
  })

  test('promises no money when the reports and the reversals come to zero', async () => {
    const team = await acme()
    const { owes, takeBack, prepared, close } = team
    const wrong = await owes('ada', 4650)
    const reversal = await takeBack(wrong)
    expect((await close('nora', await prepared([wrong, reversal]), 'reimbursed'))[0]).toBe(200)

    const [ada] = await saidIn(team)
    const numbers = `${wrong.number}, ${reversal.number}`
    expect(ada?.notices).toEqual([
      { kind: 'report-reimbursed', reportId: null, data: { amount: '0', currency: 'CHF', numbers } },
    ])
    expect(ada?.emails).toHaveLength(1)
    const { subject, text } = ada?.emails[0] ?? {}
    expect(subject).toBe('Your expenses were settled')
    expect(text).toContain(
      `Your expenses come to zero in all, after deducting what was reversed: Report ${wrong.number}.`,
    )
    expect(text).toContain('No money is transferred to you')
    expect(`${subject} ${text}`).not.toMatch(/reimbursed|days to arrive|46\.50/)
  })

  test('and cancelled at once: one wins', async () => {
    const { owes, prepared, close, stored, stateOf } = await acme()
    for (let round = 1; round <= 10; round += 1) {
      const reports = [await owes('ada', 4650), await owes('ben', 1200)]
      const id = await prepared(reports)
      const [paid, cancelled] = await Promise.all([close('nora', id, 'reimbursed'), close('omar', id, 'cancel')])
      const { batches, items } = await stored()
      const state = batches.find((batch) => batch.id === id)?.state
      const lost = refused(409, 'BATCH_CLOSED')
      expect(state === 'reimbursed' ? cancelled : paid, `round ${round}`).toEqual(lost)
      expect((state === 'reimbursed' ? paid : cancelled)[0], `round ${round}`).toBe(200)
      const released = items.filter(({ reportId }) => reports.some((report) => report.id === reportId))
      expect(released.map(({ releasedAt }) => releasedAt === null)).toEqual(Array(2).fill(state === 'reimbursed'))
      const expected = state === 'reimbursed' ? 'reimbursed' : 'exported'
      expect(await Promise.all(reports.map(stateOf))).toEqual([expected, expected])
    }
  }, 60_000)

  test('is refused to an accountant who loses the right while they wait', async () => {
    const { owes, prepared, close, setMember, stored, stateOf } = await acme()
    const hers = await owes('ada', 4650)
    const id = await prepared([hers])
    let answers: ReturnType<typeof close>[] = []
    await superDb.transaction(async (tx) => {
      await tx.select().from(paymentBatch).where(eq(paymentBatch.id, id)).for('update')
      answers = [close('nora', id, 'reimbursed')]
      await untilWaiting(superDb, 1)
      answers.push(close('nora', id, 'cancel'))
      await untilWaiting(superDb, 2)
      await setMember('nora', { roles: ['employee'] }, tx)
    })
    expect(await Promise.all(answers)).toEqual([refused(403, 'FORBIDDEN'), refused(403, 'FORBIDDEN')])
    expect([(await stored()).batches[0]?.state, await stateOf(hers)]).toEqual(['prepared', 'exported'])
  })
})

describe('cancelled', () => {
  test('before its file leaves, a batch goes with one click, and its reports can be paid again', async () => {
    const { owes, prepared, close, stored, told, ready, ids, company } = await acme()
    const hers = await owes('ada', 4650)
    const id = await prepared([hers])
    expect((await ready()).people).toEqual([])
    const [status, batch] = await close('omar', id, 'cancel')
    expect([status, batch.state, batch.cancelReason]).toEqual([200, 'cancelled', null])
    expect((await stored()).batches).toMatchObject([{ closedBy: ids.omar, notExecutedConfirmed: false }])
    expect(await told()).toEqual([])
    expect((await ready()).people).toMatchObject([{ reports: [{ id: hers.id, downloadedBatch: null }] }])
    await prepared([hers])
    expect((await actionsOf(superDb, company)).slice(1, 2)).toEqual(['payment-batch.cancelled'])
    expect(await close('omar', id, 'cancel')).toEqual(refused(409, 'BATCH_CLOSED'))
  })

  test('a batch whose file was downloaded is not cancelled by one click, and the others are told', async () => {
    const { owes, prepared, download, close, stored, told, ready, company } = await acme()
    const hers = await owes('ada', 4650)
    await close('nora', await prepared([hers]), 'cancel')
    const id = await prepared([hers])
    await download('nora', id)
    const downloaded = refused(409, 'FILE_WAS_DOWNLOADED')
    for (const body of [{}, { notSent: true }, { reason: 'Wrong day' }, { notSent: false, reason: 'Wrong day' }]) {
      expect(await close('nora', id, 'cancel', body), JSON.stringify(body)).toEqual(downloaded)
    }
    expect((await stored()).items.filter(({ releasedAt }) => releasedAt === null)).toHaveLength(1)
    expect(await told()).toEqual([])

    const [status] = await close('nora', id, 'cancel', { notSent: true, reason: 'Wrong day' })
    expect(status).toBe(200)
    expect((await stored()).batches[1]).toMatchObject({
      state: 'cancelled',
      cancelReason: 'Wrong day',
      notExecutedConfirmed: true,
    })
    // Omar is the other accountant, and Eve the administrator.
    expect(await told()).toEqual(['batch-cancelled: eve', 'batch-cancelled: omar'])
    const [sent] = await superDb.select().from(notice).where(eq(notice.companyId, company))
    expect(sent?.data).toEqual({ batchId: id, number: '2' })
    // What was typed stays out of the activity log, which nobody can correct.
    const events = await superDb.select().from(auditEvent).where(eq(auditEvent.companyId, company))
    expect(events.at(-1)).toMatchObject({ action: 'payment-batch.cancelled', data: { number: 2, downloaded: true } })
    expect(JSON.stringify(events)).not.toContain('Wrong day')

    const [person] = (await ready()).people
    expect(person.reports).toMatchObject([
      { id: hers.id, downloadedBatch: { number: 2, downloadedAt: expect.any(String), fileKind: 'pain.001' } },
    ])
  })

  test('a reason is text of one to 500 characters, without what cannot be seen', async () => {
    const { owes, prepared, close } = await acme()
    const id = await prepared([await owes('ada', 4650)])
    for (const reason of ['', '   ', 'x'.repeat(501), 'to\u0000day', 'to\u202eday']) {
      expect(await close('nora', id, 'cancel', { reason }), JSON.stringify(reason)).toEqual(
        refused(400, 'INVALID_REQUEST'),
      )
    }
    expect((await close('nora', id, 'cancel', { reason: 'é'.repeat(500) }))[0]).toBe(200)
  })
})

test('the batches are listed from the latest, by pages, with who was paid what', async () => {
  const { owes, prepared, download, send, ids, stored } = await acme()
  const hers = [await owes('ada', 4650), await owes('ada', 1200)]
  const his = await owes('ben', 990)
  const [first, second, third] = [
    await prepared(hers),
    await prepared([his], { byHand: [ids.ben] }),
    await prepared([await owes('ben', 100)]),
  ]
  await download('omar', first)
  const [status, page] = await send('nora', 'GET', '/api/payments?limit=2')
  expect(status).toBe(200)
  expect(page.batches.map(({ id }: { id: string }) => id)).toEqual([third, second])
  const [, rest] = await send('nora', 'GET', `/api/payments?limit=2&before=${page.next}`)
  expect(rest.next).toBeNull()
  const account = (await stored()).accounts.find(({ ownerId }) => ownerId === ids.ada)
  expect(rest.batches).toEqual([
    {
      id: first,
      number: 1,
      state: 'prepared',
      currency: 'CHF',
      executeOn: expect.any(String),
      fileKind: 'pain.001',
      hasApostrophes: false,
      hasFile: true,
      companyAccountStopped: false,
      total: 5850,
      payments: [
        {
          person: { userId: ids.ada, name: 'ada' },
          amount: 5850,
          byHand: false,
          way: 'file',
          ibanEnd: account?.ibanEnd,
          accountStopped: false,
          reports: hers.map(({ id, number }, index) => ({ id, number, amount: [4650, 1200][index] })),
        },
      ],
      createdBy: { userId: ids.nora, name: 'nora' },
      createdAt: expect.any(String),
      downloadedBy: { userId: ids.omar, name: 'omar' },
      firstDownloadedAt: expect.any(String),
      closedBy: null,
      closedAt: null,
      cancelReason: null,
    },
  ])
  expect(page.batches[1]).toMatchObject({ hasFile: false, payments: [{ byHand: true, amount: 990 }] })
})
