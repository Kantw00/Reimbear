import type { NationalAccount } from '@reimbear/payments'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { bankAccount } from '../src/db/accounting-schema.ts'
import { createDb, type Db } from '../src/db/client.ts'
import { newSwissIban, paymentTeam, transfersOf } from './support/payments.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { rawRows } from './support/rows.ts'
import { startTestServer } from './support/server.ts'
import { unzip } from './support/zip.ts'

// Paying people whose accounts have no IBAN, and companies whose banks take no file of ours.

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

const AMERICAN: NationalAccount = {
  ...{ country: 'US', bankCode: '021000021', branchCode: '', accountNumber: '00123456789', bankName: 'First Bank' },
  accountType: 'checking',
}
/** The address of the accounts that are made here. */
const ADDRESS = `"Rosenauweg","'4","'8036","Zurich","CH"`
const KENYAN: NationalAccount = {
  ...{ country: 'KE', bankCode: '01094', branchCode: '', accountNumber: '0110298765432', bankName: 'Bank of Nairobi' },
}
/** The example of the IBAN registry for Germany. */
const GERMAN = 'DE89370400440532013000'

const PEOPLE = { ada: ['employee'], ben: ['employee'] } as { ada: ['employee']; ben: ['employee'] }
const teamIn = (place: Parameters<typeof paymentTeam>[3] = {}) => paymentTeam(superDb, server, PEOPLE, place)
const NAIROBI = { country: 'KE', currency: 'KES', timeZone: 'Africa/Nairobi' as const } as const

const refused = (status: number, code: string, more: object = {}) => [status, { code, ...more }]
const linesOf = (csv: string) => csv.replace('\ufeff', '').trimEnd().split('\r\n')

