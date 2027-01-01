import type { paths } from '@reimbear/api-types'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import { json, mockApi } from '../../../../test/api-mock.ts'
import { axeViolations } from '../../../../test/axe.ts'
import { renderApp } from '../../../../test/render-app.tsx'
import { i18n } from '../../../i18n/index.ts'

type Answer<Path extends '/api/exports/ready' | '/api/exports'> =
  paths[Path]['get']['responses'][200]['content']['application/json']
type Ready = Answer<'/api/exports/ready'>
type Past = Answer<'/api/exports'>

const COMPANY = '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0a01'
const jonas = { userId: '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0c03', name: 'Jonas Weber' }
const luc = { userId: '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0c04', name: 'Luc Morel' }

const ZURICH = '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0e01'
const LUNCH = '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0e02'
const TAXI = '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0e03'
const reviewed = { owner: luc, isReversal: false, reviewedAt: '2026-03-12T10:00:00Z' }

const READY: Ready = {
  currency: 'CHF',
  months: [
    {
      month: '2026-02',
      total: 5_349,
      reports: [{ ...reviewed, id: LUNCH, number: 13, title: 'Lantern Street Diner', expenses: 1, total: 5_349 }],
    },
    {
      month: '2026-03',
      total: 60_274,
      reports: [
        { ...reviewed, id: ZURICH, number: 12, title: 'Zurich client visit', expenses: 4, total: 64_174 },
        { ...reviewed, id: TAXI, number: 14, title: 'Taxi in Basel', isReversal: true, expenses: 1, total: -3_900 },
      ],
    },
  ],
}
const NOTHING: Ready = { currency: 'CHF', months: [] }

const pastExport = (number: number, more: Partial<Past['exports'][number]> = {}): Past['exports'][number] => ({
  id: `6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f1${String(number).padStart(3, '0')}`,
  number,
  entryCount: 6,
  firstEntry: 41,
  lastEntry: 46,
  total: 65_623,
  createdBy: jonas,
  createdAt: '2026-03-16T09:00:00Z',
  ...more,
})
const past = (...exports: Past['exports']): Past => ({ currency: 'CHF', exports, next: null })

/** What the browser saved, by name. The test environment opens no link. */
const saved: string[] = []
beforeEach(() => {
  saved.length = 0
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    saved.push(this.download)
  })
})

const file = (name: string) =>
  new Response('content', { headers: { 'content-disposition': `attachment; filename="${name}"` } })

type Answers = Parameters<typeof mockApi>[0]

function signIn(own: Answers = {}, country = 'CH', currency = country === 'FR' ? 'EUR' : 'CHF') {
  const user = { id: jonas.userId, name: jonas.name, email: 'jonas@acme.test', locale: i18n.language }
  const answers: Answers = {
    'GET /api/setup': () => json({ setupNeeded: false, signups: 'closed' }),
    'GET /api/session': () => json({ user, method: 'password+totp', next: null, ssoCompanyId: null }),
    'GET /api/companies': () =>
      json({ companies: [{ id: COMPANY, name: 'Acme', roles: ['accountant'], ssoRequired: false }] }),
    'GET /api/companies/current': () => json({ country, currency }),
    'GET /api/exports/ready': () => json(READY),
    'GET /api/exports': () => json(past()),
    ...own,
  }
  const { calls } = mockApi(answers)
  return {
    /** An answer can be added while the test runs, for an id that the page makes. */
    answers,
    sent: () => calls.filter(({ key }) => key === 'POST /api/exports').map(({ body }) => body as Sent),
  }
}
type Sent = { id: string; reportIds: string[] }

const button = (name: string | RegExp) => screen.findByRole('button', { name })

