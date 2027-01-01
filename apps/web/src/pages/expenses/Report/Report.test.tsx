import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { ABOVE_IN_ZURICH } from '../../../../test/acme-policy.ts'
import { json } from '../../../../test/api-mock.ts'
import { axeViolations } from '../../../../test/axe.ts'
import { renderApp } from '../../../../test/render-app.tsx'
import { i18n } from '../../../i18n/index.ts'
import type { WholeReport } from './reportData.ts'
import {
  APPROVAL,
  APPROVED,
  CREATED,
  comment,
  expenseOf,
  finding,
  JONAS,
  LUC,
  MEALS,
  MIA,
  NORDWIND,
  openApi,
  osaka,
  REPORT,
  reportOf,
  SENT,
  sentOf,
  singleOf,
  step,
  trip,
} from './testReport.ts'

// The rest of the app asks the API for things of its own.
vi.mock('../../../app/slots/Bell.tsx', () => ({ Bell: () => null }))
vi.mock('../MyExpenses/MyExpenses.tsx', () => ({ MyExpenses: () => null }))

// The days of the samples are of this year.
beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-20T12:00:00Z') }))
afterEach(() => void vi.useRealTimers())

const PATH = `/api/reports/${REPORT}`

async function open(title = 'Zurich client visit') {
  const app = renderApp(`/reports/${REPORT}`)
  await screen.findByRole('heading', { level: 1, name: title })
  return { ...app, user: userEvent.setup(), main: screen.getByRole('main') }
}

const line = (name: string) => {
  const list = screen.getByRole('list', { name: 'Expenses of this report' })
  const found = within(list).getByRole('button', { name }).closest('li')
  if (!found) throw new Error(`There is no line ${name}`)
  return found
}
const bodyOf = (calls: { key: string; body: unknown }[], key: string) =>
  calls.findLast((call) => call.key === key)?.body

