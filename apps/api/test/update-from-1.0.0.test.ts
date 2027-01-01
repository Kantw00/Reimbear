import { expect, test } from 'vitest'
import { cellsOf } from './support/journey.ts'
import { updatedFrom } from './support/kept-version.ts'
import { transfersOf } from './support/payments.ts'

// Three companies as version 1.0.0 left them, in Switzerland, France and Germany, with all that it answered about them.
// test/fixtures/v1.0.0/SOURCE.md says how both were made. After the update they find every number as it was.

const { askedAgain, workOf } = updatedFrom('1.0.0', '0015_measured_trips.sql')

/** What the answers have since 1.1, by where they have it. Nothing else differs, and no answer lost a field. */
const NEW_FIELDS = [
  '/accounting-settings .body.distanceUnit',
  '/accounting-settings .body.taxMode',
  '/accounting-settings .body.timeZone',
  '/approvals .body.reports[].notChecked',
  '/bank-account .body.confirmed.national',
  '/bank-account .body.pending.national',
  '/bank-accounts/pending .body.accounts[].national',
  '/companies/current .body.distanceUnit',
  '/companies/current .body.taxMode',
  '/companies/current .body.timeZone',
  '/company-account .body.confirmed.national',
  '/expenses .body.expenses[].ask',
  '/expenses .body.expenses[].bookedOn',
  '/expenses .body.expenses[].city',
  '/expenses .body.expenses[].cityId',
  '/expenses .body.expenses[].departsOn',
  '/expenses .body.expenses[].distanceKm',
  '/expenses .body.expenses[].fromCity',
  '/expenses .body.expenses[].fromCityId',
  '/expenses .body.expenses[].meal',
  '/expenses .body.expenses[].nights',
  '/expenses .body.expenses[].people',
  '/expenses .body.expenses[].policy',
  '/expenses .body.expenses[].toCity',
  '/expenses .body.expenses[].toCityId',
  '/expenses .body.expenses[].travelsBy',
  '/expenses/{id} .body.ask',
  '/expenses/{id} .body.bookedOn',
  '/expenses/{id} .body.city',
  '/expenses/{id} .body.cityId',
  '/expenses/{id} .body.departsOn',
  '/expenses/{id} .body.distanceKm',
  '/expenses/{id} .body.fromCity',
  '/expenses/{id} .body.fromCityId',
  '/expenses/{id} .body.meal',
  '/expenses/{id} .body.nights',
  '/expenses/{id} .body.people',
  '/expenses/{id} .body.policy',
  '/expenses/{id} .body.toCity',
  '/expenses/{id} .body.toCityId',
  '/expenses/{id} .body.travelsBy',
  '/payments .body.batches[].hasApostrophes',
  '/payments .body.batches[].payments[].way',
  '/payments/ready .body.hasBankFile',
  '/payments/ready .body.people[].way',
  '/reports/{id} .body.expenses[].ask',
  '/reports/{id} .body.expenses[].bookedOn',
  '/reports/{id} .body.expenses[].city',
  '/reports/{id} .body.expenses[].cityId',
  '/reports/{id} .body.expenses[].departsOn',
  '/reports/{id} .body.expenses[].distanceKm',
  '/reports/{id} .body.expenses[].fromCity',
  '/reports/{id} .body.expenses[].fromCityId',
  '/reports/{id} .body.expenses[].meal',
  '/reports/{id} .body.expenses[].nights',
  '/reports/{id} .body.expenses[].people',
  '/reports/{id} .body.expenses[].policy',
  '/reports/{id} .body.expenses[].toCity',
  '/reports/{id} .body.expenses[].toCityId',
  '/reports/{id} .body.expenses[].travelsBy',
  '/review .body.expenses[].policy',
]

test.each(['CH', 'FR', 'DE'])(
  'a company in %s reads after the update what it read before',
  {
    timeout: 300_000,
  },
  async (company) => {
    const { answered, gained, differs } = await askedAgain(company)
    expect(answered).toBeGreaterThan(150)
    expect(differs).toEqual([])
    expect(gained).toEqual(NEW_FIELDS)
  },
)

// The draft is 10.81 at the standard rate. Its VAT is 10.81 x 8.1 / 108.1 = 0.81 in Switzerland, 10.81 x 10 / 110 = 0.98
// for a meal in France, and 10.81 x 19 / 119 = 1.73 in Germany.
test.each([
  ['CH', 'CHF', 'CH9300762011623852957', ['8.10', '10.00', '0.81']],
  ['FR', 'EUR', 'FR1420041010050500013M02606', ['10,00', '9,83', '0,98']],
  ['DE', 'EUR', 'DE02120300000000202051', ['19,00', '9,08', '1,73']],
] as const)(
  'and a company in %s goes on where it was, to the bank file',
  {
    timeout: 120_000,
  },
  async (country, currency, iban, [rate, net, vat]) => {
    const { person, reportOf, exportDraft, pay, closePayments } = await workOf(country)
    // The numbers go on after the three exports of before, which had eight entries.
    const { made, file } = await exportDraft()
    expect(made).toMatchObject({ number: 4, firstEntry: 9, lastEntry: 9 })
    const text = new TextDecoder(country === 'CH' ? 'utf-8' : 'windows-1252').decode(file)
    const total = country === 'CH' ? '10.81' : '10,81'
    expect(cellsOf(text, ['VAT rate', 'Debit', 'Credit', 'Currency'])).toEqual([
      [rate, net, '', currency],
      [rate, vat, '', currency],
      ['', '', total, currency],
    ])

    // One report that was exported before the update, of 33.00, and this one: 43.81.
    const xml = await pay('Exported', 'Draft')
    expect(transfersOf(xml)).toMatchObject([{ iban, amount: '43.81' }])
    expect(xml).toContain(`<InstdAmt Ccy="${currency}">43.81</InstdAmt>`)
    // The payment that was prepared before the update is closed like any other.
    expect(await closePayments()).toBe(2)
    for (const title of ['Draft', 'Exported', 'Prepared']) expect((await reportOf(title)).state).toBe('reimbursed')
    expect(await person('Ada').must('GET', '/audit-events/check')).toEqual({ ok: true })
  },
)
