import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { membership } from '../src/db/auth-schema.ts'
import { createDb, type Db } from '../src/db/client.ts'
import { notice, personSettings, policy, policyAmount, receipt, report, vehicle } from '../src/db/expense-schema.ts'
import { seedBankAccount } from './support/accounting.ts'
import { putOnWay, seedCategory, seedExpense, seedWay } from './support/expenses.ts'
import { seedCompany, seedMember, seedPerson, seedProvider, seedSession } from './support/identity.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { PASSWORD, type PrivacyCompany, privacyCompany } from './support/privacy.ts'
import { photo, sendReceipt } from './support/receipts.ts'
import { eventsOf } from './support/review.ts'
import { actionsOf } from './support/rows.ts'
import { startTestServer } from './support/server.ts'
import { unzip } from './support/zip.ts'

let database: TestDatabase
let superDb: Db
let server: Awaited<ReturnType<typeof startTestServer>>
let acme: PrivacyCompany

beforeAll(async () => {
  database = await createTestDatabase()
  superDb = createDb(database.superuserUrl)
  server = await startTestServer(database)
  acme = await privacyCompany(server, superDb)
})

afterAll(async () => {
  await server?.stop()
  await superDb?.$client.end()
  await database?.drop()
})

let clients = 0

async function download(person: { cookie: string }, company = acme.id) {
  clients += 1
  const { cookie } = person
  const answer = await server.call('POST', '/api/privacy/export', { cookie, company, ip: `10.3.0.${clients}` })
  expect(answer.statusCode).toBe(200)
  const files = unzip(answer.rawPayload)
  const text = files.get('data.json')?.toString('utf8') ?? ''
  return { answer, files, text, data: JSON.parse(text) }
}