describe('a company in Zurich', () => {
  test('pays one person by the file for the bank and one in the United States from a list, in one batch', async () => {
    const { owes, account, nationalAccount, prepared, download, ready, stored, send, close, ids, stateOf } =
      await teamIn()
    await account(null, newSwissIban())
    const swiss = newSwissIban()
    await account('ben', swiss)
    const american = await nationalAccount('ada', AMERICAN)
    const [hers, his] = [await owes('ada', 4650), await owes('ben', 990)]
    expect(await ready()).toMatchObject({
      hasBankFile: true,
      problems: [],
      people: [
        { name: 'ada', way: 'list', account: { state: 'confirmed', ibanEnd: '6789' }, problems: [] },
        { name: 'ben', way: 'file', problems: [] },
      ],
    })

    const batch = await prepared([hers, his])
    const { payments, batches } = await stored()
    expect(batches).toMatchObject([{ fileKind: 'pain.001+csv' }])
    const paid = new Map(payments.map((row) => [row.personId, row]))
    expect(paid.get(ids.ada)).toMatchObject({ inList: true, byHand: false, accountId: american })
    expect(paid.get(ids.ben)).toMatchObject({ inList: false, byHand: false })
    const [, { batches: listed }] = await send('nora', 'GET', '/api/payments')
    expect(listed).toMatchObject([
      {
        hasFile: true,
        payments: [
          { way: 'list', ibanEnd: '6789' },
          { way: 'file', ibanEnd: swiss.slice(-4) },
        ],
      },
    ])

    const answer = await download('nora', batch)
    expect([answer.statusCode, answer.headers['content-type']]).toEqual([200, 'application/zip'])
    expect(answer.headers['content-disposition']).toBe('attachment; filename="payments-1.zip"')
    const files = unzip(answer.rawPayload)
    expect([...files.keys()]).toEqual(['payments-1.xml', 'payments-1.csv'])
    const xml = files.get('payments-1.xml')?.toString('utf8') ?? ''
    expect(transfersOf(xml)).toMatchObject([{ iban: swiss, amount: '9.90' }])
    expect(xml).toContain('<CtrlSum>9.90</CtrlSum>')
    expect(xml).not.toContain('123456789')
    const [header, line, ...more] = linesOf(files.get('payments-1.csv')?.toString('utf8') ?? '')
    expect(header).toContain('"Kind of number","Account number","Kind of account","Kind of bank code","Bank code"')
    const reference = paid.get(ids.ada)?.id.replaceAll('-', '')
    expect(line).toBe(
      `"ada","","46.50","CHF","${hers.number}","${reference}","Account number","'00123456789","Checking",` +
        `"Routing number","'021000021","","First Bank","US",${ADDRESS}`,
    )
    expect(more).toEqual([])
    // The same bytes each time.
    expect((await download('omar', batch)).rawPayload.equals(answer.rawPayload)).toBe(true)

    expect((await close('nora', batch, 'reimbursed'))[0]).toBe(200)
    expect([await stateOf(hers), await stateOf(his)]).toEqual(['reimbursed', 'reimbursed'])
  })

  test('with nobody whom the file reaches gives the list alone', async () => {
    const { owes, account, nationalAccount, prepared, download, stored } = await teamIn()
    await account(null, newSwissIban())
    await nationalAccount('ada', AMERICAN)
    const answer = await download('nora', await prepared([await owes('ada', 4650)]))
    expect(answer.headers['content-disposition']).toBe('attachment; filename="payments-1.csv"')
    expect(linesOf(answer.body)).toHaveLength(2)
    expect((await stored()).payments).toMatchObject([{ inList: false }])
  })

  test('says which lists have an apostrophe in front of a number', async () => {
    const { owes, account, nationalAccount, prepared, send } = await teamIn()
    await account(null, newSwissIban())
    await account('ben', newSwissIban())
    await nationalAccount('ada', AMERICAN)
    await prepared([await owes('ben', 990)])
    await prepared([await owes('ada', 4650)])
    await prepared([await owes('ada', 100), await owes('ben', 100)])
    await account('ben', GERMAN, { state: 'pending' })
    const [, { batches }] = await send('nora', 'GET', '/api/payments')
    const shown = (batches as { fileKind: string; hasApostrophes: boolean }[]).map((one) => [
      one.fileKind,
      one.hasApostrophes,
    ])
    expect(shown).toEqual([
      ['pain.001+csv', true],
      ['csv', true],
      ['pain.001', false],
    ])
  })

  test.each(['list', 'file'] as const)(
    'says that a cancelled payment was a %s, whatever is paid next',
    async (first) => {
      const { owes, account, nationalAccount, prepared, download, ready, close } = await teamIn()
      await account(null, newSwissIban())
      const enter = {
        list: () => nationalAccount('ada', AMERICAN),
        file: () => account('ada', newSwissIban()),
      }
      const old = await enter[first]()
      const batch = await prepared([await owes('ada', 4650)])
      await download('nora', batch)
      expect((await close('nora', batch, 'cancel', { notSent: true, reason: 'Another account' }))[0]).toBe(200)
      await superDb.update(bankAccount).set({ state: 'replaced' }).where(eq(bankAccount.id, old))
      const next = first === 'list' ? 'file' : 'list'
      await enter[next]()
      const fileKind = first === 'list' ? 'csv' : 'pain.001'
      expect((await ready()).people).toMatchObject([
        { way: next, reports: [{ downloadedBatch: { number: 1, fileKind, downloadedAt: expect.any(String) } }] },
      ])
    },
  )

  test('that pays from an account without an IBAN has no file for a bank', async () => {
    const { owes, account, nationalAccount, prepared, ready, stored } = await teamIn()
    await nationalAccount(null, AMERICAN)
    await account('ada', newSwissIban())
    const hers = await owes('ada', 4650)
    expect(await ready()).toMatchObject({ hasBankFile: false, people: [{ way: 'list' }] })
    await prepared([hers])
    expect((await stored()).batches).toMatchObject([{ fileKind: 'csv' }])
  })

  test('stops a list as it stops a file, once an account in it is held', async () => {
    const { owes, account, nationalAccount, prepared, download, close } = await teamIn()
    await account(null, newSwissIban())
    await account('ben', newSwissIban())
    const id = await nationalAccount('ada', AMERICAN)
    const batch = await prepared([await owes('ada', 4650), await owes('ben', 990)])
    await superDb.update(bankAccount).set({ heldAt: new Date() }).where(eq(bankAccount.id, id))
    const stopped = { code: 'ACCOUNT_STOPPED' }
    const answer = await download('nora', batch)
    expect([answer.statusCode, answer.json()]).toEqual([409, stopped])
    expect(await close('nora', batch, 'reimbursed')).toEqual([409, stopped])
  })
})

