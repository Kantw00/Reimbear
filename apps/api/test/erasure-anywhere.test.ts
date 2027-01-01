import { isCountry } from '@reimbear/core'
import type { NationalAccount } from '@reimbear/payments'
import { expect, test } from 'vitest'
import { cleanupTask } from '../src/auth/cleanup.ts'
import { businessTasks } from '../src/business/register.ts'
import { journeyIn, PASSWORD, type Place } from './support/journey.ts'
import { newSwissIban } from './support/payments.ts'
import { ageCompany } from './support/privacy.ts'
import { rawRows } from './support/rows.ts'

// Nothing that a company has to keep is erased while it has no period, whoever asks and however. With one, a company
// without rules of ours erases what the others erase.

const NAIROBI: Place = { country: 'KE', currency: 'KES', timeZone: 'Africa/Nairobi', locale: 'en' }
const SAN_FRANCISCO: Place = { country: 'US', currency: 'USD', timeZone: 'America/Los_Angeles', locale: 'en' }
const ZURICH: Place = { country: 'CH', currency: 'CHF', timeZone: 'Europe/Zurich', locale: 'en' }

const national = (country: string, accountNumber: string): { national: NationalAccount } => ({
  national: { country, accountNumber, bankCode: '021000021', branchCode: '', bankName: 'First Bank' },
})

/** All that was sent or paid, and what nobody ever sent, with the person who has both gone for sixty years. */
async function longAgo(place: Place) {
  const company = await journeyIn(place)
  const { superDb, companyId, olga, ada, alan, marc, spend, drive, approved } = company
  const hasRules = isCountry(place.country)
  const account = (number: string) => (hasRules ? { iban: newSwissIban() } : national(place.country, number))
  const buy = (merchant: string, amount: number) =>
    spend({ merchant, amount, ...(hasRules ? { lines: [{ vatRate: 0, gross: amount }] } : { taxes: [] }) })
  await company.setUpBooks()
  if (!hasRules) {
    await alan.must('PUT', '/mileage/rates', { vehicleKind: 'car', fromDay: company.today(), perKm: '0.5' })
  }
  await company.payFrom(account('900100200'))
  await company.payOlgaTo(account('00123456789'))

  const paid = await approved(await buy('Paid', 4_650), await drive({ from: 'Here', to: 'There', metres: 12_000 }))
  await company.reviewed(paid)
  await company.exported(paid)
  await company.paid([paid])
  // Sent, and taken back: one is deleted by its owner, and of one the photo is replaced.
  const [deleted, replaced] = [await buy('Deleted', 1_000), await buy('Replaced', 2_000)]
  const back = await approved(deleted, replaced)
  const returned = { ...(await company.versionOf(alan, back)), reason: 'Which ones?' }
  await alan.must('POST', `/review/${back}/return`, returned)
  await olga.must('DELETE', `/expenses/${deleted.id}`)
  const { version } = await olga.must('GET', `/expenses/${replaced.id}`)
  await olga.must('PATCH', `/expenses/${replaced.id}`, { version, receiptId: null })
  await olga.must('POST', `/reports/${back}/submit`, { ...(await company.versionOf(olga, back)), explanations: [] })
  await marc.must('POST', `/approvals/${back}/approve`, await company.versionOf(marc, back))
  await company.reviewed(back)
  // The account that was paid to gives way to another one.
  await company.payOlgaTo(account('00987654321'))
  // Never sent.
  await buy('Unsent', 3_000)

  const { members } = await ada.must('GET', '/members')
  const { id: membership } = members.find((one: { userId: string }) => one.userId === olga.id)
  await ada.must('DELETE', `/members/${membership}`)
  await ageCompany(superDb, companyId, 60)
  return company
}
type Company = Awaited<ReturnType<typeof longAgo>>

const TABLES = [
  ...['report', 'report_submission', 'report_step', 'approval', 'expense', 'expense_line', 'expense_tax'],
  ...['mileage_trip', 'receipt', 'export', 'export_item', 'payment_batch', 'payment', 'payment_item'],
  ...['bank_account', 'vehicle', 'file_removal'],
]
/** Every row of what a company keeps, as the database holds it. */
async function everything({ superDb }: Company): Promise<Record<string, unknown[]>> {
  const tables: Record<string, unknown[]> = {}
  for (const table of TABLES) tables[table] = await rawRows(superDb, `app.${table}`)
  return tables
}

