import { createHash, randomUUID } from 'node:crypto'
import type { Country, Currency } from '@reimbear/core'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'
import { bankAccount } from '../src/db/accounting-schema.ts'
import { createDb, type Db } from '../src/db/client.ts'
import { report } from '../src/db/expense-schema.ts'
import { auditEvent, companySettings } from '../src/db/schema.ts'
import { untilWaiting } from './support/locks.ts'
import { ibanOf, inDays, newSwissIban, paymentTeam, transfersOf } from './support/payments.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { actionsOf, rawRows } from './support/rows.ts'
import { startTestServer } from './support/server.ts'

// Preparing a batch: who is paid, on which account, how much, and what the file says.

// The examples of the IBAN registry for Germany, France and Sweden.
const GERMAN = 'DE89370400440532013000'
const FRENCH = 'FR1420041010050500013M02606'
const SWEDISH = 'SE4550000000058398257466'
/** Of the Swiss guidelines for the QR-bill: it takes an invoice only. Entering one is refused. */
const QR_IBAN = 'CH4431999123000889012'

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

const refused = (status: number, code: string, more: object = {}) => [status, { code, ...more }]
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

/** Ada and Ben, employees with a confirmed account, in a company that has one too. In Switzerland, unless said. */
async function acme(
  input: { ibans?: { company?: string; ada?: string; ben?: string }; country?: Country; currency?: Currency } = {},
) {
  const { ibans: given, ...company } = input
  const team = await paymentTeam(superDb, server, { ada: ['employee'], ben: ['employee'] }, company)
  const ibans = { company: newSwissIban(), ada: newSwissIban(), ben: newSwissIban(), ...given }
  const accounts = {
    company: await team.account(null, ibans.company),
    ada: await team.account('ada', ibans.ada),
    ben: await team.account('ben', ibans.ben),
  }
  return { ...team, ibans, accounts }
}