describe('a report', () => {
  test('has one line for each expense, its total by currency, and can be sent', async () => {
    openApi(reportOf({ expenses: [expenseOf(), osaka(), trip()] }))
    const { main } = await open()
    expect(document.title).toBe('Zurich client visit – Reimbear')
    expect(main).toHaveTextContent(/Luc Morel, 3–4 March 2026, no\. 12/)
    expect(line('Gasthaus Krone')).toHaveTextContent(/3 March, Meals.*CHF.62\.50/)
    expect(line('Aoi Akari')).toHaveTextContent(/JPY.4,180.*CHF.22\.15/)
    expect(line('Zurich – Winterthur')).toHaveTextContent(/CHF.36\.00/)
    const side = screen.getByRole('complementary', { name: 'Total and next step' })
    expect(side).toHaveTextContent(/You get back.*CHF.120\.65/)
    expect(side).toHaveTextContent(/Paid in JPY.*JPY.4,180.*CHF.22\.15/)
    expect(screen.getByRole('button', { name: 'Send report' })).toBeEnabled()
    expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  })

  test('says beside each expense what is missing, and waits for it', async () => {
    openApi(
      reportOf({
        expenses: [
          expenseOf({ missing: ['categoryId', 'attendees'], categoryId: null }),
          osaka({ findings: [finding('receipt-required', { level: 'block' })] }),
        ],
      }),
    )
    await open()
    expect(line('Gasthaus Krone')).toHaveTextContent('No category')
    expect(line('Aoi Akari')).toHaveTextContent('Receipt missing')
    const send = screen.getByRole('button', { name: 'Send report' })
    expect(send).toBeDisabled()
    expect(send).toHaveAccessibleDescription('Complete or correct what is marked. Then send the report.')
  })

  test('without an expense says so, and cannot be sent', async () => {
    openApi(reportOf({ expenses: [], actions: ['edit', 'delete', 'comment'] }))
    const { main } = await open()
    expect(main).toHaveTextContent('There is no expense in this report yet.')
    expect(main).toHaveTextContent('Add at least one expense. Then send the report.')
    expect(screen.queryByRole('button', { name: 'Send report' })).not.toBeInTheDocument()
  })

  test('is sent once, and the page then says who has it', async () => {
    const report = reportOf()
    const { calls } = openApi([report, sentOf(report)], {
      [`POST ${PATH}/submit`]: () => json({ total: 8465, changedAmounts: [], version: 5 }),
    })
    const { user, main } = await open()
    await user.click(screen.getByRole('button', { name: 'Send report' }))
    await waitFor(() => expect(main).toHaveTextContent('Sent to Mia Keller.'))
    expect(bodyOf(calls, `POST ${PATH}/submit`)).toEqual({ version: 4, explanations: [] })
    expect(screen.queryByRole('button', { name: /^Send (report|again)$/ })).not.toBeInTheDocument()
    expect(screen.getAllByText('Report sent')).not.toHaveLength(0)
    expect(document.activeElement).toHaveTextContent('Sent to Mia Keller.')
  })

  test('names the amounts that changed when it was sent', async () => {
    const report = reportOf({ expenses: [expenseOf(), osaka({ companyAmount: null })] })
    openApi([report, sentOf(reportOf())], {
      [`POST ${PATH}/submit`]: () =>
        json({
          total: 8480,
          version: 5,
          changedAmounts: [
            { expenseId: expenseOf().id, from: 6250, to: 6265 },
            { expenseId: osaka().id, from: null, to: 2215 },
          ],
        }),
    })
    const { user } = await open()
    await user.click(screen.getByRole('button', { name: 'Send report' }))
    const title = await screen.findByText('Some amounts changed when this was sent')
    const notice = title.closest('[role=alert]')
    expect(notice).toHaveTextContent(/Gasthaus Krone: CHF.62\.65 instead of CHF.62\.50/)
    expect(notice).toHaveTextContent(/Aoi Akari: CHF.22\.15, which had no rate before/)
  })

  test('asks for an explanation where a rule warns, and sends it', async () => {
    const report = reportOf({
      expenses: [
        expenseOf({ findings: [finding('limit'), finding('typed-by-hand')] }),
        osaka({ findings: [finding('duplicate'), finding('duplicate')] }),
      ],
    })
    const { calls } = openApi([report, sentOf(report)], {
      [`POST ${PATH}/submit`]: () => json({ total: 8465, changedAmounts: [], version: 5 }),
    })
    const { user } = await open()
    expect(line('Gasthaus Krone')).toHaveTextContent('Above the limit+1')
    await user.click(screen.getByRole('button', { name: 'Send report' }))
    const dialog = screen.getByRole('dialog', { name: 'Explain before you send' })
    // One for each rule and expense: the flag of a reading asks nothing.
    expect(within(dialog).getAllByRole('textbox')).toHaveLength(2)
    expect(await axeViolations(dialog)).toEqual([])
    await user.type(
      within(dialog).getByRole('textbox', { name: /Gasthaus Krone: Above the limit/ }),
      'Our client chose the place.',
    )
    await user.click(within(dialog).getByRole('button', { name: 'Send report' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(bodyOf(calls, `POST ${PATH}/submit`)).toEqual({
      version: 4,
      explanations: [{ expenseId: expenseOf().id, kind: 'limit', text: 'Our client chose the place.' }],
    })
  })

  test.each([
    [
      { code: 'UNCONFIRMED_FIELDS', expenses: [{ id: osaka().id, fields: ['date', 'total'] }] },
      'Aoi Akari: date, amount',
    ],
    [{ code: 'EXPENSES_INCOMPLETE', expenses: [{ id: osaka().id, missing: ['lines'] }] }, 'Aoi Akari: No VAT'],
    [
      { code: 'RULE_BLOCKS', findings: [{ expenseId: expenseOf().id, ...finding('limit', { level: 'block' }) }] },
      'Gasthaus Krone: Above the limit',
    ],
  ])('that is refused says what stands in the way, by expense', async (answer, words) => {
    openApi(reportOf(), { [`POST ${PATH}/submit`]: () => json(answer, 422) })
    const { user } = await open()
    await user.click(screen.getByRole('button', { name: 'Send report' }))
    const title = await screen.findByText('The report was not sent')
    expect(title.closest('[role=alert]')).toHaveTextContent(words)
    expect(screen.getByRole('button', { name: 'Send report' })).toBeEnabled()
  })

  test('whose answer was lost on the way was sent, and says nothing else', async () => {
    const report = reportOf()
    openApi([report, sentOf(report)], { [`POST ${PATH}/submit`]: () => Response.error() })
    const { user, main } = await open()
    await user.click(screen.getByRole('button', { name: 'Send report' }))
    await waitFor(() => expect(main).toHaveTextContent('Sent to Mia Keller.'))
    expect(screen.queryByText('The report was not sent')).not.toBeInTheDocument()
  })

  test('above a limit of the policy asks why, with the figures', async () => {
    const hotel = expenseOf({ merchant: 'Hotel Seeblick', city: 'Zurich', nights: 1, findings: [ABOVE_IN_ZURICH] })
    const asked = { missing: ['nights' as const], allowed: [], above: null, category: null }
    const unchecked = {
      currency: 'CHF',
      amounts: [{ rule: 'hotels' as const, level: 'block' as const, ...asked }],
      booking: null,
    }
    const report = reportOf({ expenses: [hotel, osaka({ missing: ['nights'], policy: unchecked })] })
    openApi([report, reportOf({ expenses: [hotel] })], { [`POST ${PATH}/submit`]: () => json({}, 422) })
    const { user } = await open()
    expect(line('Hotel Seeblick')).toHaveTextContent(/Above the limit: CHF.38/)
    expect(line('Aoi Akari')).toHaveTextContent('How many nights?')
    await user.click(within(line('Hotel Seeblick')).getByRole('button', { name: 'Hotel Seeblick' }))
    const details = screen.getByRole('dialog', { name: 'Hotel Seeblick' })
    expect(details).toHaveTextContent(/It comes to CHF.258\.00, and the limit is CHF.220\.00 for a night in Zurich\./)
    expect(details).toHaveTextContent(/City\s*Zurich.*Nights\s*1/)
    expect(details).not.toHaveTextContent('Not checked')
    await user.keyboard('{Escape}')
    await user.click(within(line('Aoi Akari')).getByRole('button', { name: 'Aoi Akari' }))
    expect(screen.getByRole('dialog', { name: 'Aoi Akari' })).toHaveTextContent(
      'Not checked: the number of nights is missing',
    )
  })

  test.each([
    ['its owner', true],
    ['anybody else, where no rule asks', false],
  ])('shows the day of a booking to %s', async (_name, isOwn) => {
    const flight = expenseOf({ merchant: 'Nordair', bookedOn: '2026-01-02', departsOn: '2026-03-13' })
    const report = reportOf({ expenses: [flight] })
    openApi(isOwn ? report : { ...report, owner: { ...report.owner, userId: 'somebody-else' } })
    const { user } = await open()
    await user.click(screen.getByRole('button', { name: 'Nordair' }))
    const details = within(screen.getByRole('dialog', { name: 'Nordair' }))
    expect(details.getByText('Departure')).toBeInTheDocument()
    expect(details.queryAllByText('Booked on')).toHaveLength(isOwn ? 1 : 0)
  })

  test('with a reason to give for the policy sends it once', async () => {
    const report = reportOf({
      expenses: [expenseOf({ merchant: 'Hotel Seeblick', findings: [ABOVE_IN_ZURICH, ABOVE_IN_ZURICH] })],
    })
    const { calls } = openApi([report, sentOf(report)], {
      [`POST ${PATH}/submit`]: () => json({ total: 25_800, changedAmounts: [], version: 5 }),
    })
    const { user } = await open()
    await user.click(screen.getByRole('button', { name: 'Send report' }))
    const dialog = within(screen.getByRole('dialog', { name: 'Explain before you send' }))
    const field = dialog.getByRole('textbox', { name: /Hotel Seeblick: Above the limit/ })
    expect(field).toHaveAccessibleDescription(/CHF.38\.00 above the limit \(17%\)/)
    await user.type(field, 'Trade fair week.')
    await user.click(dialog.getByRole('button', { name: 'Send report' }))
    await waitFor(() =>
      expect(bodyOf(calls, `POST ${PATH}/submit`)).toEqual({
        version: 4,
        explanations: [{ expenseId: expenseOf().id, kind: 'policy-amount', text: 'Trade fair week.' }],
      }),
    )
  })

  test('proposes again what was said of a finding before it came back', async () => {
    const report = reportOf({
      round: 2,
      expenses: [
        expenseOf({ findings: [finding('limit', { explanation: 'Our client chose the place.' })] }),
        osaka({ findings: [finding('duplicate')] }),
      ],
      steps: [CREATED, SENT, step('ask-correction', 'draft', '2026-03-11', { by: MIA, reason: 'Which client?' })],
    })
    const { calls } = openApi([report, sentOf(report)], {
      [`POST ${PATH}/submit`]: () => json({ total: 8465, changedAmounts: [], version: 5 }),
    })
    const { user } = await open()
    await user.click(screen.getByRole('button', { name: 'Send again' }))
    const dialog = within(screen.getByRole('dialog', { name: 'Explain before you send' }))
    const field = dialog.getByRole('textbox', { name: /Gasthaus Krone: Above the limit/ })
    expect(field).toHaveValue('Our client chose the place.')
    expect(dialog.getByRole('textbox', { name: /Aoi Akari/ })).toHaveValue('')
    await user.type(field, ' It was Nordwind.')
    await user.click(dialog.getByRole('button', { name: 'Send again' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(bodyOf(calls, `POST ${PATH}/submit`)).toEqual({
      version: 4,
      explanations: [
        { expenseId: expenseOf().id, kind: 'limit', text: 'Our client chose the place. It was Nordwind.' },
      ],
    })
  })

  test('that is a draft names who gets it next, or says that nobody can', async () => {
    openApi(reportOf({ waitingFor: [MIA.name] }))
    const { main, unmount } = await open()
    expect(main).toHaveTextContent('Once you send it, it goes to Mia Keller.')
    expect(main).toHaveTextContent('next: Mia Keller')
    unmount()
    openApi(reportOf({ waitingFor: [] }))
    expect((await open()).main).toHaveTextContent('Nobody can approve it at the moment.')
  })

  test('whose withdrawal was lost on the way is withdrawn, and shows no error', async () => {
    const sent = sentOf(reportOf())
    const withdrawn = reportOf({
      round: 2,
      steps: [CREATED, SENT, step('withdraw', 'draft', '2026-03-11')],
      actions: ['edit', 'submit', 'comment'],
    })
    openApi([sent, withdrawn], { [`POST ${PATH}/withdraw`]: () => Response.error() })
    const { user } = await open()
    await user.click(screen.getByRole('button', { name: 'Withdraw report' }))
    expect(await screen.findByRole('button', { name: 'Send again' })).toBeEnabled()
    expect(screen.queryByText(/Something went wrong/)).not.toBeInTheDocument()
    expect(screen.getAllByText('Report withdrawn')).not.toHaveLength(0)
  })

  test('that is not withdrawn keeps the error until the page knows better', async () => {
    const sent = sentOf(reportOf())
    let isDown = false
    const withdrawn = reportOf({ round: 2, steps: [CREATED, SENT, step('withdraw', 'draft', '2026-03-11')] })
    let now: WholeReport = sent
    openApi(sent, {
      [`GET ${PATH}`]: () => (isDown ? Response.error() : json(now)),
      [`POST ${PATH}/withdraw`]: () => {
        isDown = true
        now = withdrawn
        return Response.error()
      },
    })
    const { user } = await open()
    await user.click(screen.getByRole('button', { name: 'Withdraw report' }))
    expect((await screen.findAllByText(/Something went wrong/)).length).toBeGreaterThan(0)
    isDown = false
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(screen.queryByText(/Something went wrong/)).not.toBeInTheDocument())
  })

  test('that somebody has just decided on cannot be withdrawn, and shows the decision', async () => {
    const sent = sentOf(reportOf())
    const approved = reportOf({
      state: 'approved',
      steps: [CREATED, SENT, APPROVED],
      approvals: [APPROVAL],
      actions: ['comment'],
      waitingFor: [JONAS.name],
    })
    openApi([sent, approved], { [`POST ${PATH}/withdraw`]: () => json({ code: 'ALREADY_DECIDED' }, 409) })
    const { user, main } = await open()
    await user.click(screen.getByRole('button', { name: 'Withdraw report' }))
    // The page has read it again by itself.
    expect(await screen.findByText(/Someone has already decided on this/)).toHaveTextContent(
      'You now see the decision.',
    )
    expect(main).not.toHaveTextContent(/load the page again/i)
    expect(main).toHaveTextContent('Mia Keller approved it.Accounting reviews it, then it is paid.')
    expect(screen.queryByRole('button', { name: 'Withdraw report' })).not.toBeInTheDocument()
  })

  test('is withdrawn, changed and sent again', async () => {
    const sent = sentOf(reportOf())
    const withdrawn = reportOf({
      round: 2,
      steps: [CREATED, SENT, step('withdraw', 'draft', '2026-03-11')],
      actions: ['edit', 'submit', 'comment'],
    })
    const { calls } = openApi([sent, withdrawn], { [`POST ${PATH}/withdraw`]: () => json({ version: 6 }) })
    const { user, main } = await open()
    await user.click(screen.getByRole('button', { name: 'Withdraw report' }))
    expect(await screen.findByRole('button', { name: 'Send again' })).toBeEnabled()
    expect(bodyOf(calls, `POST ${PATH}/withdraw`)).toEqual({ version: 5 })
    expect(main).toHaveTextContent('withdrawn 11 March')
  })

  test.each([
    ['refuse', MIA, 'Mia Keller refused this report'],
    ['ask-correction', MIA, 'Mia Keller asks for a correction of this report'],
    ['return', JONAS, 'Jonas Weber in accounting sent this report back'],
  ] as const)('that came back (%s) says who sent it back and why, before all the rest', async (action, by, title) => {
    const reason = 'Please add who was at the lunch.'
    openApi(
      reportOf({
        round: 2,
        steps: [CREATED, SENT, step(action, 'draft', '2026-03-11', { by, reason })],
        actions: ['edit', 'submit', 'comment'],
      }),
    )
    const { main } = await open()
    const alert = screen.getByText(title).closest('[role=alert]')
    expect(alert).toHaveTextContent(reason)
    expect(alert?.compareDocumentPosition(screen.getByRole('heading', { name: 'Expenses' }))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
    expect(main).toHaveTextContent('sent back 11 March')
    expect(main).toHaveTextContent('Correct what is asked, or answer in the comments. Then send it again.')
    expect(screen.getByRole('button', { name: 'Send again' })).toBeEnabled()
    expect(screen.queryByRole('button', { name: 'Delete report' })).not.toBeInTheDocument()
  })
})

const REVIEWED = step('review', 'reviewed', '2026-03-13', { by: JONAS })
const EXPORTED = step('export', 'exported', '2026-03-16', { by: JONAS })
const WAY = [CREATED, SENT, APPROVED, REVIEWED, EXPORTED, step('reimburse', 'reimbursed', '2026-03-18', { by: JONAS })]

test.each<[WholeReport['state'], string, string, string[]]>([
  ['submitted', 'Sent10 March', 'Sent to Mia Keller.Withdraw it if something has to change.', ['Withdraw']],
  ['approved', 'Approved12 March', 'Mia Keller approved it.Accounting reviews it, then it is paid.', []],
  ['reviewed', 'Reviewed13 March', 'Accounting reviewed it. It is exported to the accounts, then paid.', []],
  ['exported', 'Exported16 March', 'It is in the accounts. The payment comes next.', []],
  ['reimbursed', 'Reimbursed18 March', 'Reimbursed on 18 March. It can no longer be changed.', []],
])('a report and an expense on its own in the state %s say how far they are', async (state, now, next, buttons) => {
  const at = WAY.findIndex(({ to }) => to === state)
  const change: Partial<WholeReport> = {
    state,
    steps: WAY.slice(0, at + 1),
    approvals: at > 1 ? [APPROVAL] : [],
    waitingFor: state === 'submitted' ? [MIA.name] : [JONAS.name],
    actions: [...(state === 'submitted' ? (['withdraw'] as const) : []), ...(at < 5 ? (['comment'] as const) : [])],
  }
  for (const [report, title, thing] of [
    [reportOf(change), 'Zurich client visit', 'report'],
    [singleOf(change), 'Gasthaus Krone', 'expense'],
  ] as const) {
    openApi(report)
    const { main, unmount } = await open(title)
    const way = screen.getByRole('list', { name: `The way of this ${thing}` })
    expect(within(way).getByText(now.replace(/\d.*/, '')).closest('li')).toHaveAttribute('aria-current', 'step')
    expect(within(way).getAllByText(', done')).toHaveLength(at)
    expect(way).toHaveTextContent(now)
    expect(main).toHaveTextContent(next)
    for (const name of buttons) expect(screen.getByRole('button', { name: `${name} ${thing}` })).toBeEnabled()
    expect(screen.queryByRole('button', { name: /^Send( report| again)?$/ })).not.toBeInTheDocument()
    expect(screen.queryAllByRole('button', { name: 'Send comment' })).toHaveLength(at < 5 ? 1 : 0)
    if (thing === 'expense') expect(main).not.toHaveTextContent(/report/i)
    expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
    unmount()
  }
})

test('a second approval names both people, and nobody means that someone has to be chosen', async () => {
  const waiting = { ...sentOf(reportOf()), level: 2 as const, approvals: [APPROVAL], waitingFor: ['Elena Rossi'] }
  openApi([waiting, { ...waiting, waitingFor: [] }], { [`POST ${PATH}/withdraw`]: () => json({ code: 'X' }, 409) })
  const { main, user } = await open()
  expect(main).toHaveTextContent('Mia Keller approved it.It needs a second approval, from Elena Rossi.')
  await user.click(screen.getByRole('button', { name: 'Withdraw report' }))
  await waitFor(() => expect(main).toHaveTextContent('Nobody can approve it at the moment.'))
})

describe('an expense that was sent on its own', () => {
  test('shows its receipt and what it says, without a list, and is never called a report', async () => {
    openApi(sentOf(singleOf({ expenses: [osaka({ attendees: ['Aiko Mori'], comments: [comment('Who is Aiko?')] })] })))
    const { main } = await open('Aoi Akari')
    const facts = screen.getByRole('region', { name: 'Receipt and details' })
    expect(facts).toHaveTextContent('Merchant居酒屋 あおい灯り')
    expect(facts).toHaveTextContent('CountryJapan')
    expect(facts).toHaveTextContent(/PaidJPY.4,180/)
    expect(facts).toHaveTextContent('JPY 1 = CHF 0.0053, European Central Bank, 4 March')
    expect(facts).toHaveTextContent(/TaxesConsumption tax JPY.380 at 10%/)
    expect(facts).toHaveTextContent('WithAiko Mori')
    expect(await within(facts).findByText(/could not show this receipt/)).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Expenses of this report' })).not.toBeInTheDocument()
    expect(main).toHaveTextContent('Who is Aiko?')
    expect(main).toHaveTextContent('Luc Morel, 4 March 2026, sent on its own')
    expect(main).not.toHaveTextContent(/report/i)
  })

  const back = singleOf({
    round: 2,
    steps: [CREATED, SENT, step('ask-correction', 'draft', '2026-03-11', { by: MIA, reason: 'Which project?' })],
    actions: ['submit', 'comment'],
  })

  test('that came back is corrected in its form, or sent again', async () => {
    const { calls } = openApi([back, sentOf(back)], {
      [`POST ${PATH}/submit`]: () => json({ total: 6250, changedAmounts: [], version: 5 }),
    })
    const { user, main } = await open('Gasthaus Krone')
    expect(screen.getByText('Mia Keller asks for a correction of this expense')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Correct the expense' })).toBeEnabled()
    await user.click(screen.getByRole('button', { name: 'Send again' }))
    await waitFor(() => expect(main).toHaveTextContent('Sent to Mia Keller.'))
    expect(bodyOf(calls, `POST ${PATH}/submit`)).toEqual({ version: 4, explanations: [] })
    expect(screen.getAllByText('Expense sent')).not.toHaveLength(0)
  })

  test('that came back can be put in a draft report', async () => {
    const other = '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0e09'
    const listed = { ...reportOf({ id: other, title: 'Spring trips', version: 2 }), count: 1 }
    const { calls } = openApi(back, {
      'GET /api/reports': () => json({ reports: [listed, { ...back, count: 1 }], next: null, owed: {} }),
      [`PATCH /api/reports/${other}`]: () => json({ version: 3 }),
      [`GET /api/reports/${other}`]: () => json(reportOf({ id: other, title: 'Spring trips' })),
    })
    const { user, location } = await open('Gasthaus Krone')
    await user.click(screen.getByRole('button', { name: 'Put in a report' }))
    const choice = await screen.findByRole('combobox', { name: 'Report' })
    expect(
      within(choice)
        .getAllByRole('option')
        .map(({ textContent }) => textContent),
    ).toEqual(['A new report', 'Spring trips'])
    await user.selectOptions(choice, 'Spring trips')
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Put in a report' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Spring trips' })).toBeInTheDocument()
    expect(location()).toBe(`/reports/${other}`)
    expect(bodyOf(calls, `PATCH /api/reports/${other}`)).toEqual({ version: 2, add: [expenseOf().id] })
  })

  test('that came back can start a new report', async () => {
    const { calls } = openApi(back, {
      'GET /api/reports': () => json({ reports: [], next: null, owed: {} }),
      'POST /api/reports': () => json({ code: 'EXPENSE_IN_REPORT' }, 409),
    })
    const { user } = await open('Gasthaus Krone')
    await user.click(screen.getByRole('button', { name: 'Put in a report' }))
    const dialog = screen.getByRole('dialog')
    await user.type(await within(dialog).findByRole('textbox', { name: 'Name of the report' }), 'Basel{Enter}')
    expect(await within(dialog).findByText(/already in a report/)).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Put in a report' }))
    await waitFor(() => expect(calls.filter(({ key }) => key === 'POST /api/reports')).toHaveLength(2))
    // The second attempt is the same report.
    const [first, second] = calls.filter(({ key }) => key === 'POST /api/reports')
    expect(first?.body).toMatchObject({ title: 'Basel', expenseIds: [expenseOf().id] })
    expect(second?.body).toEqual(first?.body)
  })

  test('that was put elsewhere since says so', async () => {
    openApi(singleOf({ expenses: [], actions: ['comment'] }))
    await open('This expense is no longer here')
  })
})

test('a field that a person changed or typed says so, with what was read', async () => {
  const fields = [
    { field: 'amount', read: '26.50', sent: '62.50' },
    { field: 'spentOn', read: '2026-02-03', sent: '2026-03-03' },
    { field: 'taxes', read: '2.6% 0.26, 8.1% 1.20', sent: '8.1% 4.68' },
  ]
  const expense = expenseOf({
    findings: [
      finding('differs-from-reading', { detail: { fields } }),
      finding('typed-by-hand', { detail: { fields: [{ field: 'merchant', read: null, sent: 'Gasthaus Krone' }] } }),
      finding('doubted-by-reading', { detail: { fields: [{ field: 'country', read: 'CH', sent: 'CH' }] } }),
    ],
  })
  openApi(reportOf({ expenses: [expense] }))
  const { user } = await open()
  expect(line('Gasthaus Krone')).toHaveTextContent('Changed by hand+2')
  await user.click(within(line('Gasthaus Krone')).getByRole('button', { name: 'Gasthaus Krone' }))
  const dialog = screen.getByRole('dialog', { name: 'Gasthaus Krone' })
  const fact = (name: string) => within(dialog).getByText(name).closest('div')
  expect(fact('Paid')).toHaveTextContent(/CHF.62\.50Changed by handRead on the receipt: CHF.26\.50/)
  expect(fact('Date')).toHaveTextContent('3 MarchChanged by handRead on the receipt: 3 February')
  expect(fact('VAT')).toHaveTextContent(
    /CHF.4\.68 at 8\.1%Changed by handRead on the receipt: CHF.0\.26 at 2\.6%, CHF.1\.20 at 8\.1%/,
  )
  expect(fact('Merchant')).toHaveTextContent('Gasthaus KroneTyped by handNot read on the receipt')
  expect(fact('Country')).toHaveTextContent('SwitzerlandHard to read')
  expect(await axeViolations(dialog)).toEqual([])
})

test('a fact for the policy that was changed or taken out says so, with what was read', async () => {
  const fields = [
    { field: 'city' as const, read: 'Zurich', sent: 'Bern' },
    { field: 'nights' as const, read: '2', sent: '' },
    { field: 'departsOn' as const, read: '2026-02-03', sent: '2026-03-03' },
  ]
  const facts = { city: 'Bern', nights: null, departsOn: '2026-03-03' }
  openApi(
    reportOf({
      expenses: [expenseOf({ ...facts, findings: [finding('differs-from-reading', { detail: { fields } })] })],
    }),
  )
  const { user } = await open()
  await user.click(within(line('Gasthaus Krone')).getByRole('button', { name: 'Gasthaus Krone' }))
  const dialog = screen.getByRole('dialog', { name: 'Gasthaus Krone' })
  const fact = (name: string) => within(dialog).getByText(name).closest('div')
  expect(fact('City')).toHaveTextContent('BernChanged by handRead on the receipt: Zurich')
  expect(fact('Nights')).toHaveTextContent('left emptyChanged by handRead on the receipt: 2')
  expect(fact('Departure')).toHaveTextContent(/^Departure3 March.*Read on the receipt: 3 February/)
})

test('a trip whose distance was changed says both distances in kilometres', async () => {
  const fields = [{ field: 'distance' as const, read: '48000', sent: '61500' }]
  const drive = trip({
    trip: { vehicleId: 'v', from: 'Zurich', to: 'Winterthur', metres: 61_500, measured: null },
    findings: [finding('distance-changed', { detail: { fields } })],
  })
  openApi(reportOf({ expenses: [drive] }))
  const { user } = await open()
  expect(line('Zurich – Winterthur')).toHaveTextContent('Distance changed')
  await user.click(within(line('Zurich – Winterthur')).getByRole('button', { name: 'Zurich – Winterthur' }))
  const dialog = screen.getByRole('dialog', { name: 'Zurich – Winterthur' })
  expect(within(dialog).getByText('Distance').closest('div')).toHaveTextContent(
    /61\.5.kmDistance changedMeasured: 48.km$/,
  )
})

test('a trip in miles says both distances in miles', async () => {
  const fields = [{ field: 'distance' as const, read: '202600', sent: '209215' }]
  const way = { vehicleId: 'v', from: 'Albany', to: 'Buffalo', metres: 209_215, hundredthsOfMile: 13_000 }
  const drive = trip({
    trip: { ...way, measured: null },
    findings: [finding('distance-changed', { detail: { fields } })],
  })
  openApi(reportOf({ expenses: [drive] }))
  const { user } = await open()
  await user.click(within(line('Albany – Buffalo')).getByRole('button', { name: 'Albany – Buffalo' }))
  const dialog = screen.getByRole('dialog', { name: 'Albany – Buffalo' })
  expect(within(dialog).getByText('Distance').closest('div')).toHaveTextContent(
    /130.miDistance changedMeasured: 125\.89.mi$/,
  )
})

test('an expense that was deleted in its form leaves the focus to the line that took its place', async () => {
  const [first, second, third] = [expenseOf(), osaka(), trip()]
  openApi([
    reportOf({ expenses: [first, second, third] }),
    reportOf({ expenses: [first, third] }),
    reportOf({ expenses: [] }),
  ])
  const { router } = await open()
  const comeBack = async (deleted: string) => {
    await act(() => router.navigate('/'))
    await act(() => router.navigate(`/reports/${REPORT}`, { state: { deleted: [deleted] } }))
    await screen.findByRole('heading', { name: 'Expenses' })
  }
  await comeBack(second.id)
  expect(screen.getByRole('button', { name: 'Zurich – Winterthur' })).toHaveFocus()
  await comeBack(third.id)
  expect(screen.getByRole('heading', { name: 'Expenses' })).toHaveFocus()
})

test('what accounting changed stands with the value, with what was there before and who changed it', async () => {
  const TRAVEL = '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0d09'
  const change = { by: JONAS, at: '2026-03-13T10:00:00.000Z' }
  const lunch = expenseOf({
    categoryId: TRAVEL,
    lines: [{ vatRate: 260, gross: 6250, vat: 158 }],
    corrected: {
      categoryId: { from: MEALS, to: TRAVEL, ...change },
      projectId: { from: NORDWIND, to: null, ...change },
      lines: {
        from: [{ vatRate: 810, gross: 6250, vat: 468 }],
        to: [{ vatRate: 260, gross: 6250, vat: 158 }],
        ...change,
      },
    },
  })
  const answers = {
    'GET /api/categories': () =>
      json({
        categories: [
          { id: MEALS, name: 'Meals' },
          { id: TRAVEL, name: 'Travel' },
        ],
      }),
  }
  openApi(singleOf({ state: 'reviewed', expenses: [lunch], actions: ['comment'] }), answers)
  const { main, unmount } = await open('Gasthaus Krone')
  const factOf = (name: string) => within(main).getByText(name, { selector: 'dt' }).parentElement
  const told = 'Jonas Weber in accounting changed this on 13 March. Before: '
  await waitFor(() => expect(factOf('Category')).toHaveTextContent(`Travel${told}Meals`))
  expect(factOf('Project')).toHaveTextContent(`none${told}Nordwind`)
  expect(factOf('VAT')).toHaveTextContent(/CHF.1\.58 at 2\.6%Jonas Weber .* Before: CHF.4\.68 at 8\.1%/)
  expect(await axeViolations(main)).toEqual([])
  unmount()
  // In a report, the line says which expense it is.
  openApi(reportOf({ state: 'reviewed', expenses: [lunch, osaka()], actions: ['comment'] }), answers)
  await open()
  expect(line('Gasthaus Krone')).toHaveTextContent('Changed by accounting')
  expect(line('Aoi Akari')).not.toHaveTextContent('Changed by accounting')
})

describe('comments', () => {
  test('of an expense stand under its line, take new ones, and the conversation leads there', async () => {
    const about = { expenseId: osaka().id }
    const before = reportOf({ expenses: [expenseOf(), osaka({ comments: [comment('Who was there?', about)] })] })
    const after = reportOf({
      expenses: [expenseOf(), osaka({ comments: [comment('Who was there?', about), comment('Aiko.', about)] })],
    })
    const { calls } = openApi([before, after], { [`POST ${PATH}/comments`]: () => json(comment('Aiko.', about), 201) })
    const { user } = await open()
    const conversation = screen.getByRole('region', { name: 'Comments' })
    await user.click(within(conversation).getByRole('button', { name: 'Aoi Akari' }))
    expect(screen.getByRole('button', { name: 'Comments on Aoi Akari: 1' })).toHaveFocus()
    const thread = screen.getByRole('region', { name: 'Comments on Aoi Akari' })
    expect(line('Aoi Akari')).toContainElement(thread)
    const field = within(thread).getByRole('textbox', { name: 'Write about Aoi Akari' })
    await user.type(field, '  Aiko.  ')
    await user.click(within(thread).getByRole('button', { name: 'Send comment' }))
    expect(await within(thread).findByText('Aiko.')).toBeInTheDocument()
    expect(field).toHaveValue('')
    expect(bodyOf(calls, `POST ${PATH}/comments`)).toEqual({ id: expect.any(String), body: 'Aiko.', ...about })
    expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  })

  test('on the whole report are about no expense, and one that is refused is not lost', async () => {
    let isRefused = true
    const { calls } = openApi(reportOf({ comments: [comment('The hotel was fine.', { expenseId: MIA.userId })] }), {
      [`POST ${PATH}/comments`]: () =>
        isRefused ? json({ code: 'RATE_LIMITED', retryAfter: 60 }, 429) : json(comment('Two days.'), 201),
    })
    const { user, main } = await open()
    expect(main).toHaveTextContent('About an expense that is no longer here')
    const field = screen.getByRole('textbox', { name: 'Write about the whole report' })
    await user.type(field, 'Two days.')
    await user.click(screen.getByRole('button', { name: 'Send comment' }))
    await waitFor(() => expect(field).toBeInvalid())
    expect(field).toHaveValue('Two days.')
    isRefused = false
    await user.click(screen.getByRole('button', { name: 'Send comment' }))
    await waitFor(() => expect(field).toHaveValue(''))
    expect(bodyOf(calls, `POST ${PATH}/comments`)).toEqual({ id: expect.any(String), body: 'Two days.' })
  })

  test('whose answer was lost are not written twice, and are found once the page has read again', async () => {
    let isLost = true
    /** The server takes the comment, although its answer is lost. */
    let isKept = false
    let stored: WholeReport = reportOf()
    const sent: { id: string; body: string }[] = []
    openApi(reportOf(), {
      [`GET ${PATH}`]: () => json(stored),
      [`POST ${PATH}/comments`]: (body) => {
        const { id, body: text } = body as { id: string; body: string }
        sent.push({ id, body: text })
        if (isKept) stored = reportOf({ comments: [comment(text, { id, by: LUC })] })
        return isLost ? Response.error() : json(comment('x'), 200)
      },
    })
    const { user, main } = await open()
    const field = screen.getByRole('textbox', { name: 'Write about the whole report' })
    await user.type(field, 'Two days.')
    await user.click(screen.getByRole('button', { name: 'Send comment' }))
    await waitFor(() => expect(field).toBeInvalid())
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send comment' })).toBeEnabled())
    isLost = false
    await user.click(screen.getByRole('button', { name: 'Send comment' }))
    await waitFor(() => expect(field).toHaveValue(''))
    expect(sent).toHaveLength(2)
    expect(sent[1]).toEqual(sent[0])

    // The first try arrived, and the page sees it at once.
    isLost = true
    isKept = true
    await user.type(field, 'And two nights.')
    await user.click(screen.getByRole('button', { name: 'Send comment' }))
    await waitFor(() => expect(field).toHaveValue(''))
    expect(sent).toHaveLength(3)
    expect(sent[2]?.id).not.toBe(sent[0]?.id)
    expect(field).toBeValid()
    expect(within(main).getAllByText('And two nights.')).toHaveLength(1)
  })
})

describe('a draft', () => {
  test('takes expenses that are in no report', async () => {
    const loose = trip({ reportId: null })
    const { calls } = openApi([reportOf(), reportOf({ expenses: [expenseOf(), osaka(), trip()] })], {
      'GET /api/expenses': () => json({ expenses: [loose], next: null }),
      [`PATCH ${PATH}`]: () => json({ version: 5 }),
    })
    const { user } = await open()
    await user.click(screen.getByRole('button', { name: 'Add expenses' }))
    const dialog = screen.getByRole('dialog', { name: 'Add expenses' })
    await user.click(await within(dialog).findByRole('checkbox', { name: 'Zurich – Winterthur' }))
    expect(await axeViolations(dialog)).toEqual([])
    await user.click(within(dialog).getByRole('button', { name: 'Add to the report' }))
    await waitFor(() => expect(line('Zurich – Winterthur')).toBeInTheDocument())
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(bodyOf(calls, `PATCH ${PATH}`)).toEqual({ version: 4, add: [loose.id] })
  })

  test.each([
    ['New expense', '/expenses/new'],
    ['New trip', '/mileage/new'],
  ])('leads to one that is not entered yet: %s', async (name, address) => {
    openApi(reportOf(), {
      'GET /api/expenses': () => json({ expenses: [], next: null }),
      'GET /api/vehicles': () => json({ vehicles: [] }),
      'GET /api/mileage/options': () => json({ options: [], source: 'country', checked: false }),
    })
    const { user, location } = await open()
    await user.click(screen.getByRole('button', { name: 'Add expenses' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name }))
    expect(location()).toBe(`${address}?report=${reportOf().id}`)
  })

  test('lets an expense go, and says when it could not', async () => {
    let isRefused = true
    const { calls } = openApi([reportOf(), reportOf({ version: 5 }), reportOf({ expenses: [osaka()] })], {
      [`PATCH ${PATH}`]: () => (isRefused ? json({ code: 'CHANGED_MEANWHILE' }, 409) : json({ version: 6 })),
    })
    const { user } = await open()
    await user.click(within(line('Gasthaus Krone')).getByRole('button', { name: 'Gasthaus Krone' }))
    const dialog = screen.getByRole('dialog', { name: 'Gasthaus Krone' })
    const remove = within(dialog).getByRole('button', { name: 'Remove from report' })
    await user.click(remove)
    expect(await within(dialog).findByText(/changed since you opened it/)).toBeInTheDocument()
    isRefused = false
    await user.click(remove)
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.queryByRole('button', { name: 'Gasthaus Krone' })).not.toBeInTheDocument()
    expect(bodyOf(calls, `PATCH ${PATH}`)).toEqual({ version: 5, remove: [expenseOf().id] })
  })

  test('is renamed', async () => {
    const { calls } = openApi([reportOf(), reportOf({ title: 'Nordwind' })], {
      [`PATCH ${PATH}`]: () => json({ version: 5 }),
    })
    const { user } = await open()
    await user.click(screen.getByRole('button', { name: 'Rename' }))
    const field = screen.getByRole('textbox', { name: 'Name of the report' })
    await user.clear(field)
    await user.type(field, 'Nordwind{Enter}')
    expect(await screen.findByRole('heading', { level: 1, name: 'Nordwind' })).toBeInTheDocument()
    expect(bodyOf(calls, `PATCH ${PATH}`)).toEqual({ version: 4, title: 'Nordwind' })
  })

  test('is deleted after a question, and the person is home again', async () => {
    openApi(reportOf(), {
      [`DELETE ${PATH}`]: () => new Response(null, { status: 204 }),
    })
    const { user, location } = await open()
    await user.click(screen.getByRole('button', { name: 'Delete report' }))
    const dialog = screen.getByRole('dialog', { name: 'Delete this report?' })
    await user.click(within(dialog).getByRole('button', { name: 'Delete report' }))
    await waitFor(() => expect(location()).toBe('/'))
  })
})

describe('someone who decides', () => {
  const waiting = {
    ...sentOf(reportOf()),
    actions: ['approve', 'refuse', 'ask-correction', 'comment'] as WholeReport['actions'],
  }

  test('reads that it was sent back before, by whom and why, although it is on its way again', async () => {
    const reason = 'Who was at the lunch?'
    const steps = [
      ...[CREATED, SENT, step('ask-correction', 'draft', '2026-03-11', { by: MIA, reason })],
      ...[
        step('submit', 'submitted', '2026-03-12', { round: 2 }),
        step('withdraw', 'draft', '2026-03-13', { round: 2 }),
      ],
      step('submit', 'submitted', '2026-03-14', { round: 3 }),
    ]
    openApi({ ...waiting, round: 3, steps }, {}, JONAS)
    const { main, unmount } = await open()
    const told = screen.getByText('Mia Keller asks for a correction of this report').closest('[role="status"]')
    expect(told).toHaveTextContent(reason)
    expect(told).toHaveTextContent('That was on 11 March. It has been sent again since.')
    expect(await axeViolations(main)).toEqual([])
    unmount()
    // Its owner knows, and has corrected it.
    openApi({ ...waiting, round: 3, steps })
    expect((await open()).main).not.toHaveTextContent(reason)
  })

  test.each([
    ['approve', { state: 'approved', approvals: [APPROVAL] }],
    ['refuse', { state: 'draft', asSentInRound: 1, approvals: [{ ...APPROVAL, decision: 'refused' }] }],
  ] as const)('whose answer was lost on the way decided all the same, and sees no error (%s)', async (action, now) => {
    openApi(
      [waiting, { ...waiting, ...now, approvals: [...now.approvals], actions: [], waitingFor: [] }],
      { [`POST /api/approvals/${REPORT}/${action}`]: () => Response.error() },
      MIA,
    )
    const { user } = await open()
    await user.click(screen.getByRole('button', { name: action === 'approve' ? 'Approve' : 'Refuse' }))
    if (action === 'refuse') {
      const dialog = within(screen.getByRole('dialog'))
      await user.type(dialog.getByRole('textbox'), 'Who was there?')
      await user.click(dialog.getByRole('button', { name: 'Refuse' }))
    }
    expect((await screen.findAllByText(action === 'approve' ? 'Approved' : 'Refused')).length).toBeGreaterThan(0)
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.queryByText(/Something went wrong/)).not.toBeInTheDocument()
  })

  test('approves it here', async () => {
    const approved = { ...waiting, state: 'approved' as const, approvals: [APPROVAL], actions: [] }
    const { calls } = openApi(
      [waiting, approved],
      {
        [`POST /api/approvals/${REPORT}/approve`]: () => json({ id: REPORT, state: 'approved', level: 1, version: 6 }),
      },
      MIA,
    )
    const { user, main } = await open()
    // What is Luc's is not said to be hers.
    expect(main).not.toHaveTextContent('You get back')
    await user.click(screen.getByRole('button', { name: 'Approve' }))
    await waitFor(() => expect(main).toHaveTextContent('Mia Keller approved it.'))
    expect(bodyOf(calls, `POST /api/approvals/${REPORT}/approve`)).toEqual({ version: 5 })
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument()
  })

  test.each([
    ['Refuse', 'refuse'],
    ['Ask for a correction', 'ask-correction'],
  ])('gives it back with a reason (%s)', async (name, action) => {
    const back = {
      ...sentOf(reportOf()),
      state: 'draft' as const,
      asSentInRound: 1,
      actions: [],
      waitingFor: [],
    }
    const { calls } = openApi(
      [waiting, back],
      { [`POST /api/approvals/${REPORT}/${action}`]: () => json({ id: REPORT, state: 'draft', level: 1, version: 6 }) },
      MIA,
    )
    const { user } = await open()
    await user.click(screen.getByRole('button', { name }))
    const dialog = screen.getByRole('dialog', { name })
    await user.click(within(dialog).getByRole('button', { name }))
    expect(within(dialog).getByRole('textbox', { name: 'What is wrong?' })).toBeInvalid()
    await user.type(within(dialog).getByRole('textbox'), 'Who was there?')
    await user.click(within(dialog).getByRole('button', { name }))
    // From then on she sees what was sent to her, not what Luc is changing.
    expect(await screen.findByText('You see what was sent on 10 March')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(bodyOf(calls, `POST /api/approvals/${REPORT}/${action}`)).toEqual({ version: 5, reason: 'Who was there?' })
    expect(screen.queryByRole('button', { name: 'Send comment' })).not.toBeInTheDocument()
  })

  const ELENA = { userId: '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0c06', name: 'Elena Rossi' }
  const SECOND = step('approve', 'submitted', '2026-03-12', { by: MIA })

  test.each<[string, WholeReport['steps'], string, string]>([
    [
      'accounting returned it',
      [APPROVED, step('return', 'draft', '2026-03-13', { by: JONAS, reason: 'Wrong category for the lunch' })],
      'Jonas Weber in accounting sent this report back',
      'Wrong category for the lunch',
    ],
    [
      'the second approver refused it',
      [SECOND, step('refuse', 'draft', '2026-03-13', { by: ELENA, reason: 'Too expensive.' })],
      'Elena Rossi refused this report',
      'Too expensive.',
    ],
    [
      'the second approver asked for a correction',
      [SECOND, step('ask-correction', 'draft', '2026-03-13', { by: ELENA, reason: 'Which client?' })],
      'Elena Rossi asks for a correction of this report',
      'Which client?',
    ],
    [
      'she refused it herself',
      [step('refuse', 'draft', '2026-03-13', { by: MIA, reason: 'Who was there?' })],
      'Mia Keller refused this report',
      'Who was there?',
    ],
  ])('is told who sent it back and why, before what she sees (%s)', async (_, steps, who, reason) => {
    openApi(
      reportOf({ steps: [CREATED, SENT, ...steps], approvals: [APPROVAL], asSentInRound: 1, actions: [] }),
      {},
      MIA,
    )
    const { main } = await open()
    const told = screen.getByText(who).closest('[role="status"]')
    expect(told).toHaveTextContent(reason)
    const text = main.textContent ?? ''
    expect(text.indexOf(reason)).toBeLessThan(text.indexOf('You see what was sent on 10 March'))
    expect(main).toHaveTextContent('Luc Morel has it back')
    expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  })

  test('is not told that somebody sent it back when its owner withdrew it', async () => {
    const steps = [CREATED, SENT, SECOND, step('withdraw', 'draft', '2026-03-13')]
    openApi(reportOf({ steps, approvals: [APPROVAL], asSentInRound: 1, actions: [] }), {}, MIA)
    const { main } = await open()
    expect(main).toHaveTextContent('You see what was sent on 10 March')
    expect(main).not.toHaveTextContent(/refused|asks for a correction|sent this report back/)
  })

  test.each<[WholeReport['actions'], string, string]>([
    [['correct', 'return', 'review'], 'Go to Review', '/review'],
    [['reverse', 'export'], 'Go to Exports', '/exports'],
    [['reverse', 'reimburse'], 'Go to Payments', '/payments'],
    [['reverse'], 'Go to Review', '/review'],
  ])('in accounting finds the page where that is done (%s)', async (actions, name, to) => {
    openApi(reportOf({ state: 'exported', steps: WAY.slice(0, 5), actions }), {}, JONAS)
    const { user, location } = await open()
    await user.click(screen.getByRole('button', { name }))
    expect(location()).toBe(to)
  })
})

const lastStep = () =>
  within(screen.getByRole('list', { name: /^The way of this/ }))
    .getAllByRole('listitem')
    .at(-1)

test.each<[WholeReport['state'], string]>([
  ['reviewed', 'It is exported to the accounts, then the amount is deducted from the next payment.'],
  ['exported', 'It is in the accounts. The amount is deducted from the next payment.'],
  ['reimbursed', 'The amount was deducted on 18 March. This entry can no longer be changed.'],
])('a reversing entry says what it takes back, and why, and promises no payment (%s)', async (state, next) => {
  const original = '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0e08'
  const steps = [step('reverse', 'reviewed', '2026-03-14', { by: JONAS, reason: 'Paid twice.' }), ...WAY.slice(4)]
  const isPaid = state === 'reimbursed'
  openApi(
    reportOf({
      state,
      reversesId: original,
      expenses: [expenseOf({ kind: 'reversal', amount: -6250, companyAmount: -6250, receiptId: null })],
      steps: steps.slice(0, steps.findIndex(({ to }) => to === state) + 1),
      waitingFor: isPaid ? [] : [JONAS.name],
      actions: ['comment'],
    }),
  )
  const { main } = await open()
  expect(screen.getByRole('link', { name: 'See what was taken back' })).toHaveAttribute('href', `/reports/${original}`)
  expect(main).toHaveTextContent('Paid twice.')
  expect(main).toHaveTextContent(next)
  expect(main).not.toHaveTextContent(/You g[eo]t back|The payment comes next|then paid|Reimbursed/)
  // It was never a draft, sent or approved, and nobody is reimbursed by it.
  const way = within(screen.getByRole('list', { name: 'The way of this reversing entry' })).getAllByRole('listitem')
  expect(way.map(({ textContent }) => textContent?.match(/^(Reviewed|Exported|Deducted)/)?.[0])).toEqual([
    'Reviewed',
    'Exported',
    'Deducted',
  ])
  const note = { reviewed: '', exported: 'next: Jonas Weber', reimbursed: '18 March' }[state as string]
  expect(lastStep()?.textContent).toBe(`Deducted${note}`)
  expect(main).toHaveTextContent(/so CHF.62\.50 is deducted from what is paid/)
  expect(screen.getByRole('complementary')).toHaveTextContent(/^DeductedCHF.62\.50/)
})

describe('what accounting took back', () => {
  const reversal = '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0e09'
  const reversedBy = { id: reversal, reason: 'Paid twice.', at: '2026-03-19T10:00:00.000Z' }
  const taken = step('reverse', 'reviewed', '2026-03-19', { by: JONAS, reason: 'Paid twice.' })

  test.each<[WholeReport['state'], string]>([
    ['reviewed', 'Accounting took it back. In the end, nothing is paid for it.'],
    ['exported', 'Accounting took it back. In the end, nothing is paid for it.'],
    ['reimbursed', 'Reimbursed on 18 March. Accounting took it back, so the amount is deducted again.'],
  ])('no longer promises the money, and leads to the reversing entry (%s)', async (state, next) => {
    const way = WAY.slice(0, WAY.findIndex(({ to }) => to === state) + 1)
    const change: Partial<WholeReport> = { state, steps: [...way, { ...taken, to: state }], reversedBy, actions: [] }
    for (const [report, title, thing, amount] of [
      [reportOf(change), 'Zurich client visit', 'report', /deducts CHF.84\.65 from/],
      [singleOf(change), 'Gasthaus Krone', 'expense', /deducts CHF.62\.50 from/],
    ] as const) {
      openApi(report)
      const { main, unmount } = await open(title)
      const told = screen.getByText(`Accounting took back this ${thing} on 19 March`).closest('[role="status"]')
      expect(told).toHaveTextContent('Paid twice.')
      expect(told).toHaveTextContent(amount)
      expect(screen.getByRole('link', { name: 'See the reversing entry' })).toHaveAttribute(
        'href',
        `/reports/${reversal}`,
      )
      expect(main).toHaveTextContent(next)
      expect(main).not.toHaveTextContent(/You g[eo]t back|The payment comes next|then paid/)
      // What was paid stays so. Before that, no payment is to come.
      expect(lastStep()).toHaveTextContent(state === 'reimbursed' ? /^Reimbursed18 March$/ : /^Settled/)
      if (state !== 'reimbursed') expect(main).not.toHaveTextContent('Reimbursed')
      if (thing === 'expense') expect(main).not.toHaveTextContent(/report/i)
      expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
      unmount()
    }
  })

  test('is told without a link to whoever may not open the reversing entry', async () => {
    const change = { state: 'exported' as const, steps: [...WAY.slice(0, 5), { ...taken, to: 'exported' as const }] }
    openApi(reportOf({ ...change, reversedBy: { ...reversedBy, id: null }, actions: [] }), {}, MIA)
    const { main } = await open()
    expect(main).toHaveTextContent('Accounting took back this report on 19 March')
    expect(main).toHaveTextContent('Paid twice.')
    expect(screen.queryByRole('link', { name: 'See the reversing entry' })).not.toBeInTheDocument()
  })
})

test('what is not there, or not for this person, says so and leads home', async () => {
  openApi(reportOf(), { [`GET ${PATH}`]: () => json({ code: 'NOT_FOUND' }, 404) })
  const { main } = await open('There is nothing to show here')
  expect(main).toHaveTextContent('This no longer exists, or you do not have access to it.')
  expect(screen.getByRole('button', { name: 'Go to the home page' })).toBeEnabled()
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
})

test('a report that does not come can be asked for again', async () => {
  let isDown = true
  openApi(reportOf(), { [`GET ${PATH}`]: () => (isDown ? json({ code: 'UNKNOWN' }, 500) : json(reportOf())) })
  const { user } = await open('There is nothing to show here')
  isDown = false
  await user.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByRole('heading', { level: 1, name: 'Zurich client visit' })).toBeInTheDocument()
})

test.each([
  ['fr', 'Envoyer', 'Envoyée à Mia Keller.', /note de frais/i],
  ['de', 'Senden', 'Gesendet an Mia Keller.', /Spesenabrechnung/i],
  ['it', 'Inviare', 'Inviata a Mia Keller.', /nota spese/i],
] as const)('in %s an expense is sent and never called a report', async (language, send, sent, report) => {
  const draft = singleOf({ steps: [CREATED], actions: ['submit', 'comment'] })
  const { calls } = openApi([draft, sentOf(draft)], {
    [`POST ${PATH}/submit`]: () => json({ total: 6250, changedAmounts: [], version: 5 }),
    'PATCH /api/account': () => json({}),
  })
  const { user, main } = await open('Gasthaus Krone')
  await i18n.changeLanguage(language)
  await user.click(await screen.findByRole('button', { name: send }))
  await waitFor(() => expect(main).toHaveTextContent(sent))
  expect(main).not.toHaveTextContent(report)
  expect(calls.filter(({ key }) => key === `POST ${PATH}/submit`)).toHaveLength(1)
})