test('what is ticked is exported once, its files are saved, and the page says what became of it', async () => {
  const user = userEvent.setup()
  let made: Past['exports'] = []
  const { answers, sent } = signIn({
    'GET /api/exports/ready': () => json(made.length > 0 ? NOTHING : READY),
    'GET /api/exports': () => json(past(...made)),
    'POST /api/exports': (body) => {
      const { id } = body as Sent
      made = [pastExport(7, { id })]
      answers[`GET /api/exports/${id}/file`] = () => file('export-7.csv')
      answers[`GET /api/exports/${id}/receipts`] = () => file('export-7-receipts.zip')
      return json({ number: 7, firstEntry: 41, lastEntry: 46 }, 201)
    },
  })
  renderApp('/exports')
  const table = await screen.findByRole('table', { name: 'In this export' })
  expect(within(table).getByRole('row', { name: /^Total/ })).toHaveTextContent('CHF 656.23')
  expect(within(table).getByRole('checkbox', { name: 'Reversal: Taxi in Basel' })).toBeChecked()

  await user.click(await button('Export 6 entries'))

  expect(await screen.findByText('Export 7 is made')).toBeInTheDocument()
  expect(document.activeElement).toHaveTextContent('Export 7 is made')
  expect(sent()).toEqual([{ id: expect.any(String), reportIds: [ZURICH, LUNCH, TAXI] }])
  await waitFor(() => expect(saved).toEqual(['export-7.csv', 'export-7-receipts.zip']))
  expect(screen.getByText('Nothing waits for an export')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Go to the payments' })).toHaveAttribute('href', '/payments')
  expect(screen.getByRole('row', { name: /^Export 7/ })).toHaveTextContent('41 to 46')
})

test('a period and the boxes decide what is exported', async () => {
  const user = userEvent.setup()
  const { sent } = signIn({ 'POST /api/exports': () => json({ code: 'NOT_REVIEWED' }, 422) })
  renderApp('/exports')
  await user.selectOptions(await screen.findByRole('combobox', { name: 'Period' }), 'March 2026')
  expect(screen.queryByRole('checkbox', { name: 'Lantern Street Diner' })).not.toBeInTheDocument()
  await user.click(screen.getByRole('checkbox', { name: 'Reversal: Taxi in Basel' }))
  await user.click(await button('Export 4 entries'))
  expect(await screen.findByText(/^Accounting has not reviewed all of this yet/)).toBeInTheDocument()
  expect(sent()[0]?.reportIds).toEqual([ZURICH])

  await user.click(screen.getByRole('checkbox', { name: 'Zurich client visit' }))
  expect(await button('Export 0 entries')).toBeDisabled()
  await user.click(screen.getByRole('checkbox', { name: 'Choose all' }))
  expect(await button('Export 5 entries')).toBeEnabled()
})

test('a lost answer followed by a second click makes one export', async () => {
  const user = userEvent.setup()
  const ids: string[] = []
  signIn({
    'POST /api/exports': (body) => {
      ids.push((body as Sent).id)
      if (ids.length === 1) throw new TypeError('The connection broke')
      return json({ code: 'NOT_REVIEWED' }, 422)
    },
  })
  renderApp('/exports')
  await user.click(await button('Export 6 entries'))
  expect(await screen.findByText(/nothing is exported twice/)).toBeInTheDocument()
  await user.click(await button('Export 6 entries'))
  await screen.findByText(/^Accounting has not reviewed/)
  expect(ids).toHaveLength(2)
  expect(ids[1]).toBe(ids[0])
})

test('the same id is sent after the page was loaded again, and another one for another choice', async () => {
  const user = userEvent.setup()
  const { sent } = signIn({
    'POST /api/exports': () => {
      throw new TypeError('The connection broke')
    },
  })
  const first = renderApp('/exports')
  await user.click(await screen.findByRole('checkbox', { name: 'Lantern Street Diner' }))
  await user.click(await button('Export 5 entries'))
  await screen.findByText(/nothing is exported twice/)
  first.unmount()

  renderApp('/exports')
  // What was chosen is there again, because the id stands for it.
  expect(await screen.findByRole('checkbox', { name: 'Lantern Street Diner' })).not.toBeChecked()
  await user.click(await button('Export 5 entries'))
  await screen.findByText(/nothing is exported twice/)
  await user.click(screen.getByRole('checkbox', { name: 'Lantern Street Diner' }))
  await user.click(await button('Export 6 entries'))
  await waitFor(() => expect(sent()).toHaveLength(3))
  const [one, again, other] = sent()
  expect(again).toEqual(one)
  expect(other?.id).not.toBe(one?.id)
})

test('an export whose answer was lost is found when the page asks again', async () => {
  const user = userEvent.setup()
  let made: Past['exports'] = []
  signIn({
    'GET /api/exports/ready': () => json(made.length > 0 ? NOTHING : READY),
    'GET /api/exports': () => json(past(...made)),
    'POST /api/exports': (body) => {
      made = [pastExport(7, { id: (body as Sent).id })]
      throw new TypeError('The connection broke')
    },
  })
  renderApp('/exports')
  await user.click(await button('Export 6 entries'))
  expect(await screen.findByText('Export 7 is made')).toBeInTheDocument()
  expect(screen.queryByText(/^Something went wrong/)).not.toBeInTheDocument()
  expect(sessionStorage).toHaveLength(1) // the company
})

test('an id that was already used shows the export that exists', async () => {
  const user = userEvent.setup()
  let made: Past['exports'] = []
  signIn({
    'GET /api/exports': () => json(past(...made)),
    'POST /api/exports': (body) => {
      made = [pastExport(7, { id: (body as Sent).id })]
      return json({ code: 'ID_ALREADY_USED' }, 409)
    },
  })
  renderApp('/exports')
  await user.click(await button('Export 6 entries'))
  expect(await screen.findByText('Export 7 is made')).toBeInTheDocument()
  expect(screen.getByText(/nothing was exported a second time/)).toBeInTheDocument()
})

test('an id that was used for something out of sight is given up', async () => {
  const user = userEvent.setup()
  const { sent } = signIn({ 'POST /api/exports': () => json({ code: 'ID_ALREADY_USED' }, 409) })
  renderApp('/exports')
  await user.click(await button('Export 6 entries'))
  await screen.findByText(/^This was already saved once/)
  await user.click(await button('Export 6 entries'))
  await waitFor(() => expect(sent()).toHaveLength(2))
  expect(sent()[0]?.id).not.toBe(sent()[1]?.id)
})

test('missing settings lead to where they are entered', async () => {
  const user = userEvent.setup()
  signIn({ 'POST /api/exports': () => json({ code: 'ACCOUNTING_SETTINGS_MISSING' }, 422) })
  renderApp('/exports')
  await user.click(await button('Export 6 entries'))
  expect(await screen.findByText(/^Nothing can be exported yet/)).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Open the accounting settings' })).toHaveAttribute(
    'href',
    '/settings/accounting',
  )
})