describe('a batch', () => {
  test('pays each person once, on their confirmed account, for all their reports', async () => {
    const { owes, bodyOf, send, download, stored, ids, ibans, accounts, company } = await acme()
    const [first, second] = [await owes('ada', 4650), await owes('ada', 1200)]
    const third = await owes('ben', 990)
    const body = bodyOf([third, first, second])
    expect(await send('nora', 'POST', '/api/payments', body)).toEqual([201, { number: 1 }])

    const { batches, payments, items } = await stored()
    expect(batches).toMatchObject([
      { id: body.id, number: 1, state: 'prepared', currency: 'CHF', fileKind: 'pain.001', createdBy: ids.nora },
    ])
    expect(batches[0]).toMatchObject({
      accountId: accounts.company,
      executeOn: body.executeOn,
      firstDownloadedAt: null,
    })
    const paid = new Map(payments.map((row) => [row.personId, row]))
    expect(paid.get(ids.ada)).toMatchObject({ amount: 5850, accountId: accounts.ada, byHand: false })
    expect(paid.get(ids.ben)).toMatchObject({ amount: 990, accountId: accounts.ben, byHand: false })
    expect(payments).toHaveLength(2)
    expect(items.map(({ reportId, personId, amount }) => [reportId, personId, amount]).sort()).toEqual(
      [
        [first.id, ids.ada, 4650],
        [second.id, ids.ada, 1200],
        [third.id, ids.ben, 990],
      ].sort(),
    )

    // The file holds exactly these payments, and the database cannot tell.
    const answer = await download('nora', body.id)
    expect([answer.statusCode, answer.headers['content-type']]).toEqual([200, 'application/xml'])
    expect(answer.headers['content-disposition']).toBe('attachment; filename="payments-1.xml"')
    expect(answer.headers['x-content-sha256']).toBe(sha256(answer.rawPayload))
    const xml = answer.body
    const referenceOf = (id: string) => paid.get(id)?.id.replaceAll('-', '')
    expect(transfersOf(xml)).toHaveLength(2)
    expect(transfersOf(xml)).toEqual(
      expect.arrayContaining([
        {
          reference: referenceOf(ids.ada),
          amount: '58.50',
          iban: ibans.ada,
          text: `${first.number}, ${second.number}`,
        },
        { reference: referenceOf(ids.ben), amount: '9.90', iban: ibans.ben, text: `${third.number}` },
      ]),
    )
    expect(xml).toContain(`<MsgId>${body.id.replaceAll('-', '')}</MsgId>`)
    expect(xml).toContain(`<Dt>${body.executeOn}</Dt>`)
    expect(xml).toContain('<CtrlSum>68.40</CtrlSum>')
    expect(xml.slice(xml.indexOf('<DbtrAcct>'), xml.indexOf('</DbtrAcct>'))).toContain(ibans.company)

    const events = await superDb.select().from(auditEvent).where(eq(auditEvent.companyId, company))
    expect(events.map(({ action, targetId }) => [action, targetId])).toEqual([
      ['payment-batch.prepared', body.id],
      ['payment-batch.downloaded', body.id],
    ])
    const sent = { number: 1, reports: 3, payments: 2, byHand: 0, total: 6840, fileSha256: sha256(answer.rawPayload) }
    expect(events[0]?.data).toEqual(sent)
  })

  test('its payment names as many numbers of reports as the text holds, each whole', async () => {
    const { owes, prepared, download } = await acme()
    const report1 = await owes('ada', 100)
    const many = [report1]
    // With numbers of six digits, sixteen fill the text of 140 characters.
    for (let index = 0; index < 20; index += 1) {
      const more = await owes('ada', 100)
      more.number = 100_000 + index
      await superDb.update(report).set({ number: more.number }).where(eq(report.id, more.id))
      many.push(more)
    }
    const [transfer] = transfersOf((await download('nora', await prepared(many))).body)
    const text = transfer?.text ?? ''
    expect(text.length).toBeLessThanOrEqual(140)
    const named = text.split(', ')
    expect(named.pop()).toBe('...')
    expect(named).toEqual(many.slice(0, named.length).map(({ number }) => String(number)))
    expect(named.length).toBeGreaterThan(15)
  }, 60_000)

  test('two accountants preparing the same reports make one batch', async () => {
    const { owes, bodyOf, send, close, stored } = await acme()
    const reports = [await owes('ada', 4650), await owes('ben', 1200)]
    for (let round = 1; round <= 40; round += 1) {
      // Nobody prepares and cancels this many in an hour.
      if (round % 20 === 0) await superDb.execute('delete from auth.rate_limit')
      const bodies = [bodyOf(reports), bodyOf([...reports].reverse())] as const
      const answers = await Promise.all([
        send('nora', 'POST', '/api/payments', bodies[0]),
        send('omar', 'POST', '/api/payments', bodies[1]),
      ])
      const won = answers.findIndex(([status]) => status === 201)
      // A batch that was refused leaves no gap in the numbers.
      expect(answers[won], `round ${round}`).toEqual([201, { number: round }])
      expect(answers[1 - won], `round ${round}`).toEqual(refused(409, 'ALREADY_IN_A_BATCH'))
      const live = (await stored()).items.filter(({ releasedAt }) => releasedAt === null)
      expect(live.map(({ reportId }) => reportId).sort()).toEqual(reports.map(({ id }) => id).sort())
      expect((await close('omar', bodies[won === 0 ? 0 : 1].id, 'cancel'))[0]).toBe(200)
    }
  }, 120_000)

  test('a report is only ever paid to its owner', async () => {
    const { owes, prepare, prepared, stored, ids, ibans, download } = await acme()
    const [hers, his] = [await owes('ada', 4650), await owes('ben', 1200)]
    // The client has no way to say who is paid.
    const said = await prepare('nora', [hers], { payments: [{ userId: ids.ben, reportIds: [hers.id] }] })
    expect(said).toEqual(refused(400, 'INVALID_REQUEST'))
    const xml = (await download('nora', await prepared([hers, his]))).body
    expect(transfersOf(xml).map(({ iban, amount }) => `${iban} ${amount}`)).toEqual(
      expect.arrayContaining([`${ibans.ada} 46.50`, `${ibans.ben} 12.00`]),
    )
    const { items } = await stored()
    expect(new Map(items.map(({ reportId, personId }) => [reportId, personId]))).toEqual(
      new Map([
        [hers.id, ids.ada],
        [his.id, ids.ben],
      ]),
    )
  })

  test('a member removed since is still paid', async () => {
    const { owes, prepared, download, setMember, ready, ibans, ids } = await acme()
    const last = await owes('ada', 4650)
    await setMember('ada', { removedAt: new Date() })
    expect((await ready()).people).toMatchObject([{ userId: ids.ada, active: false, problems: [] }])
    const [transfer] = transfersOf((await download('nora', await prepared([last]))).body)
    expect(transfer).toMatchObject({ iban: ibans.ada, amount: '46.50' })
  })

  test('the IBANs are not readable in the database', async () => {
    const { owes, prepared, download, ready, ibans, ids } = await acme()
    const batch = await prepared([await owes('ada', 4650), await owes('ben', 990)], { byHand: [ids.ben] })
    await download('nora', batch)
    await ready()
    const tables = ['bank_account', 'payment_batch', 'payment', 'payment_item', 'notice', 'audit_event']
    for (const table of [...tables.map((name) => `app.${name}`), 'auth.outbox']) {
      const text = (await rawRows(superDb, table))
        .flatMap((row) => Object.values(row))
        .map((value) => (Buffer.isBuffer(value) ? value.toString('latin1') : JSON.stringify(value)))
        .join('\n')
      for (const iban of Object.values(ibans)) expect(text.includes(iban), table).toBe(false)
    }
  })
})