describe('a person downloads what the server knows of them', () => {
  /** The expense of Eli, with a photo of the same receipt as the one of Olga. */
  let elisLunch: string
  let eli: Awaited<ReturnType<PrivacyCompany['join']>>
  let receiptId: string
  let reportId: string

  beforeAll(async () => {
    const { olga, marc } = acme
    eli = await acme.join('Eli', ['employee'])
    const samePhoto = await photo()
    const { id: elisReceipt } = await sendReceipt(server.call, eli, samePhoto, { name: 'eli.jpg' })
    elisLunch = await seedExpense(superDb, acme.id, eli.id, { receiptId: elisReceipt, note: 'Only for Eli' })
    const elisReport = crypto.randomUUID()
    await acme.must(eli.send('POST', '/reports', { id: elisReport, title: 'Secret plan', expenseIds: [elisLunch] }))
    await acme.must(eli.send('POST', `/reports/${elisReport}/submit`, { version: 1, explanations: [] }))

    receiptId = await acme.receipt(samePhoto)
    await superDb.insert(policy).values({ companyId: acme.id, mealsLevel: 'warn' })
    await superDb.insert(policyAmount).values({ companyId: acme.id, subject: 'day', amount: 4_000 })
    const categoryId = await seedCategory(superDb, acme.id, { kind: 'meal' })
    const lunch = await acme.expense({ receiptId, categoryId, people: 1, meal: 'lunch' })
    const trip = await acme.expense({ kind: 'mileage', amount: 4500, tripMetres: 60_000 })
    await putOnWay(superDb, trip, await seedWay(superDb, acme.id, olga.id))
    await seedWay(superDb, acme.id, eli.id, { fromPlace: 'Home of Eli' })
    reportId = await acme.submitted([lunch, trip])
    await acme.must(olga.send('POST', `/reports/${reportId}/comments`, { body: 'The client insisted' }))
    await acme.must(marc.send('POST', `/reports/${reportId}/comments`, { body: 'I will look at it tonight' }))
    await acme.refuse(reportId, 'Which client was it?')
    await acme.submit(reportId)
    await acme.expense({ merchant: 'Kiosk', amount: 700, companyAmount: 700, city: 'Basel', nights: 2 })
    await seedBankAccount(superDb, acme.id, olga.id, { details: { name: 'Olga Example' } })
    const national = {
      country: 'GB',
      bankCode: '089999',
      branchCode: '',
      accountNumber: '66374958',
      bankName: 'A bank',
    }
    await seedBankAccount(superDb, acme.id, olga.id, { state: 'pending', national })
  })

  test('in one archive, with the receipts as they were sent', async () => {
    const { olga } = acme
    const { answer, files, data } = await download(olga)
    expect(answer.headers['content-type']).toBe('application/zip')
    expect(answer.headers['content-disposition']).toBe('attachment; filename="personal-data.zip"')
    expect([...files.keys()]).toEqual(['data.json', `receipts/${receiptId}.jpg`])
    const original = await server.call('GET', `/api/receipts/${receiptId}/original`, olga)
    expect(files.get(`receipts/${receiptId}.jpg`)?.equals(original.rawPayload)).toBe(true)

    expect(data.account).toMatchObject({ id: olga.id, name: 'Olga', language: 'en' })
    expect(data.membership).toMatchObject({ company: 'Company in CH', roles: ['employee'], removedAt: null })
    expect(data.sessions).toMatchObject([{ method: 'password+totp', endedAt: null }])
    expect(data.receipts).toMatchObject([{ id: receiptId, name: 'Zebulon.jpg', file: `receipts/${receiptId}.jpg` }])
    expect(data.vehicles).toMatchObject([{ registration: 'GE 123456' }])
    expect(data.bankAccounts).toMatchObject([
      { name: 'Olga Example', ibanEnd: '7766', state: 'confirmed' },
      { ibanEnd: '4958', state: 'pending', bank: { country: 'GB', bankCode: '089999', bankName: 'A bank' } },
    ])
    expect(JSON.stringify(data)).not.toMatch(/CH7280005000088877766|66374958/)
    expect(data.comments).toMatchObject([{ body: 'The client insisted', reportId }])

    const [sent] = data.reports
    expect(sent).toMatchObject({ id: reportId, title: 'Visit to Zebulon', state: 'submitted', round: 2 })
    expect(sent.decisions).toMatchObject([{ round: 1, decision: 'refused', reason: 'Which client was it?' }])
    expect(sent.submissions.map(({ round }: { round: number }) => round)).toEqual([1, 2])
    expect(sent.submissions[0].expenses).toHaveLength(2)
    const merchants = data.expenses.map(({ merchant }: { merchant: string }) => merchant).sort()
    expect(merchants).toEqual(['Kiosk', 'Zebulon Café', 'Zebulon Café'])
    expect(data.expenses).toContainEqual(expect.objectContaining({ merchant: 'Kiosk', city: 'Basel', nights: 2 }))
    // With what the policy said of each, and what was compared.
    const [judged] = data.expenses.filter(({ meal }: { meal: string | null }) => meal === 'lunch')
    expect(judged.policyAnswers.amounts).toMatchObject([{ rule: 'meals', above: { excess: 650 } }])
    expect(judged.findings).toContainEqual(
      expect.objectContaining({
        kind: 'policy-amount',
        detail: { fields: [], policy: expect.objectContaining({ counted: 4_650, excess: 650 }) },
      }),
    )
    const trips = data.expenses.flatMap(({ trip }: { trip: object | null }) => trip ?? [])
    const measured = { metres: 63_400, provider: 'Geoapify' }
    expect(trips).toMatchObject([{ from: 'Geneva', to: 'Lausanne', metres: 60_000, measured }])
    const way = { fromPlace: 'Geneva', fromLat: 46.20222, toPlace: 'Lausanne', vehicleKind: 'car', ...measured }
    expect(data.measuredWays).toMatchObject([way])
    // Eli's lunch was found to be the same one. That there is another is hers to know, and whose is not.
    const found = data.expenses.flatMap(({ findings }: { findings: object[] }) => findings)
    expect(found).toContainEqual(expect.objectContaining({ kind: 'duplicate', otherExpenseId: null }))

    const kinds = await superDb
      .select({ kind: notice.kind })
      .from(notice)
      .where(and(eq(notice.companyId, acme.id), eq(notice.userId, olga.id)))
    expect(data.notices.map(({ kind }: { kind: string }) => kind).sort()).toEqual(kinds.map(({ kind }) => kind).sort())
    expect(data.notices.length).toBeGreaterThan(0)
    expect((await actionsOf(superDb, acme.id)).at(-1)).toBe('privacy.exported')
  })

  test('with nothing of anybody else, a name included', async () => {
    const { olga, marc, alan, ada } = acme
    const { text } = await download(olga)
    for (const other of [marc, alan, ada, eli]) expect(text).not.toContain(other.id)
    for (const word of ['Marc', 'Alan', 'Eli', elisLunch, 'Secret plan', 'I will look at it tonight']) {
      expect(text, word).not.toContain(word)
    }
  })

  test('with what a manager decided, and nothing of whose reports they were', async () => {
    const { olga, marc } = acme
    const { text, data, files } = await download(marc)
    const [row] = await superDb.select().from(report).where(eq(report.id, reportId))
    expect(data.decisions).toMatchObject([
      { reportNumber: row?.number, round: 1, decision: 'refused', reason: 'Which client was it?' },
    ])
    expect(data.comments).toMatchObject([{ body: 'I will look at it tonight' }])
    expect(data.reports).toEqual([])
    expect([...files.keys()]).toEqual(['data.json'])
    for (const word of [olga.id, 'Olga', 'Zebulon', 'The client insisted', eli.id]) {
      expect(text, word).not.toContain(word)
    }
  })

  test('with nothing of another company, and only what a provider of this one may see', async () => {
    const other = (await seedCompany(superDb, { name: 'Elsewhere' })).id
    const { id } = await seedPerson(superDb, { email: 'uma@acme.test', name: 'Uma', secondFactor: true })
    for (const company of [acme.id, other]) await seedMember(superDb, company, id, ['employee'])
    await superDb
      .insert(vehicle)
      .values({ companyId: other, ownerId: id, name: 'Van', registration: 'VD 1', kind: 'car' })
    await seedExpense(superDb, other, id, { merchant: 'Elsewhere Inn' })
    const provider = await seedProvider(superDb, acme.id)
    const own = await seedSession(superDb, id, 'password+totp')
    const single = await seedSession(superDb, id, 'saml', { sso: { providerId: provider.id, companyId: acme.id } })

    const byPassword = await download(own)
    expect(byPassword.data.sessions).toHaveLength(2)
    expect(byPassword.data.expenses).toEqual([])
    const byProvider = await download(single)
    expect(byProvider.data.sessions).toMatchObject([{ id: single.id, method: 'saml' }])
    for (const { text } of [byPassword, byProvider]) {
      for (const word of [other, 'Elsewhere', 'VD 1']) expect(text).not.toContain(word)
    }
  })
})