const erase = ({ ada }: Company, what: object) => ada.send('POST', '/privacy/erase', { ...what, password: PASSWORD })
const NOTHING = { reports: 0, expenses: 0, receipts: 0, more: false }

test.each([
  ['Nairobi', NAIROBI],
  ['San Francisco', SAN_FRANCISCO],
])(
  'a company in %s erases nothing that was sent, by no way, until it has a period',
  {
    timeout: 90_000,
  },
  async (_, place) => {
    const company = await longAgo(place)
    const { ada, alan, olga, server } = company
    const before = await everything(company)
    expect(before.receipt).toHaveLength(4)

    // The list proposes only what the person who left never sent.
    const nobodyKeeps = { userId: olga.id, reports: 0, expenses: 1, receipts: 1, erasable: true }
    expect(await ada.must('GET', '/privacy/retention')).toMatchObject({
      ...{ retentionYears: null, reports: 0, others: 0, dueSince: null },
      leavers: [nobodyKeeps],
    })
    // The button, with what the page shows and with what somebody makes up.
    expect(await erase(company, { reports: 0, others: 0 })).toEqual({ status: 200, body: NOTHING })
    expect(await erase(company, { reports: 2, others: 1 })).toEqual({
      status: 409,
      body: { code: 'CHANGED_MEANWHILE' },
    })
    // What the server does by itself.
    for (const { run } of [cleanupTask(server.deps, server.app.log), ...businessTasks(server.deps)]) {
      await run()
    }
    expect(await everything(company)).toEqual(before)

    // The erasure of the person takes what was never sent. She is still owed a report, so her accounts stay too.
    expect(await erase(company, { userId: olga.id })).toEqual({
      ...{ status: 200, body: { ...NOTHING, expenses: 1, receipts: 1 } },
    })
    const after = await everything(company)
    const isSent = (row: unknown) => (row as { locked_at: unknown }).locked_at !== null
    expect(after.expense).toEqual(before.expense?.filter(isSent))
    expect(after.receipt).toEqual(before.receipt?.filter(isSent))
    for (const table of TABLES) {
      if (['expense', 'receipt', 'expense_line', 'file_removal'].includes(table)) continue
      expect(after[table], table).toEqual(before[table])
    }
    expect((await ada.must('GET', '/privacy/retention')).leavers).toMatchObject([{ erasable: false }])
    // A second time there is nothing left to take.
    expect(await erase(company, { userId: olga.id })).toEqual({ status: 200, body: NOTHING })
    expect((await alan.must('GET', '/review?state=reimbursed')).expenses).toMatchObject([{}, {}])
  },
)

test('with a period it erases what a company in Zurich erases', { timeout: 90_000 }, async () => {
  const seen = []
  for (const place of [ZURICH, NAIROBI]) {
    const company = await longAgo(place)
    const { ada, olga } = company
    if (!isCountry(place.country)) await ada.must('PATCH', '/accounting-settings', { retentionYears: 10 })
    await erase(company, { userId: olga.id })
    const { retentionYears, reports, others, dueSince } = await ada.must('GET', '/privacy/retention')
    const erased = await erase(company, { reports, others })
    const { report, expense, receipt, mileage_trip, bank_account, vehicle } = await everything(company)
    const left = await ada.must('GET', '/privacy/retention')
    seen.push({
      ...{ retentionYears, reports, others, dueSince, erased, left: { reports: left.reports, others: left.others } },
      titles: report?.map((row) => (row as { title: string }).title),
      merchants: expense?.map((row) => (row as { merchant: string | null }).merchant),
      receipts: receipt?.length,
      places: mileage_trip?.map((row) => (row as { from_place: string }).from_place),
      accounts: bank_account?.map((row) => (row as { iban_end: string }).iban_end === '----').toSorted(),
      vehicles: vehicle?.map((row) => (row as { name: string }).name),
    })
  }
  const [zurich, nairobi] = seen
  const year = Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich' }).format(new Date()).slice(0, 4))
  expect(zurich).toMatchObject({
    ...{
      retentionYears: 10,
      reports: 2,
      dueSince: `${year - 60 + 11}-01-01`,
      receipts: 0,
      left: { reports: 0, others: 0 },
    },
    ...{ titles: ['-', '-'], merchants: [null, null, null, null], places: ['-'], vehicles: ['-'] },
  })
  expect(nairobi).toEqual(zurich)
})