describe('the same id', () => {
  test('gives the same bytes after the server stopped behind the commit', async () => {
    const { owes, bodyOf, send, download, request, stored, ids } = await acme()
    const reports = [await owes('ada', 4650), await owes('ben', 1200)]
    const body = bodyOf(reports, { byHand: [ids.ben] })
    expect(await send('nora', 'POST', '/api/payments', body)).toEqual([201, { number: 1 }])
    const before = await download('nora', body.id)

    const restarted = await startTestServer(database)
    try {
      // The client never had the answer, and may write the same thing in another order.
      const again = { ...body, reportIds: [...body.reportIds].reverse(), id: body.id.toUpperCase() }
      const answer = await request('nora', 'POST', '/api/payments', again, restarted)
      expect([answer.statusCode, answer.json()]).toEqual([200, { number: 1 }])
      const after = await download('nora', body.id, restarted)
      expect(after.rawPayload.equals(before.rawPayload)).toBe(true)
      expect(after.headers['x-content-sha256']).toBe(before.headers['x-content-sha256'])
    } finally {
      await restarted.stop()
    }
    expect((await stored()).batches).toHaveLength(1)
  })

  test('is refused with more reports than one batch takes, and says so', async () => {
    const { owes, bodyOf, send, stored } = await acme()
    const hers = await owes('ada', 4650)
    const others = Array.from({ length: 1_000 }, (_, number) => ({ id: randomUUID(), number }))
    const tooMany = bodyOf([hers, ...others])
    expect(await send('nora', 'POST', '/api/payments', tooMany)).toEqual(refused(422, 'TOO_MANY'))
    expect((await stored()).batches).toEqual([])
    // A thousand are looked for.
    const most = bodyOf([hers, ...others.slice(1)])
    expect(await send('nora', 'POST', '/api/payments', most)).toEqual(refused(422, 'UNKNOWN_REPORT'))
  })

  test('answers the first batch once its day is past', async () => {
    const { owes, bodyOf, send } = await acme()
    const body = bodyOf([await owes('ada', 4650)], { executeOn: inDays(0) })
    expect((await send('nora', 'POST', '/api/payments', body))[0]).toBe(201)
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 2 * 86_400_000 })
    try {
      expect(await send('nora', 'POST', '/api/payments', body)).toEqual([200, { number: 1 }])
    } finally {
      vi.useRealTimers()
    }
  })

  test('sent twice at once makes one batch', async () => {
    const { owes, bodyOf, send, stored } = await acme()
    const body = bodyOf([await owes('ada', 4650)])
    const answers = await Promise.all([1, 2, 3].map(() => send('nora', 'POST', '/api/payments', body)))
    expect(answers.map(([status]) => status).sort()).toEqual([200, 200, 201])
    expect(answers.map(([, answer]) => answer)).toEqual([{ number: 1 }, { number: 1 }, { number: 1 }])
    expect((await stored()).batches).toHaveLength(1)
  })

  test('is refused for other reports, another day, other people by hand, and another accountant', async () => {
    const { owes, bodyOf, send, ids, stored } = await acme()
    const [first, second] = [await owes('ada', 4650), await owes('ada', 1200)]
    const body = bodyOf([first])
    await send('nora', 'POST', '/api/payments', body)
    const taken = refused(409, 'ID_ALREADY_USED')
    for (const changes of [
      { reportIds: [second.id] },
      { reportIds: [first.id, second.id] },
      { executeOn: inDays(2) },
      { byHand: [ids.ada] },
    ]) {
      expect(await send('nora', 'POST', '/api/payments', { ...body, ...changes })).toEqual(taken)
    }
    expect(await send('omar', 'POST', '/api/payments', body)).toEqual(taken)
    expect((await stored()).batches).toHaveLength(1)
  })

  test('is free when only another company uses it', async () => {
    const [one, other] = [await acme(), await acme()]
    const id = await one.prepared([await one.owes('ada', 4650)])
    expect(await other.prepare('nora', [await other.owes('ada', 990)], { id })).toEqual([201, { number: 1 }])
    const [transfer] = transfersOf((await other.download('nora', id)).body)
    expect(transfer).toMatchObject({ amount: '9.90', iban: other.ibans.ada })
  })
})