test('a receipt that is altered in the store ends the download with an error', async () => {
  const company = await privacyCompany(server, superDb)
  const receiptId = await company.receipt()
  await superDb
    .update(receipt)
    .set({ sha256: Buffer.alloc(32) })
    .where(eq(receipt.id, receiptId))
  const { cookie } = company.olga
  const ask = () => server.call('POST', '/api/privacy/export', { cookie, company: company.id })
  await expect(ask()).rejects.toThrow('destroyed before completion')
})

test('the settings of the person are in it, without the name of their manager', async () => {
  const company = await privacyCompany(server, superDb)
  await superDb
    .update(personSettings)
    .set({ substituteId: company.alan.id, substituteFrom: '2026-12-24', substituteUntil: '2026-12-31' })
    .where(and(eq(personSettings.companyId, company.id), eq(personSettings.userId, company.olga.id)))
  const { data, text } = await download(company.olga, company.id)
  expect(data.settings).toMatchObject({ hasManager: true, absentFrom: '2026-12-24', absentUntil: '2026-12-31' })
  expect(text).not.toContain(company.marc.id)
})

describe('an administrator downloads what the server knows of someone who has left', () => {
  let company: PrivacyCompany
  let url: string
  const ask = (who: { cookie: string }, body: object = { password: PASSWORD }, path = url) => {
    clients += 1
    const { cookie } = who
    return server.call('POST', path, { cookie, company: company.id, body, ip: `10.3.1.${clients}` })
  }
  const leave = ({ id, olga }: PrivacyCompany) =>
    superDb
      .update(membership)
      .set({ removedAt: new Date() })
      .where(and(eq(membership.companyId, id), eq(membership.userId, olga.id)))

  beforeAll(async () => {
    company = await privacyCompany(server, superDb)
    url = `/api/privacy/leavers/${company.olga.id}/export`
  })

  test('never of someone who is still there, or was never', async () => {
    const present = await ask(company.ada)
    expect([present.statusCode, present.json()]).toEqual([409, { code: 'PERSON_STILL_ACTIVE' }])
    const unknown = await ask(company.ada, undefined, `/api/privacy/leavers/${crypto.randomUUID()}/export`)
    expect([unknown.statusCode, unknown.json()]).toEqual([422, { code: 'UNKNOWN_PERSON' }])
    // Someone of another company, who left that one.
    const elsewhere = await privacyCompany(server, superDb)
    await leave(elsewhere)
    const foreign = await ask(company.ada, undefined, `/api/privacy/leavers/${elsewhere.olga.id}/export`)
    expect(foreign.json()).toEqual({ code: 'UNKNOWN_PERSON' })
    expect(await actionsOf(superDb, company.id)).not.toContain('privacy.handed-over')
  })

  test('with the proof, the right, and an event that names whose data it was', async () => {
    const { olga, ada } = company
    const receiptId = await company.receipt()
    await company.submitted([await company.expense({ receiptId })])
    await leave(company)

    expect((await ask(ada, {})).json()).toEqual({ code: 'PROOF_NEEDED' })
    expect((await ask(ada, { password: 'wrong' })).json()).toEqual({ code: 'INVALID_CREDENTIALS' })
    const accountant = await company.withPassword('Aldo', ['accountant'])
    expect((await ask(accountant)).json()).toEqual({ code: 'FORBIDDEN' })
    expect(await actionsOf(superDb, company.id)).not.toContain('privacy.handed-over')

    // As it was stored when a name was kept as it came.
    await superDb.update(receipt).set({ originalName: 'lunch.pdf.hta' }).where(eq(receipt.id, receiptId))
    const answer = await ask(ada)
    expect(answer.statusCode).toBe(200)
    expect(answer.headers['content-disposition']).toBe('attachment; filename="personal-data.zip"')
    const files = unzip(answer.rawPayload)
    expect([...files.keys()]).toEqual(['data.json', `receipts/${receiptId}.jpg`])
    const data = JSON.parse(files.get('data.json')?.toString('utf8') ?? '')
    expect(data.membership).toMatchObject({ company: 'Company in CH', removedAt: expect.any(String) })
    expect(data.reports).toMatchObject([{ title: 'Visit to Zebulon', state: 'submitted' }])
    expect(data.receipts).toMatchObject([{ name: 'lunch.jpg', file: `receipts/${receiptId}.jpg` }])
    expect(JSON.stringify(data)).not.toContain(ada.id)
    const last = (await eventsOf(superDb, company.id)).at(-1)
    expect(last).toMatchObject({ action: 'privacy.handed-over', actorId: ada.id, targetId: olga.id })
  })

  test('without what belongs to the account and not to the company', async () => {
    const { olga, ada } = company
    await leave(company)
    const provider = await seedProvider(superDb, company.id)
    const sso = { providerId: provider.id, companyId: company.id }
    const single = await seedSession(superDb, olga.id, 'saml', { sso })
    const data = JSON.parse(
      unzip((await ask(ada)).rawPayload)
        .get('data.json')
        ?.toString('utf8') ?? '',
    )
    // The account goes on in other companies. When it is used with a password is not the business of this one.
    expect(Object.keys(data.account).sort()).toEqual(['email', 'id', 'language', 'name'])
    expect(data.sessions).toMatchObject([{ id: single.id, method: 'saml' }])
  })
})