describe('no company outside the countries with rules gets a file for a bank', () => {
  test.each([
    ['KE', 'KES', 'Africa/Nairobi', 'csv'],
    // The currency of the file, in a country whose banks can ask for other things.
    ['XK', 'EUR', 'Europe/Belgrade', 'csv'],
    ['MC', 'EUR', 'Europe/Monaco', 'csv'],
    ['LI', 'CHF', 'Europe/Vaduz', 'csv'],
    ['US', 'EUR', 'America/New_York', 'csv'],
    ['DE', 'EUR', 'Europe/Berlin', 'pain.001'],
  ] as const)('%s, in %s', async (country, currency, timeZone, kind) => {
    const { owes, account, prepared, ready, stored, download } = await teamIn({ country, currency, timeZone })
    const iban = currency === 'CHF' ? newSwissIban() : GERMAN
    await account(null, iban)
    await account('ada', iban)
    const hers = await owes('ada', 4650)
    expect((await ready()).hasBankFile).toBe(kind === 'pain.001')
    const batch = await prepared([hers])
    expect((await stored()).batches).toMatchObject([{ fileKind: kind }])
    expect((await download('nora', batch)).body.includes('pain.001')).toBe(kind === 'pain.001')
  })
})

describe('a company in Nairobi', () => {
  test('pays everybody by hand without an account of its own, and closes the payment', async () => {
    const { owes, prepare, prepared, ready, download, close, send, stored, stateOf, ids } = await teamIn(NAIROBI)
    const [hers, his] = [await owes('ada', 250_000), await owes('ben', 99_000)]
    expect(await ready()).toMatchObject({ hasBankFile: false, companyAccount: { state: 'none' } })
    // Without the word that they are paid another way, there is nothing to pay them from.
    expect(await prepare('nora', [hers, his])).toEqual(refused(422, 'COMPANY_ACCOUNT_MISSING'))
    expect(await prepare('nora', [hers, his], { byHand: [ids.ada] })).toEqual(refused(422, 'COMPANY_ACCOUNT_MISSING'))

    const batch = await prepared([hers, his], { byHand: [ids.ada, ids.ben] })
    expect((await stored()).batches).toMatchObject([{ accountId: null, currency: 'KES', fileKind: 'csv' }])
    const [, { batches }] = await send('nora', 'GET', '/api/payments')
    expect(batches).toMatchObject([
      {
        ...{ number: 1, hasFile: false, companyAccountStopped: false, total: 349_000 },
        payments: [
          { way: 'hand', ibanEnd: null },
          { way: 'hand', ibanEnd: null },
        ],
      },
    ])
    expect((await download('nora', batch)).statusCode).toBe(404)
    expect((await close('nora', batch, 'reimbursed'))[0]).toBe(200)
    expect([await stateOf(hers), await stateOf(his)]).toEqual(['reimbursed', 'reimbursed'])
  })

  test('can cancel such a payment, and pay from a list once it has an account', async () => {
    const { owes, nationalAccount, prepared, download, close, ids } = await teamIn(NAIROBI)
    const hers = await owes('ada', 250_000)
    const first = await prepared([hers], { byHand: [ids.ada] })
    expect((await close('nora', first, 'cancel'))[0]).toBe(200)

    await nationalAccount(null, KENYAN)
    await nationalAccount('ada', { ...KENYAN, accountNumber: '01 / 234-5' })
    const list = (await download('nora', await prepared([hers]))).body
    expect(linesOf(list)[1]).toContain(
      `"Account number","'01 / 234-5","","Bank code","'01094","","Bank of Nairobi","KE"`,
    )
    expect(linesOf(list)[1]).toContain('"2500.00","KES"')
  })

  test('pays another way while its account waits or is held', async () => {
    const { owes, nationalAccount, prepared, stored, ids } = await teamIn(NAIROBI)
    await nationalAccount(null, KENYAN, { state: 'pending' })
    await prepared([await owes('ada', 100)], { byHand: [ids.ada] })
    expect((await stored()).batches).toMatchObject([{ accountId: null }])
  })
})

test('the numbers of an account are not readable in the database', async () => {
  const { owes, account, nationalAccount, prepared, download, ready } = await teamIn()
  await account(null, newSwissIban())
  await nationalAccount('ada', AMERICAN)
  await download('nora', await prepared([await owes('ada', 4650)]))
  await ready()
  const tables = ['bank_account', 'payment_batch', 'payment', 'payment_item', 'notice', 'audit_event']
  for (const table of [...tables.map((name) => `app.${name}`), 'auth.outbox']) {
    const text = (await rawRows(superDb, table))
      .flatMap((row) => Object.values(row))
      .map((value) => (Buffer.isBuffer(value) ? value.toString('latin1') : JSON.stringify(value)))
      .join('\n')
    for (const secret of [AMERICAN.accountNumber, AMERICAN.bankCode]) expect(text.includes(secret), table).toBe(false)
  }
})