describe('who cannot be paid', () => {
  test('a changed IBAN that nobody confirmed is not paid', async () => {
    const { owes, account, prepare, prepared, download, ready, stored, ids, ibans } = await acme()
    const [hers, his] = [await owes('ada', 4650), await owes('ben', 1200)]
    const changed = newSwissIban()
    await account('ada', changed, { state: 'pending' })
    const refusal = refused(422, 'BATCH_REFUSED', { problems: [{ userId: ids.ada, code: 'ACCOUNT_NOT_CONFIRMED' }] })
    // Neither the new account nor the older one, which was confirmed.
    expect(await prepare('nora', [hers, his])).toEqual(refusal)
    expect((await stored()).batches).toEqual([])
    const { people } = await ready()
    expect(people).toMatchObject([
      {
        userId: ids.ada,
        account: { state: 'pending', ibanEnd: changed.slice(-4) },
        problems: ['ACCOUNT_NOT_CONFIRMED'],
      },
      { userId: ids.ben, account: { state: 'confirmed', ibanEnd: ibans.ben.slice(-4) }, problems: [] },
    ])
    // The others do not wait for her.
    expect(transfersOf((await download('nora', await prepared([his]))).body)).toHaveLength(1)
    // By hand, she is paid, and no account is named that is not confirmed.
    await prepared([hers], { byHand: [ids.ada] })
    expect((await stored()).payments).toContainEqual(
      expect.objectContaining({ personId: ids.ada, byHand: true, accountId: null }),
    )
  })

  test('someone whose new account was refused, until somebody says that the older one is right', async () => {
    const { owes, account, prepare, prepared, ready, send, stored, ids, ibans, accounts } = await acme()
    const [hers, his] = [await owes('ada', 4650), await owes('ben', 1200)]
    const newer = await account('ada', newSwissIban(), { state: 'pending' })
    expect((await send('nora', 'POST', `/api/bank-accounts/${newer}/refuse`))[0]).toBe(204)
    const problems = [{ userId: ids.ada, code: 'ACCOUNT_HELD' }]
    expect(await prepare('nora', [hers, his])).toEqual(refused(422, 'BATCH_REFUSED', { problems }))
    const { people } = await ready()
    expect(people).toMatchObject([
      { userId: ids.ada, account: { state: 'held', ibanEnd: ibans.ada.slice(-4) }, problems: ['ACCOUNT_HELD'] },
      { userId: ids.ben, account: { state: 'confirmed' }, problems: [] },
    ])
    // Paid another way, she does not wait, and no account is named.
    const byHand = await prepared([hers], { byHand: [ids.ada] })
    expect((await stored()).payments).toMatchObject([{ personId: ids.ada, byHand: true, accountId: null }])
    await send('nora', 'POST', `/api/payments/${byHand}/cancel`, {})

    await superDb.update(bankAccount).set({ heldAt: null }).where(eq(bankAccount.id, accounts.ada))
    await prepared([hers, his])
    expect((await stored()).payments).toContainEqual(expect.objectContaining({ accountId: accounts.ada }))
  })

  test('a refusal that is being made holds the older account before a payment takes it', async () => {
    const { owes, prepare, stored, accounts, ids } = await acme()
    const hers = await owes('ada', 4650)
    let answer: ReturnType<typeof prepare> | undefined
    await superDb.transaction(async (tx) => {
      await tx.update(bankAccount).set({ heldAt: new Date() }).where(eq(bankAccount.id, accounts.ada))
      answer = prepare('nora', [hers])
      await untilWaiting(superDb, 1)
    })
    const problems = [{ userId: ids.ada, code: 'ACCOUNT_HELD' }]
    expect(await answer).toEqual(refused(422, 'BATCH_REFUSED', { problems }))
    expect((await stored()).batches).toEqual([])
  })

  test('a decision that is being made on an account is waited for', async () => {
    const { owes, account, prepare, stored, accounts, ids } = await acme()
    const hers = await owes('ada', 4650)
    const id = await account('ada', newSwissIban(), { state: 'pending' })
    let answer: ReturnType<typeof prepare> | undefined
    await superDb.transaction(async (tx) => {
      await tx.update(bankAccount).set({ state: 'replaced' }).where(eq(bankAccount.id, accounts.ada))
      await tx
        .update(bankAccount)
        .set({ state: 'confirmed', decidedBy: ids.nora, decidedAt: new Date() })
        .where(eq(bankAccount.id, id))
      await tx.select().from(report).where(eq(report.id, hers.id)).for('update')
      answer = prepare('nora', [hers])
      await untilWaiting(superDb, 1)
    })
    expect(await answer).toEqual([201, { number: 1 }])
    expect((await stored()).payments).toMatchObject([{ accountId: id }])
  })

  test('someone without an account, or whose account was refused', async () => {
    const { owes, account, prepare, ids } = await paymentTeam(superDb, server, { ada: ['employee'], ben: ['employee'] })
    await account(null, newSwissIban())
    await account('ben', newSwissIban(), { state: 'refused' })
    const reports = [await owes('ada', 4650), await owes('ben', 1200)]
    const [status, answer] = await prepare('nora', reports)
    expect([status, answer.code]).toEqual([422, 'BATCH_REFUSED'])
    expect(answer.problems).toHaveLength(2)
    expect(answer.problems).toEqual(
      expect.arrayContaining([ids.ada, ids.ben].map((userId) => ({ userId, code: 'NO_ACCOUNT' }))),
    )
  })

  test('an account abroad, which the file cannot reach, is in the list, or paid by hand', async () => {
    const { owes, prepared, download, stored, ready, close, ids, ibans, accounts } = await acme({
      ibans: { ada: FRENCH },
    })
    const [hers, his] = [await owes('ada', 4650), await owes('ben', 1200)]
    expect(await ready()).toMatchObject({
      hasBankFile: true,
      people: [
        { way: 'list', problems: [] },
        { way: 'file', problems: [] },
      ],
    })
    const both = await prepared([hers, his])
    expect((await stored()).batches).toMatchObject([{ fileKind: 'pain.001+csv' }])
    await close('nora', both, 'cancel')

    const batch = await prepared([hers, his], { byHand: [ids.ada] })
    const xml = (await download('nora', batch)).body
    expect(transfersOf(xml).map(({ iban }) => iban)).toEqual([ibans.ben])
    expect(xml).not.toContain(FRENCH)
    expect((await stored()).payments).toContainEqual(
      expect.objectContaining({ personId: ids.ada, amount: 4650, byHand: true, accountId: accounts.ada }),
    )
  })

  test('the file asks for more than an account has: its codes name the person', async () => {
    const team = await paymentTeam(superDb, server, { ada: ['employee'], ben: ['employee'] })
    const { account, owes, prepare, ready, ids } = team
    await account(null, newSwissIban(), { details: { address: withTown('') } })
    await account('ada', newSwissIban(), { details: { address: withTown('') } })
    await account('ben', QR_IBAN)
    const [status, answer] = await prepare('nora', [await owes('ada', 4650), await owes('ben', 1200)])
    expect([status, answer.code]).toEqual([422, 'BATCH_REFUSED'])
    // Every problem is named at once: hers, his, and that of the company.
    expect(answer.problems).toHaveLength(3)
    expect(answer.problems).toEqual(
      expect.arrayContaining([
        { userId: null, code: 'debtor-town-missing' },
        { userId: ids.ada, code: 'town-missing' },
        { userId: ids.ben, code: 'NOT_PAYABLE_IN_FILE' },
      ]),
    )
    expect(await ready()).toMatchObject({
      problems: ['debtor-town-missing'],
      people: [{ problems: ['town-missing'] }, { problems: ['NOT_PAYABLE_IN_FILE'] }],
    })
  })

  test('nobody, while the account of the company is missing or waits', async () => {
    const { account, owes, prepare, ready } = await paymentTeam(superDb, server, { ada: ['employee'] })
    await account('ada', newSwissIban())
    const report = await owes('ada', 4650)
    expect(await prepare('nora', [report])).toEqual(refused(422, 'COMPANY_ACCOUNT_MISSING'))
    expect(await ready()).toMatchObject({
      companyAccount: { state: 'none', ibanEnd: null },
      problems: ['COMPANY_ACCOUNT_MISSING'],
      people: [{ problems: [] }],
    })
    const iban = newSwissIban()
    await account(null, iban, { state: 'pending' })
    expect(await prepare('nora', [report])).toEqual(refused(422, 'COMPANY_ACCOUNT_MISSING'))
    expect((await ready()).companyAccount).toEqual({ state: 'pending', ibanEnd: iban.slice(-4) })
  })

  test('nobody, while the account of the company is held', async () => {
    const { owes, prepare, ready, ibans, accounts } = await acme()
    const report = await owes('ada', 4650)
    await superDb.update(bankAccount).set({ heldAt: new Date() }).where(eq(bankAccount.id, accounts.company))
    expect(await prepare('nora', [report])).toEqual(refused(422, 'COMPANY_ACCOUNT_HELD'))
    expect(await ready()).toMatchObject({
      companyAccount: { state: 'held', ibanEnd: ibans.company.slice(-4) },
      problems: ['COMPANY_ACCOUNT_HELD'],
    })
  })
})