test('only a company in France has the FEC, which needs the end of its financial year', async () => {
  const user = userEvent.setup()
  const asked: string[] = []
  const one = pastExport(7)
  signIn(
    {
      'GET /api/exports': () => json(past(one)),
      [`GET /api/exports/${one.id}/file`]: (_, request) => {
        asked.push(new URL(request.url).search)
        return file('fec.txt')
      },
    },
    'FR',
  )
  renderApp('/exports')
  await user.click(await button('FEC of export 7'))
  const dialog = within(screen.getByRole('dialog', { name: 'FEC of export 7' }))
  expect(dialog.getByLabelText('End of the financial year')).toHaveValue('2026-12-31')
  await user.click(dialog.getByRole('button', { name: 'Download the FEC' }))
  await waitFor(() => expect(saved).toEqual(['fec.txt']))
  expect(asked).toEqual(['?format=fec&closingDate=2026-12-31'])
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

test('a company elsewhere is not offered the FEC, and a file that is refused says why', async () => {
  const user = userEvent.setup()
  const one = pastExport(7)
  signIn({
    'GET /api/exports': () => json(past(one)),
    [`GET /api/exports/${one.id}/receipts`]: () => json({ code: 'FORBIDDEN' }, 403),
  })
  renderApp('/exports')
  await user.click(await button('Receipts of export 7'))
  expect((await screen.findAllByText(/^Your roles do not allow this/)).length).toBeGreaterThan(0)
  expect(saved).toEqual([])
  expect(screen.queryByRole('button', { name: /FEC/ })).not.toBeInTheDocument()
})

test('a company in France that counts in another currency is not offered the FEC', async () => {
  signIn({ 'GET /api/exports': () => json(past(pastExport(7))) }, 'FR', 'CHF')
  renderApp('/exports')
  expect(await button('CSV of export 7')).toBeInTheDocument()
  expect(await screen.findByRole('combobox', { name: 'Format' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /FEC/ })).not.toBeInTheDocument()
  expect(screen.queryByRole('option', { name: /FEC/ })).not.toBeInTheDocument()
})

test('older exports follow the first page', async () => {
  const user = userEvent.setup()
  signIn({
    'GET /api/exports': (_, request) =>
      json(
        new URL(request.url).searchParams.get('before') === 'cursor'
          ? past(pastExport(6))
          : { ...past(pastExport(7)), next: 'cursor' },
      ),
  })
  renderApp('/exports')
  await user.click(await button('Show older exports'))
  expect(await screen.findByRole('row', { name: /^Export 6/ })).toBeInTheDocument()
  expect(screen.getByRole('row', { name: /^Export 7/ })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Show older exports' })).not.toBeInTheDocument()
})

test('after an export whose list did not come, the page does not say that there is none', async () => {
  const user = userEvent.setup()
  const { answers } = signIn({
    'GET /api/exports': () => json(past()),
    'POST /api/exports': (body) => {
      answers[`GET /api/exports/${(body as Sent).id}/file`] = () => file('export-7.csv')
      answers[`GET /api/exports/${(body as Sent).id}/receipts`] = () => file('export-7-receipts.zip')
      answers['GET /api/exports'] = () => json({ code: 'UNKNOWN' }, 500)
      answers['GET /api/exports/ready'] = () => json({ code: 'UNKNOWN' }, 500)
      return json({ number: 7, firstEntry: 41, lastEntry: 46 }, 201)
    },
  })
  renderApp('/exports')
  expect(await screen.findByText('There is no export yet.')).toBeInTheDocument()
  await user.click(await button('Export 6 entries'))
  const made = within(screen.getByRole('region', { name: 'Exports made' }))
  const again = await made.findByRole('button', { name: 'Try again' })
  expect(made.getByRole('alert')).toBeInTheDocument()
  expect(made.queryByText('There is no export yet.')).not.toBeInTheDocument()
  answers['GET /api/exports'] = () => json(past(pastExport(7, {})))
  await user.click(again)
  expect(await made.findByRole('row', { name: /^Export 7/ })).toBeInTheDocument()
  expect(made.queryByRole('alert')).not.toBeInTheDocument()
})

test('a list that does not come can be asked for again', async () => {
  const user = userEvent.setup()
  let up = false
  signIn({ 'GET /api/exports/ready': () => (up ? json(READY) : json({ code: 'UNKNOWN' }, 500)) })
  renderApp('/exports')
  await screen.findByText(/^Something went wrong/)
  up = true
  await user.click(await button('Try again'))
  expect(await screen.findByRole('table', { name: 'In this export' })).toBeInTheDocument()
})

test.each(['en', 'fr', 'de', 'it'])('the page passes the accessibility rules (%s)', async (language) => {
  signIn({ 'GET /api/exports': () => json(past(pastExport(7))) }, 'FR')
  await i18n.changeLanguage(language)
  renderApp('/exports')
  await waitFor(() => expect(screen.getAllByRole('table')).toHaveLength(2))
  expect(screen.getByRole('main')).not.toHaveTextContent('accounting.')
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
})

test('a company that keeps its taxes as printed reads beside the export where they are', async () => {
  const company = { country: 'US', currency: 'USD', timeZone: 'America/New_York' }
  const sentence = 'Taxes are in the cost. What your company may claim back, it claims outside Reimbear.'
  signIn({ 'GET /api/companies/current': () => json({ ...company, taxMode: 'printed' }) })
  const { unmount } = renderApp('/exports')
  expect(await screen.findByText(sentence)).toBeInTheDocument()
  unmount()
  signIn({ 'GET /api/companies/current': () => json({ ...company, taxMode: 'rates' }) })
  renderApp('/exports')
  await button('Export 6 entries')
  expect(screen.queryByText(sentence)).not.toBeInTheDocument()
})