const withTown = (town: string) => ({
  street: 'Rosenauweg',
  buildingNumber: '4',
  postCode: '8036',
  town,
  country: 'CH',
})

describe('a reversal', () => {
  test('a batch without a pending reversal is refused', async () => {
    const { owes, takeBack, prepare, prepared, ready, download } = await acme()
    const paid = await owes('ada', 1200, 'reimbursed')
    const debt = await takeBack(paid)
    const waiting = await takeBack(await owes('ada', 300, 'reimbursed'), 'reviewed')
    const [hers, his] = [await owes('ada', 4650), await owes('ben', 990)]
    expect(await prepare('nora', [hers, his])).toEqual(refused(422, 'REVERSAL_LEFT_OUT', { numbers: [debt.number] }))

    const { people } = await ready()
    expect(people).toMatchObject([
      {
        name: 'ada',
        total: 3450,
        problems: [],
        reports: [
          { id: debt.id, amount: -1200, locked: true },
          { id: hers.id, amount: 4650, locked: false },
        ],
        reversalsNotExported: [waiting.number],
      },
      { name: 'ben', total: 990, reversalsNotExported: [] },
    ])

    // The others can be paid without it, and she once it is netted.
    await prepared([his])
    const [transfer] = transfersOf((await download('nora', await prepared([hers, debt]))).body)
    expect(transfer).toMatchObject({ amount: '34.50' })
    // It is settled in that batch, so it is not asked for again.
    await prepared([await owes('ada', 500)])
  })

  test('that takes everything back is settled without a transfer', async () => {
    const { owes, takeBack, prepared, download, send, close, stored, stateOf, ids } = await acme()
    const hers = await owes('ada', 4650)
    const back = await takeBack(hers)
    const his = await owes('ben', 990)
    const both = await prepared([hers, back, his])
    expect(transfersOf((await download('nora', both)).body)).toMatchObject([{ amount: '9.90' }])
    expect((await stored()).payments).toContainEqual(
      expect.objectContaining({ personId: ids.ada, amount: 0, accountId: null, byHand: false }),
    )
    await close('nora', both, 'cancel', { notSent: true, reason: 'Nothing was sent' })

    // Alone, there is nothing for the bank, and so no file.
    const alone = await prepared([hers, back])
    expect((await download('nora', alone)).statusCode).toBe(404)
    const [, { batches }] = await send('nora', 'GET', '/api/payments')
    expect(batches.map(({ hasFile }: { hasFile: boolean }) => hasFile)).toEqual([false, true])
    expect((await close('nora', alone, 'reimbursed'))[0]).toBe(200)
    expect([await stateOf(hers), await stateOf(back)]).toEqual(['reimbursed', 'reimbursed'])
  })

  test('of more than is owed waits for later expenses', async () => {
    const { owes, takeBack, prepare, prepared, ready, ids } = await acme()
    const debt = await takeBack(await owes('ada', 4650, 'reimbursed'))
    const hers = await owes('ada', 4649)
    const problems = [{ userId: ids.ada, code: 'PAYMENT_NEGATIVE' }]
    expect(await prepare('nora', [hers, debt])).toEqual(refused(422, 'BATCH_REFUSED', { problems }))
    // Nor by hand: nobody can be paid less than nothing.
    expect(await prepare('nora', [hers, debt], { byHand: [ids.ada] })).toEqual(
      refused(422, 'BATCH_REFUSED', { problems }),
    )
    expect((await ready()).people).toMatchObject([{ total: -1, problems: ['PAYMENT_NEGATIVE'] }])
    await prepared([hers, debt, await owes('ada', 101)])
  })
})

describe('the currency of the company', () => {
  test('francs and euros give a credit transfer', async () => {
    const swiss = await acme()
    const francs = (await swiss.download('nora', await swiss.prepared([await swiss.owes('ada', 4650)]))).body
    expect(francs).toContain('<InstdAmt Ccy="CHF">46.50</InstdAmt>')

    const german = ibanOf('DE', '500105175407324931')
    const { owes, prepared, download, stored } = await acme({
      ibans: { company: german, ada: GERMAN },
      ...{ country: 'DE', currency: 'EUR' },
    })
    const euros = (await download('nora', await prepared([await owes('ada', 4650)]))).body
    expect(euros).toContain('<InstdAmt Ccy="EUR">46.50</InstdAmt>')
    expect(euros).toContain('<SvcLvl>')
    expect((await stored()).batches).toMatchObject([{ currency: 'EUR', fileKind: 'pain.001' }])
  })

  test('kronor give a list for a spreadsheet', async () => {
    const { owes, prepared, download, stored } = await acme({
      ibans: { ada: SWEDISH },
      ...{ country: 'SE', currency: 'SEK' },
    })
    const hers = await owes('ada', 4650)
    const answer = await download('nora', await prepared([hers]))
    expect(answer.headers['content-type']).toBe('text/csv; charset=utf-8')
    expect(answer.headers['content-disposition']).toBe('attachment; filename="payments-1.csv"')
    const { payments, batches } = await stored()
    const [, line] = answer.body.split('\r\n')
    const reference = payments[0]?.id.replaceAll('-', '')
    expect(line).toBe(`"ada","${SWEDISH}","46.50","SEK","${hers.number}","${reference}"`)
    expect(batches).toMatchObject([{ currency: 'SEK', fileKind: 'csv' }])
  })
})

describe('what is refused', () => {
  test('a report in another currency than the one of the company, also by hand', async () => {
    const { owes, prepare, ids, company, stored } = await acme()
    const hers = await owes('ada', 4650)
    await superDb.update(companySettings).set({ currency: 'EUR' }).where(eq(companySettings.companyId, company))
    const problems = [{ userId: ids.ada, code: 'other-currency' }]
    for (const byHand of [[], [ids.ada]]) {
      expect(await prepare('nora', [hers], { byHand })).toEqual(refused(422, 'BATCH_REFUSED', { problems }))
    }
    expect((await stored()).batches).toEqual([])
  })

  test('a day that is past, or more than 60 days ahead', async () => {
    const { owes, prepare } = await acme()
    const report = await owes('ada', 4650)
    for (const executeOn of [inDays(-1), inDays(61), '2026-02-30', 'tomorrow']) {
      expect(await prepare('nora', [report], { executeOn }), executeOn).toEqual(refused(400, 'INVALID_REQUEST'))
    }
    expect((await prepare('nora', [report], { executeOn: inDays(60) }))[0]).toBe(201)
  })

  test('a report that is not exported, is unknown, a draft, or already paid', async () => {
    const { owes, prepare } = await acme()
    const other = await acme()
    const fine = await owes('ada', 4650)
    const unknown = refused(422, 'UNKNOWN_REPORT')
    expect(await prepare('nora', [fine, { id: randomUUID(), number: 0 }])).toEqual(unknown)
    expect(await prepare('nora', [fine, await other.owes('ada', 100)])).toEqual(unknown)
    // Accounting does not see a draft.
    expect(await prepare('nora', [fine, await owes('ada', 100, 'draft')])).toEqual(unknown)
    for (const state of ['submitted', 'approved', 'reviewed'] as const) {
      expect(await prepare('nora', [fine, await owes('ada', 100, state)]), state).toEqual(refused(422, 'NOT_EXPORTED'))
    }
    expect(await prepare('nora', [fine, await owes('ada', 100, 'reimbursed')])).toEqual(
      refused(409, 'ALREADY_IN_A_BATCH'),
    )
    expect((await prepare('nora', [fine]))[0]).toBe(201)
  })

  test('no report, one named twice, and someone by hand who is not in the batch', async () => {
    const { owes, prepare, ids } = await acme()
    const report = await owes('ada', 4650)
    const invalid = refused(400, 'INVALID_REQUEST')
    expect(await prepare('nora', [])).toEqual(invalid)
    expect(await prepare('nora', [report, { ...report, id: report.id.toUpperCase() }])).toEqual(invalid)
    expect(await prepare('nora', [report], { byHand: [ids.ben] })).toEqual(refused(422, 'UNKNOWN_PERSON'))
  })

  test('someone who is not an accountant, or no longer is once the reports are free', async () => {
    const { owes, bodyOf, send, setMember, stored, company } = await acme()
    const hers = await owes('ada', 4650)
    const forbidden = refused(403, 'FORBIDDEN')
    expect(await send('ada', 'POST', '/api/payments', bodyOf([hers]))).toEqual(forbidden)
    expect(await send('ada', 'GET', '/api/payments')).toEqual(forbidden)
    expect(await send('ada', 'GET', '/api/payments/ready')).toEqual(forbidden)

    let answer: ReturnType<typeof send> | undefined
    await superDb.transaction(async (tx) => {
      await tx.select().from(report).where(eq(report.id, hers.id)).for('update')
      answer = send('nora', 'POST', '/api/payments', bodyOf([hers]))
      await untilWaiting(superDb, 1)
      await setMember('nora', { roles: ['employee'] }, tx)
    })
    expect(await answer).toEqual(forbidden)
    expect([(await stored()).batches, await actionsOf(superDb, company)]).toEqual([[], []])
  })
})
