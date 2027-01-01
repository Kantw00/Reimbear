import type { paths } from '@reimbear/api-types'
import { todayIn } from '@reimbear/core'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import { json, mockApi } from '../../../../test/api-mock.ts'
import { axeViolations } from '../../../../test/axe.ts'
import { renderApp } from '../../../../test/render-app.tsx'
import { i18n } from '../../../i18n/index.ts'

type Answer<Path extends '/api/payments/ready' | '/api/payments' | '/api/bank-accounts/pending'> =
  paths[Path]['get']['responses'][200]['content']['application/json']
type Ready = Answer<'/api/payments/ready'>
type Person = Ready['people'][number]
type Batch = Answer<'/api/payments'>['batches'][number]
type ToDecide = Answer<'/api/bank-accounts/pending'>
type Pending = ToDecide['accounts'][number]

const id = (end: string) => `6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0${end}`
const COMPANY = id('a01')
const jonas = { userId: id('c03'), name: 'Jonas Weber' }
const [LUC, NADIA, CAMILLE] = [id('c04'), id('c05'), id('c06')]
const [ZURICH, LUNCH, TAXI, OSAKA, LYON] = [id('e01'), id('e02'), id('e03'), id('e04'), id('e05')]
const today = todayIn('Europe/Zurich', new Date())

const reportOf = (reportId: string, number: number, title: string, amount: number): Person['reports'][number] => ({
  ...{ id: reportId, number, title, amount },
  locked: amount < 0,
  downloadedBatch: null,
})
const confirmed = (ibanEnd: string) => ({ state: 'confirmed' as const, ibanEnd })
const inOrder = { active: true, way: 'file' as const, problems: [], reversalsNotExported: [] }

const luc: Person = {
  ...{ ...inOrder, userId: LUC, name: 'Luc Morel', total: 65_623, account: confirmed('2957') },
  reports: [
    reportOf(ZURICH, 12, 'Zurich client visit', 64_174),
    reportOf(LUNCH, 13, 'Lantern Street Diner', 5_349),
    reportOf(TAXI, 14, 'Taxi in Basel', -3_900),
  ],
}
const nadia: Person = {
  ...{ ...inOrder, userId: NADIA, name: 'Nadia Haas', total: 40_310 },
  account: { state: 'pending', ibanEnd: '4410' },
  way: null,
  problems: ['ACCOUNT_NOT_CONFIRMED'],
  reports: [reportOf(OSAKA, 15, 'Osaka trade fair', 40_310)],
}
const camille: Person = {
  ...{ ...inOrder, userId: CAMILLE, name: 'Camille Roux', total: 23_400, account: confirmed('0189') },
  problems: ['NOT_PAYABLE_IN_FILE'],
  reports: [reportOf(LYON, 16, 'Lyon supplier visit', 23_400)],
}
const ready = (...people: Person[]): Ready => ({
  ...{ currency: 'CHF', companyAccount: confirmed('6611'), hasBankFile: true, problems: [], people },
})

const batchOf = (more: Partial<Batch> = {}): Batch => ({
  id: id('f12'),
  number: 12,
  state: 'prepared',
  currency: 'CHF',
  executeOn: '2026-03-20',
  fileKind: 'pain.001',
  hasApostrophes: false,
  hasFile: true,
  companyAccountStopped: false,
  total: 89_023,
  payments: [
    {
      person: { userId: CAMILLE, name: 'Camille Roux' },
      accountStopped: false,
      way: 'hand',
      ...{ amount: 23_400, byHand: true, ibanEnd: null, reports: [{ id: LYON, number: 16, amount: 23_400 }] },
    },
    {
      person: { userId: LUC, name: 'Luc Morel' },
      way: 'file',
      ...{ amount: 65_623, byHand: false, ibanEnd: '2957', accountStopped: false },
      reports: [
        { id: ZURICH, number: 12, amount: 69_523 },
        { id: TAXI, number: 14, amount: -3_900 },
      ],
    },
  ],
  createdBy: jonas,
  createdAt: '2026-03-19T09:00:00Z',
  downloadedBy: null,
  firstDownloadedAt: null,
  closedBy: null,
  closedAt: null,
  cancelReason: null,
  ...more,
})
const downloaded = { downloadedBy: jonas, firstDownloadedAt: '2026-03-20T12:00:00Z' }
const batches = (...list: Batch[]) => ({ batches: list, next: null })

const newIban: Pending = {
  id: id('b01'),
  person: { userId: NADIA, name: 'Nadia Haas', email: 'nadia@acme.test' },
  name: 'Nadia Haas',
  iban: 'CH0200762011623844410',
  national: null,
  address: { postCode: '3011', town: 'Bern', country: 'CH' },
  changed: true,
  previousEnd: '7728',
  paidEnd: '7728',
  enteredAt: '2026-03-11T09:00:00Z',
}

const NONE_WAITS: ToDecide = { accounts: [], held: [] }
/** Her account before, once the new one was refused. */
const heldAccount: ToDecide['held'][number] = {
  id: id('b03'),
  person: { userId: NADIA, name: 'Nadia Haas', email: 'nadia@acme.test' },
  name: 'Nadia Haas',
  ibanEnd: '7728',
  heldAt: '2026-03-12T09:00:00Z',
}
const held: Person = { ...nadia, account: { state: 'held', ibanEnd: '7728' }, problems: ['ACCOUNT_HELD'] }

const saved: string[] = []
beforeEach(() => {
  saved.length = 0
  // The test environment opens no link.
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    saved.push(this.download)
  })
})
const file = () =>
  new Response('<xml/>', { headers: { 'content-disposition': 'attachment; filename="payments-12.xml"' } })

type Answers = Parameters<typeof mockApi>[0]
type Sent = { id: string; executeOn: string; reportIds: string[]; byHand: string[] }

function signIn(own: Answers = {}, ssoCompanyId: string | null = null) {
  const user = { id: jonas.userId, name: jonas.name, email: 'jonas@acme.test', locale: i18n.language }
  const answers: Answers = {
    'GET /api/setup': () => json({ setupNeeded: false, signups: 'closed' }),
    'GET /api/session': () => json({ user, method: ssoCompanyId ? 'oidc' : 'password+totp', next: null, ssoCompanyId }),
    'GET /api/companies': () =>
      json({ companies: [{ id: COMPANY, name: 'Acme', roles: ['accountant'], ssoRequired: false }] }),
    'GET /api/companies/current': () => json({ name: 'Acme', country: 'CH', currency: 'CHF' }),
    'GET /api/bank-accounts/pending': () => json(NONE_WAITS),
    'GET /api/payments/ready': () => json(ready(luc, nadia, camille)),
    'GET /api/payments': () => json(batches()),
    ...own,
  }
  const { calls } = mockApi(answers)
  const bodies = (key: string) => calls.filter((call) => call.key === key).map(({ body }) => body)
  return { answers, bodies, sent: () => bodies('POST /api/payments') as Sent[] }
}

const button = (name: string | RegExp) => screen.findByRole('button', { name })
const box = (name: string | RegExp) => screen.findByRole('checkbox', { name })

test('what a person owes back is ticked and locked for as long as they are in the payment', async () => {
  const user = userEvent.setup()
  signIn()
  renderApp('/payments')
  const reversal = await box('Owed back: Taxi in Basel')
  expect(reversal).toBeChecked()
  expect(reversal).toBeDisabled()
  const total = () => screen.getByRole('row', { name: /^Total/ })
  expect(total()).toHaveTextContent('CHF 656.23')
  expect(screen.getByRole('row', { name: /^Luc Morel/ })).toHaveTextContent('CHF 695.23')
  await user.click(screen.getByRole('checkbox', { name: 'Luc Morel' }))
  expect(reversal).not.toBeChecked()
  expect(total()).toHaveTextContent('CHF 0.00')
  expect(await button('Download the bank file')).toBeDisabled()
})

test('a reversal of what a person owed is locked too, and is not called owed', async () => {
  const back = { ...reportOf(TAXI, 14, 'Taxi in Basel', 3_900), locked: true }
  signIn({ 'GET /api/payments/ready': () => json(ready({ ...luc, total: 3_900, reports: [back] })) })
  renderApp('/payments')
  expect(await box('Reversal: Taxi in Basel')).toBeDisabled()
  expect(screen.queryByText(/^Owed back/)).not.toBeInTheDocument()
})

test('a person whom the file cannot pay is left out with the reason, or paid another way', async () => {
  const user = userEvent.setup()
  const { answers, sent } = signIn({
    'POST /api/payments': (body) => {
      const { id } = body as Sent
      answers[`GET /api/payments/${id}/file`] = file
      answers['GET /api/payments/ready'] = () => json(ready(nadia))
      answers['GET /api/payments'] = () => json(batches(batchOf({ id, ...downloaded })))
      return json({ number: 12 }, 201)
    },
  })
  renderApp('/payments')
  expect(await box('Camille Roux')).toBeDisabled()
  const problems = screen.getByRole('list', { name: 'Not in this payment' })
  expect(problems).toHaveTextContent(/Camille Roux, CHF 234.00.*The payment file cannot reach the account/)
  expect(problems).toHaveTextContent(/Nadia Haas, CHF 403.10.*not confirmed yet/)
  // The line of a person is cut where it has no room: the whole reason opens under it.
  const whole = within(problems).getByText(/cannot reach the account/, { selector: 'p' })
  expect(whole).not.toBeVisible()
  await user.click(within(problems).getByText('Camille Roux'))
  expect(whole).toBeVisible()

  await user.click(await box('Pay another way: Camille Roux'))
  expect(await box('Camille Roux')).toBeChecked()
  expect(problems).not.toHaveTextContent('Camille Roux')
  expect(screen.getByRole('row', { name: /^Total/ })).toHaveTextContent('CHF 890.23')

  await user.click(await button('Download the bank file'))
  expect(await screen.findByRole('heading', { name: 'Payment 12' })).toBeInTheDocument()
  await waitFor(() => expect(saved).toEqual(['payments-12.xml']))
  expect(sent()).toEqual([
    { id: expect.any(String), executeOn: today, reportIds: [ZURICH, LUNCH, TAXI, LYON], byHand: [CAMILLE] },
  ])
  expect(screen.getByText('Not in the file: Camille Roux, CHF 234.00')).toBeInTheDocument()
  expect(await button('Mark as reimbursed')).toBeEnabled()
})

test('a lost answer followed by a second click makes one payment, also after the page was loaded again', async () => {
  const user = userEvent.setup()
  const { sent } = signIn({
    'POST /api/payments': () => {
      throw new TypeError('The connection broke')
    },
  })
  const first = renderApp('/payments')
  await user.click(await box('Pay another way: Camille Roux'))
  await user.click(await box('Luc Morel'))
  await user.click(await button('Prepare the payment'))
  await screen.findByText(/nothing is paid twice/)
  await user.click(await button('Prepare the payment'))
  await waitFor(() => expect(sent()).toHaveLength(2))
  first.unmount()

  renderApp('/payments')
  expect(await box('Camille Roux')).toBeChecked()
  expect(await box('Luc Morel')).not.toBeChecked()
  await user.click(await button('Prepare the payment'))
  await waitFor(() => expect(sent()).toHaveLength(3))
  const [one, second, third] = sent()
  expect(second).toEqual(one)
  expect(third).toEqual(one)
  await screen.findByText(/nothing is paid twice/)
  await user.click(await box('Luc Morel'))
  await user.click(await button('Download the bank file'))
  await waitFor(() => expect(sent()).toHaveLength(4))
  expect(sent()[3]?.id).not.toBe(one?.id)
})

test('an id that was already used shows the payment that exists', async () => {
  const user = userEvent.setup()
  const { answers } = signIn({
    'POST /api/payments': (body) => {
      answers['GET /api/payments'] = () => json(batches(batchOf({ id: (body as Sent).id })))
      return json({ code: 'ID_ALREADY_USED' }, 409)
    },
  })
  renderApp('/payments')
  await user.click(await button('Download the bank file'))
  expect(await screen.findByText(/nothing was prepared a second time/)).toBeInTheDocument()
  expect(screen.getByRole('heading', { name: 'Payment 12' })).toBeInTheDocument()
})

test('what the server finds about a person is said beside their name', async () => {
  const user = userEvent.setup()
  signIn({
    'GET /api/payments/ready': () => json(ready(luc)),
    'POST /api/payments': () => json({ code: 'BATCH_REFUSED', problems: [{ userId: LUC, code: 'town-missing' }] }, 422),
  })
  renderApp('/payments')
  await user.click(await button('Download the bank file'))
  expect(await screen.findByText(/^This payment cannot be prepared yet/)).toBeInTheDocument()
  expect(screen.getByRole('list', { name: 'Not in this payment' })).toHaveTextContent(
    /Luc Morel, CHF 656.23.*The town is missing/,
  )
  expect(await box('Luc Morel')).not.toBeChecked()
  // The account can have been corrected since.
  await user.click(await box('Luc Morel'))
  expect(screen.queryByRole('list', { name: 'Not in this payment' })).not.toBeInTheDocument()
  expect(await button('Download the bank file')).toBeEnabled()
})

test('a reversal that was left out is named', async () => {
  const user = userEvent.setup()
  signIn({ 'POST /api/payments': () => json({ code: 'REVERSAL_LEFT_OUT', numbers: [17, 18] }, 422) })
  renderApp('/payments')
  await user.click(await button('Download the bank file'))
  expect(await screen.findByText(/It concerns no\. 17, 18\./)).toBeInTheDocument()
})

test('a reversal that waits for an export, and a file that the bank may have, are told before paying', async () => {
  const user = userEvent.setup()
  const { sent } = signIn({
    'POST /api/payments': () => json({ code: 'BATCH_REFUSED', problems: [] }, 422),
    'GET /api/payments/ready': () =>
      json(
        ready({
          ...luc,
          reversalsNotExported: [19],
          reports: luc.reports.map((one) => ({
            ...one,
            downloadedBatch: { number: 11, downloadedAt: '2026-03-10T12:00:00Z', fileKind: 'pain.001' },
          })),
        }),
      ),
  })
  renderApp('/payments')
  expect(
    await screen.findByText(/^Luc Morel still owes something that is not exported yet.*no\. 19/),
  ).toBeInTheDocument()
  expect(screen.getByText('Part of this was in payment 11')).toBeInTheDocument()
  expect(screen.getByText(/never sent\. It concerns Luc Morel\./)).toHaveTextContent('10 March 2026')
  // Nothing is prepared before someone says that the old file was never sent.
  expect(await button('Download the bank file')).toBeDisabled()
  await user.click(await box('The file of payment 11 was never sent to the bank'))
  await user.click(await button('Download the bank file'))
  await waitFor(() => expect(sent()).toHaveLength(1))
})

test('a prepared payment still says that the file of a cancelled one may pay the same', async () => {
  const closed = { state: 'cancelled' as const, closedBy: jonas, closedAt: '2026-03-18T09:00:00Z' }
  const cancelled = (number: number, more: Partial<Batch>) =>
    batchOf({ ...closed, id: id(`f${number}`), number, cancelReason: 'Wrong day', ...more })
  const other = batchOf().payments.map((one) => ({ ...one, reports: [{ id: OSAKA, number: 15, amount: 40_310 }] }))
  signIn({
    'GET /api/payments/ready': () => json(ready()),
    'GET /api/payments': () =>
      json(
        batches(
          batchOf(),
          cancelled(11, { ...downloaded, payments: batchOf().payments.slice(1) }),
          cancelled(10, {}),
          cancelled(19, { ...downloaded, payments: other }),
        ),
      ),
  })
  renderApp('/payments')
  const payment = within(await screen.findByRole('region', { name: 'Payment 12' }))
  expect(payment.getByText('Part of this was in payment 11')).toBeInTheDocument()
  expect(payment.getByText(/never sent\. It concerns Luc Morel\./)).toBeInTheDocument()
  // Neither the one whose file nobody took, nor the one that held other money.
  expect(payment.getAllByRole('alert')).toHaveLength(1)
})

test('a new IBAN is shown whole beside the end of the one before, and confirmed with the password', async () => {
  const user = userEvent.setup()
  const confirm = `POST /api/bank-accounts/${newIban.id}/confirm`
  const { answers, bodies } = signIn({
    'GET /api/bank-accounts/pending': () => json({ accounts: [newIban], held: [] }),
    [confirm]: (body) => {
      if ((body as { password: string }).password !== 'right') return json({ code: 'INVALID_CREDENTIALS' }, 403)
      answers['GET /api/bank-accounts/pending'] = () => json(NONE_WAITS)
      answers['GET /api/payments/ready'] = () => json(ready({ ...nadia, account: confirmed('4410'), problems: [] }))
      return new Response(null, { status: 204 })
    },
  })
  renderApp('/payments')
  const account = within(await screen.findByRole('region', { name: 'Nadia Haas has a new IBAN' }))
  expect(account.getByText('CH02 0076 2011 6238 4441 0')).toBeInTheDocument()
  expect(account.getByText('Ends in 7728')).toBeInTheDocument()
  expect(account.getByText('nadia@acme.test')).toBeInTheDocument()

  await user.click(account.getByRole('button', { name: 'Confirm the IBAN of Nadia Haas' }))
  const dialog = within(screen.getByRole('dialog', { name: 'Confirm this IBAN?' }))
  await user.click(dialog.getByRole('button', { name: 'Confirm the IBAN' }))
  expect(dialog.getByLabelText('Your password')).toBeInvalid()
  await user.type(dialog.getByLabelText('Your password'), 'wrong{Enter}')
  await waitFor(() => expect(dialog.getByLabelText('Your password')).toHaveAccessibleDescription(/not right/))
  await user.clear(dialog.getByLabelText('Your password'))
  await user.type(dialog.getByLabelText('Your password'), 'right{Enter}')

  expect(await box('Nadia Haas')).toBeChecked()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(screen.queryByRole('region', { name: 'Nadia Haas has a new IBAN' })).not.toBeInTheDocument()
  expect(bodies(confirm)).toEqual([{ password: 'wrong' }, { password: 'right' }])
})

test('an IBAN that is not right is refused', async () => {
  const user = userEvent.setup()
  const { answers } = signIn({
    'GET /api/bank-accounts/pending': () =>
      json({ accounts: [{ ...newIban, changed: false, previousEnd: null, paidEnd: null }], held: [] }),
    [`POST /api/bank-accounts/${newIban.id}/refuse`]: () => {
      answers['GET /api/bank-accounts/pending'] = () => json(NONE_WAITS)
      return new Response(null, { status: 204 })
    },
  })
  renderApp('/payments')
  await user.click(await button('This is not right: Nadia Haas'))
  const dialog = within(screen.getByRole('dialog', { name: 'Refuse this IBAN?' }))
  await user.click(dialog.getByRole('button', { name: 'Refuse the IBAN' }))
  await waitFor(() => expect(screen.queryByText('Nadia Haas entered a first IBAN')).not.toBeInTheDocument())
})

test('when the IBAN before was refused too, an account has to be entered again', async () => {
  const user = userEvent.setup()
  const { answers } = signIn({
    'GET /api/bank-accounts/pending': () => json({ accounts: [{ ...newIban, paidEnd: null }], held: [] }),
    [`POST /api/bank-accounts/${newIban.id}/refuse`]: () => {
      answers['GET /api/bank-accounts/pending'] = () => json(NONE_WAITS)
      return new Response(null, { status: 204 })
    },
  })
  renderApp('/payments')
  expect(await screen.findByText('Ends in 7728')).toBeInTheDocument()
  await user.click(await button('This is not right: Nadia Haas'))
  const dialog = within(screen.getByRole('dialog', { name: 'Refuse this IBAN?' }))
  expect(dialog.getByText(/an account has to be entered again/)).toBeInTheDocument()
  expect(dialog.queryByText(/on hold/)).not.toBeInTheDocument()
  await user.click(dialog.getByRole('button', { name: 'Refuse the IBAN' }))
  expect(await screen.findByText('The IBAN is refused. Nobody pays it.')).toBeVisible()
  expect(screen.queryByText(/on hold/)).not.toBeInTheDocument()
})

test('after a changed IBAN is refused, nobody is paid to the account before until someone says that it is right', async () => {
  const user = userEvent.setup()
  const useAgain = `POST /api/bank-accounts/${heldAccount.id}/use-again`
  const { answers, sent, bodies } = signIn({
    'GET /api/bank-accounts/pending': () => json({ accounts: [newIban], held: [] }),
    'POST /api/payments': () => json({ code: 'BATCH_REFUSED', problems: [] }, 422),
    [`POST /api/bank-accounts/${newIban.id}/refuse`]: () => {
      answers['GET /api/bank-accounts/pending'] = () => json({ accounts: [], held: [heldAccount] })
      answers['GET /api/payments/ready'] = () => json(ready(luc, held))
      return new Response(null, { status: 204 })
    },
    [useAgain]: (body) => {
      if ((body as { password: string }).password !== 'right') return json({ code: 'INVALID_CREDENTIALS' }, 403)
      answers['GET /api/bank-accounts/pending'] = () => json(NONE_WAITS)
      answers['GET /api/payments/ready'] = () => json(ready(luc, { ...held, account: confirmed('7728'), problems: [] }))
      return new Response(null, { status: 204 })
    },
  })
  renderApp('/payments')
  await user.click(await button('This is not right: Nadia Haas'))
  const dialog = within(screen.getByRole('dialog', { name: 'Refuse this IBAN?' }))
  expect(dialog.getByText(/the account that ends in 7728 is on hold/)).toBeInTheDocument()
  await user.click(dialog.getByRole('button', { name: 'Refuse the IBAN' }))
  expect(await screen.findByText('The IBAN is refused. The account that ends in 7728 is on hold.')).toBeVisible()

  const problems = await screen.findByRole('list', { name: 'Not in this payment' })
  expect(problems).toHaveTextContent(/Nadia Haas, CHF 403\.10.*was refused, so the earlier one is on hold/)
  expect(await box('Nadia Haas')).not.toBeChecked()
  expect(await box('Nadia Haas')).toBeDisabled()
  expect(screen.getByRole('row', { name: /^Nadia Haas/ })).toHaveTextContent('Ends in 7728 On hold')
  // To pay her another way says nothing about that account.
  await user.click(await box('Pay another way: Nadia Haas'))
  expect(await box('Nadia Haas')).toBeChecked()
  await user.click(await box('Pay another way: Nadia Haas'))
  await user.click(await button('Download the bank file'))
  await waitFor(() => expect(sent()).toHaveLength(1))
  expect(sent()[0]?.reportIds).toEqual([ZURICH, LUNCH, TAXI])

  const section = within(screen.getByRole('region', { name: 'Nadia Haas: which account is right?' }))
  expect(section.getByText(/new account was refused/)).toBeInTheDocument()
  await user.click(section.getByRole('button', { name: 'Use the account ending in 7728 again' }))
  const again = within(screen.getByRole('dialog', { name: 'Use this account again?' }))
  await user.type(again.getByLabelText('Your password'), 'wrong{Enter}')
  await waitFor(() => expect(again.getByLabelText('Your password')).toHaveAccessibleDescription(/not right/))
  await user.clear(again.getByLabelText('Your password'))
  await user.type(again.getByLabelText('Your password'), 'right{Enter}')
  expect(await screen.findByText('The account that ends in 7728 is used again.')).toBeVisible()
  expect(bodies(useAgain)).toEqual([{ password: 'wrong' }, { password: 'right' }])
  await waitFor(() => expect(screen.queryByRole('region', { name: /which account is right/ })).not.toBeInTheDocument())
  await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Nadia Haas' })).toBeEnabled())
  await user.click(await box('Nadia Haas'))
  await user.click(await button('Download the bank file'))
  await waitFor(() => expect(sent()).toHaveLength(2))
  expect(sent()[1]?.reportIds).toContain(OSAKA)
})

test('nothing is paid while the account of the company is on hold, and the page says why', async () => {
  signIn({
    'GET /api/payments/ready': () =>
      json({
        ...ready(luc),
        companyAccount: { state: 'held', ibanEnd: '6611' },
        problems: ['COMPANY_ACCOUNT_HELD'],
      }),
    'GET /api/bank-accounts/pending': () =>
      json({ accounts: [], held: [{ ...heldAccount, person: null, name: 'Acme AG', ibanEnd: '6611' }] }),
  })
  renderApp('/payments')
  expect(await screen.findByText('The account of your company is on hold')).toBeInTheDocument()
  // It is said once, beside what can be done about it.
  expect(screen.queryByText(/^The account of your company is on hold, because/)).not.toBeInTheDocument()
  expect(await button('Use the account ending in 6611 again')).toBeEnabled()
  expect(await button('Change the account')).toBeEnabled()
  expect(await button('Download the bank file')).toBeDisabled()
})

test('with single sign-on no password is asked, and an old sign-in leads to a new one', async () => {
  const user = userEvent.setup()
  const confirm = `POST /api/bank-accounts/${newIban.id}/confirm`
  const { bodies } = signIn(
    {
      'GET /api/bank-accounts/pending': () => json({ accounts: [newIban], held: [] }),
      [confirm]: () => json({ code: 'PROOF_NEEDED' }, 403),
    },
    COMPANY,
  )
  renderApp('/payments')
  await user.click(await button('Confirm the IBAN of Nadia Haas'))
  const dialog = within(screen.getByRole('dialog'))
  expect(dialog.queryByLabelText('Your password')).not.toBeInTheDocument()
  await user.click(dialog.getByRole('button', { name: 'Confirm the IBAN' }))
  expect(await dialog.findByRole('link', { name: 'Sign in again' })).toHaveAttribute(
    'href',
    '/sign-in?again=1&return_to=%2Fpayments',
  )
  expect(bodies(confirm)).toEqual([{}])
})

test('without an account of the company nothing is paid, and it is entered here', async () => {
  const user = userEvent.setup()
  const without = { ...ready(luc), companyAccount: { state: 'none', ibanEnd: null } }
  const { answers, bodies } = signIn({
    'GET /api/payments/ready': () => json({ ...without, problems: ['COMPANY_ACCOUNT_MISSING'] }),
    'PUT /api/company-account': (body) => {
      if ((body as { iban: string }).iban === 'CH00') return json({ code: 'IBAN_INVALID' }, 422)
      answers['GET /api/payments/ready'] = () =>
        json({ ...ready(luc), companyAccount: { state: 'pending', ibanEnd: '2957' } })
      return json({ confirmed: null, pending: null })
    },
  })
  renderApp('/payments')
  expect(await button('Download the bank file')).toBeDisabled()
  await user.click(await button('Enter the account'))
  const dialog = within(screen.getByRole('dialog', { name: 'Account of your company' }))
  expect(dialog.getByLabelText('Account holder')).toHaveValue('Acme')
  await user.type(dialog.getByLabelText('IBAN'), 'CH00')
  await user.type(dialog.getByLabelText('Postcode'), '8001')
  await user.type(dialog.getByLabelText('Town'), 'Zurich')
  await user.type(dialog.getByLabelText('Your password'), 'secret')
  await user.click(dialog.getByRole('button', { name: 'Save the account' }))
  await waitFor(() => expect(dialog.getByLabelText('IBAN')).toBeInvalid())
  await user.clear(dialog.getByLabelText('IBAN'))
  await user.type(dialog.getByLabelText('IBAN'), 'CH93 0076 2011 6238 5295 7')
  await user.click(dialog.getByRole('button', { name: 'Save the account' }))

  expect(await screen.findByText(/^It ends in 2957\. An accountant other than/)).toBeInTheDocument()
  expect(bodies('PUT /api/company-account')[1]).toEqual({
    iban: 'CH93 0076 2011 6238 5295 7',
    name: 'Acme',
    address: { postCode: '8001', town: 'Zurich', country: 'CH' },
    password: 'secret',
  })
  expect(await button('Download the bank file')).toBeDisabled()
})

test('the first file for a bank is tried in its test import, and the advice stops once one was reimbursed', async () => {
  const { answers } = signIn()
  const first = renderApp('/payments')
  expect(await screen.findByText(/Try it in the test import of your bank first/)).toBeInTheDocument()
  first.unmount()
  answers['GET /api/payments'] = () =>
    json(batches(batchOf({ state: 'reimbursed', ...downloaded, closedBy: jonas, closedAt: '2026-03-21T09:00:00Z' })))
  renderApp('/payments')
  await box('Luc Morel')
  expect(await screen.findByRole('row', { name: /^Payment 12.*Reimbursed/ })).toBeInTheDocument()
  expect(screen.queryByText(/Try it in the test import/)).not.toBeInTheDocument()
})

test('a second press where the file was downloaded takes the file again, and marks nothing as reimbursed', async () => {
  const user = userEvent.setup()
  const one = batchOf()
  const { answers, bodies } = signIn({
    'GET /api/payments': () => json(batches(one)),
    [`GET /api/payments/${one.id}/file`]: () => {
      answers['GET /api/payments'] = () => json(batches({ ...one, ...downloaded }))
      return file()
    },
    [`POST /api/payments/${one.id}/reimbursed`]: () => json({ ...one, state: 'reimbursed' }),
  })
  renderApp('/payments')
  const payment = within(await screen.findByRole('region', { name: 'Payment 12' }))
  const pressed = payment.getByRole('button', { name: 'Download the bank file' })
  await user.click(pressed)
  const mark = await payment.findByRole('button', { name: 'Mark as reimbursed' })
  await waitFor(() => expect(mark).toBeEnabled())
  // The same button is still there, ahead of the one that cannot be undone.
  expect(pressed).toHaveTextContent('Download again')
  expect(pressed.compareDocumentPosition(mark)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  await user.click(pressed)
  await waitFor(() => expect(saved).toHaveLength(2))
  // Not even two presses on the other one are enough.
  await user.dblClick(mark)
  expect(screen.getByRole('dialog', { name: 'Mark payment 12 as reimbursed?' })).toBeInTheDocument()
  expect(bodies(`POST /api/payments/${one.id}/reimbursed`)).toEqual([])
})

test('a prepared payment is downloaded, then marked as reimbursed', async () => {
  const user = userEvent.setup()
  const one = batchOf()
  const { answers, bodies } = signIn({
    'GET /api/payments/ready': () => json(ready()),
    'GET /api/payments': () => json(batches(one)),
    [`GET /api/payments/${one.id}/file`]: () => {
      answers['GET /api/payments'] = () => json(batches({ ...one, ...downloaded }))
      return file()
    },
    [`POST /api/payments/${one.id}/reimbursed`]: () => {
      const closed = { ...one, state: 'reimbursed' as const, closedBy: jonas, closedAt: '2026-03-21T09:00:00Z' }
      answers['GET /api/payments'] = () => json(batches(closed))
      return json(closed)
    },
  })
  renderApp('/payments')
  const payment = within(await screen.findByRole('region', { name: 'Payment 12' }))
  expect(payment.getByRole('row', { name: /^Luc Morel/ })).toHaveTextContent(/Ends in 2957.*No\. 12.*CHF 656\.23/)
  expect(payment.queryByRole('button', { name: 'Mark as reimbursed' })).not.toBeInTheDocument()
  await user.click(payment.getByRole('button', { name: 'Download the bank file' }))
  await waitFor(() => expect(saved).toEqual(['payments-12.xml']))
  await user.click(await payment.findByRole('button', { name: 'Mark as reimbursed' }))
  const dialog = within(screen.getByRole('dialog', { name: 'Mark payment 12 as reimbursed?' }))
  expect(dialog.getByText(/CHF 890\.23\. 2 people get an email.*cannot be undone/)).toBeInTheDocument()
  const mark = dialog.getByRole('button', { name: 'Mark as reimbursed' })
  expect(mark).toBeDisabled()
  await user.click(dialog.getByRole('checkbox', { name: /^The bank has carried it out/ }))
  expect(bodies(`POST /api/payments/${one.id}/reimbursed`)).toHaveLength(0)
  await user.click(mark)
  expect(await screen.findByText('Payment 12 is marked as reimbursed. 2 people are told.')).toBeInTheDocument()
  expect(screen.queryByRole('region', { name: 'Payment 12' })).not.toBeInTheDocument()
  expect(screen.getByRole('row', { name: /^Payment 12.*Reimbursed/ })).toBeInTheDocument()
})

/** A payment of a company whose banks take no file: a list, in kronor. */
const listOf = (more: Partial<Batch> = {}) => {
  const payments = batchOf().payments.map((one) => ({
    ...one,
    way: one.byHand ? ('hand' as const) : ('list' as const),
  }))
  return batchOf({ currency: 'SEK', fileKind: 'csv', payments, ...more })
}
const inKronor = (...people: Person[]): Ready => ({
  ...ready(...people.map((person) => ({ ...person, way: 'list' as const }))),
  ...{ currency: 'SEK', hasBankFile: false },
})

test('a company that pays in neither euros nor francs gets a list, and is told that no bank imports it', async () => {
  const user = userEvent.setup()
  const { answers } = signIn({
    'GET /api/payments/ready': () => json(inKronor(luc)),
    'POST /api/payments': (body) => {
      const one = listOf({ id: (body as Sent).id })
      answers['GET /api/payments/ready'] = () => json(inKronor())
      answers['GET /api/payments'] = () => json(batches(one))
      answers[`GET /api/payments/${one.id}/file`] = () => json({ code: 'UNKNOWN' }, 502)
      return json({ number: 12 }, 201)
    },
  })
  renderApp('/payments')
  const hint = 'No bank imports it: enter the payments in your e-banking yourself.'
  const make = await button('Download the payment list')
  expect(screen.getByText(hint)).toBeInTheDocument()
  expect(screen.queryByText(/bank file|Import it|test import/)).not.toBeInTheDocument()

  await user.click(make)
  // The same words on the payment that is prepared, whose list did not arrive.
  const payment = within(await screen.findByRole('region', { name: 'Payment 12' }))
  expect(payment.getByRole('button', { name: 'Download the payment list' })).toBeEnabled()
  expect(payment.getByText(hint)).toBeInTheDocument()
  expect(payment.getByText('payments-12.csv')).toBeInTheDocument()
  expect(screen.queryByText(/bank file|Import it|test import/)).not.toBeInTheDocument()
})

test('a list that was downloaded is asked about by what was entered in the e-banking, not by what was sent', async () => {
  const user = userEvent.setup()
  const again = { ...luc, reports: [{ ...reportOf(ZURICH, 12, 'Zurich client visit', 65_623) }] }
  const downloadedBatch = { number: 11, downloadedAt: '2026-03-18T12:00:00Z', fileKind: 'csv' }
  Object.assign(again.reports[0] ?? {}, { downloadedBatch })
  const one = listOf(downloaded)
  const payments = one.payments.map((paid) => ({ ...paid, accountStopped: paid.person.userId === LUC }))
  signIn({
    'GET /api/payments/ready': () => json(inKronor(again)),
    'GET /api/payments': () => json(batches({ ...one, payments })),
  })
  renderApp('/payments')
  expect(await button('Download the payment list')).toBeDisabled()
  expect(screen.getByText(/Make sure that nobody entered its payments in your e-banking/)).toBeInTheDocument()
  await user.click(await box('Nothing of payment 11 was entered in the e-banking'))
  expect(await button('Download the payment list')).toBeEnabled()

  const payment = within(screen.getByRole('region', { name: 'Payment 12' }))
  expect(payment.getByText(/so its payments may be in your e-banking/)).toBeInTheDocument()
  await user.click(payment.getByRole('button', { name: 'Cancel the payment' }))
  const dialog = within(screen.getByRole('dialog', { name: 'Cancel payment 12?' }))
  expect(dialog.getByRole('checkbox', { name: /^Nothing on the list was entered in your e-banking/ })).not.toBeChecked()
  expect(screen.queryByText(/sent to the bank|never sent/)).not.toBeInTheDocument()
})

const SENT = 'The file of payment 11 was never sent to the bank'
const ENTERED = 'Nothing of payment 11 was entered in the e-banking'
const EITHER = 'Nothing of payment 11 was sent to the bank or entered in the e-banking'

test.each([
  ['a list', 'csv', 'file', ENTERED, /nobody entered its payments in your e-banking/],
  ['a file', 'pain.001', 'list', SENT, /the old one was never sent/],
  ['both', 'pain.001+csv', 'file', EITHER, /nothing of it was sent to your bank or entered/],
  // From a server that does not say it yet.
  ['of an unknown kind', undefined, 'file', EITHER, /nothing of it was sent to your bank or entered/],
] as const)(
  'whoever pays again is asked about the payment before, which was %s, and not about the new one',
  async (_, fileKind, way, question, warning) => {
    const user = userEvent.setup()
    const downloadedBatch = { number: 11, downloadedAt: '2026-03-18T12:00:00Z', fileKind }
    const reports = [{ ...reportOf(ZURICH, 12, 'Zurich client visit', 65_623), downloadedBatch }]
    const earlier = batchOf({ ...downloaded, id: id('f11'), number: 11, state: 'cancelled', cancelReason: 'Moved' })
    signIn({
      'GET /api/payments/ready': () => json({ ...ready(), people: [{ ...luc, way, reports }] }),
      'GET /api/payments': () =>
        json({
          batches: [batchOf({ fileKind: way === 'file' ? 'pain.001' : 'csv' }), { ...earlier, fileKind }],
          next: null,
        }),
    })
    renderApp('/payments')
    const asked = await box(question)
    // Beside the new payment and in the one that is prepared.
    expect(screen.getAllByText(warning)).toHaveLength(2)
    const make = within(screen.getByRole('region', { name: 'To pay' })).getByRole('button', { name: /^Download the/ })
    expect(make).toBeDisabled()
    await user.click(asked)
    expect(make).toBeEnabled()
  },
)

test.each([
  [true, 1],
  [false, 0],
])('a list alone of a company in Zurich tells to leave the apostrophes out: %s', async (hasApostrophes, times) => {
  signIn({
    'GET /api/payments/ready': () => json(ready()),
    'GET /api/payments': () => json(batches(listOf({ currency: 'CHF', hasApostrophes }))),
  })
  renderApp('/payments')
  const payment = within(await screen.findByRole('region', { name: 'Payment 12' }))
  expect(payment.getByText(/No bank imports it/)).toBeInTheDocument()
  expect(
    payment.queryAllByText(/An apostrophe in front of a number in the list stops a spreadsheet from changing it/),
  ).toHaveLength(times)
})

/** The payment 12, once the account of Luc was held. */
const stopped = (more: Partial<Batch> = {}): Batch => {
  const one = batchOf(more)
  const payments = one.payments.map((paid) => ({ ...paid, accountStopped: paid.person.userId === LUC }))
  return { ...one, payments }
}

test('the file of a prepared payment does not leave once an account of it is on hold, and leaves once it is used again', async () => {
  const user = userEvent.setup()
  const his = {
    ...heldAccount,
    person: { userId: LUC, name: 'Luc Morel', email: 'luc@acme.test' },
    name: 'Luc Morel',
    ibanEnd: '2957',
  }
  const { answers } = signIn({
    'GET /api/payments': () => json(batches(batchOf())),
    [`GET /api/payments/${id('f12')}/file`]: () => {
      // The account was refused after the page was loaded.
      answers['GET /api/payments'] = () => json(batches(stopped()))
      return json({ code: 'ACCOUNT_STOPPED' }, 409)
    },
    'GET /api/bank-accounts/pending': () => json({ accounts: [], held: [his] }),
    [`POST /api/bank-accounts/${his.id}/use-again`]: () => {
      answers['GET /api/bank-accounts/pending'] = () => json(NONE_WAITS)
      answers['GET /api/payments'] = () => json(batches(batchOf()))
      return new Response(null, { status: 204 })
    },
  })
  renderApp('/payments')
  const payment = within(await screen.findByRole('region', { name: 'Payment 12' }))
  await user.click(payment.getByRole('button', { name: 'Download the bank file' }))
  expect(await screen.findByText(/was put on hold or replaced after it was prepared/)).toBeInTheDocument()
  expect(await payment.findByText(/The account used for Luc Morel was put on hold/)).toBeInTheDocument()
  expect(payment.getByText(/cannot be downloaded any more: cancel the payment/)).toBeInTheDocument()
  expect(payment.queryByRole('button', { name: /Download/ })).not.toBeInTheDocument()
  expect(payment.queryByRole('button', { name: 'Mark as reimbursed' })).not.toBeInTheDocument()
  expect(payment.getByRole('button', { name: 'Cancel the payment' })).toBeEnabled()
  expect(saved).toEqual([])

  await user.click(await button('Use the account ending in 2957 again'))
  await user.type(within(screen.getByRole('dialog')).getByLabelText('Your password'), 'right{Enter}')
  expect(await payment.findByRole('button', { name: 'Download the bank file' })).toBeEnabled()
  expect(payment.queryByText(/was put on hold or replaced/)).not.toBeInTheDocument()
})

test('a file that already left is given again beside a warning, once an account of it is on hold', async () => {
  signIn({ 'GET /api/payments': () => json(batches({ ...stopped(downloaded), companyAccountStopped: true })) })
  renderApp('/payments')
  const payment = within(await screen.findByRole('region', { name: 'Payment 12' }))
  expect(payment.getByText(/The account used for Luc Morel was put on hold/)).toBeInTheDocument()
  expect(payment.getByText(/The account of your company that it is paid from was put on hold/)).toBeInTheDocument()
  expect(payment.getByText(/already downloaded on .*so your bank may have it/)).toBeInTheDocument()
  expect(payment.getByRole('button', { name: 'Download again' })).toBeEnabled()
  expect(payment.getByRole('button', { name: 'Mark as reimbursed' })).toBeEnabled()
})

test('an account is not used again while a newer one waits, and the page says so', async () => {
  const user = userEvent.setup()
  signIn({
    'GET /api/bank-accounts/pending': () => json({ accounts: [], held: [heldAccount] }),
    [`POST /api/bank-accounts/${heldAccount.id}/use-again`]: () => json({ code: 'NEWER_ACCOUNT_WAITS' }, 409),
  })
  renderApp('/payments')
  await user.click(await button('Use the account ending in 7728 again'))
  const dialog = within(screen.getByRole('dialog', { name: 'Use this account again?' }))
  await user.type(dialog.getByLabelText('Your password'), 'right{Enter}')
  expect(await dialog.findByText(/A newer account was entered meanwhile/)).toBeInTheDocument()
  expect(screen.queryByText(/is used again\./)).not.toBeInTheDocument()
})

test('a payment whose file was downloaded is cancelled only with a reason and the word that it was not sent', async () => {
  const user = userEvent.setup()
  const one = batchOf(downloaded)
  const { answers, bodies } = signIn({
    'GET /api/payments': () => json(batches(one)),
    [`POST /api/payments/${one.id}/cancel`]: () => {
      const closed = { ...one, state: 'cancelled' as const, closedBy: jonas, closedAt: '2026-03-21T09:00:00Z' }
      answers['GET /api/payments'] = () => json(batches({ ...closed, cancelReason: 'Wrong day' }))
      return json(closed)
    },
  })
  renderApp('/payments')
  await user.click(await button('Cancel the payment'))
  const dialog = within(screen.getByRole('dialog', { name: 'Cancel payment 12?' }))
  const cancel = dialog.getByRole('button', { name: 'Cancel the payment' })
  expect(cancel).toBeDisabled()
  await user.type(dialog.getByLabelText('Reason'), 'Wrong day')
  expect(cancel).toBeDisabled()
  await user.click(dialog.getByRole('checkbox', { name: 'The file was not sent to the bank' }))
  await user.click(cancel)
  expect(await screen.findByRole('row', { name: /^Payment 12.*Wrong day.*Cancelled/ })).toBeInTheDocument()
  expect(bodies(`POST /api/payments/${one.id}/cancel`)).toEqual([{ notSent: true, reason: 'Wrong day' }])
})

test('a file that someone else downloaded meanwhile makes the cancelling ask whether it was sent', async () => {
  const user = userEvent.setup()
  const one = batchOf()
  const { answers, bodies } = signIn({
    'GET /api/payments': () => json(batches(one)),
    [`POST /api/payments/${one.id}/cancel`]: () => {
      answers['GET /api/payments'] = () => json(batches({ ...one, ...downloaded }))
      return json({ code: 'FILE_WAS_DOWNLOADED' }, 409)
    },
  })
  renderApp('/payments')
  await user.click(await button('Cancel the payment'))
  const dialog = within(screen.getByRole('dialog'))
  expect(dialog.queryByRole('checkbox')).not.toBeInTheDocument()
  await user.click(dialog.getByRole('button', { name: 'Cancel the payment' }))
  expect(await dialog.findByRole('checkbox', { name: 'The file was not sent to the bank' })).not.toBeChecked()
  expect(dialog.getByText(/^The file of this payment was downloaded/)).toBeInTheDocument()
  expect(bodies(`POST /api/payments/${one.id}/cancel`)).toEqual([{}])
})

test('what is wrong with the account of the company is said before anything is sent', async () => {
  signIn({ 'GET /api/payments/ready': () => json({ ...ready(luc), problems: ['debtor-town-missing'] }) })
  renderApp('/payments')
  expect(await screen.findByText(/^The town is missing.*Enter the account of your company again/)).toBeInTheDocument()
})

test('after a payment whose lists did not come, the page does not say that there is none', async () => {
  const user = userEvent.setup()
  const { answers } = signIn({
    'GET /api/payments/ready': () => json(ready(luc)),
    'POST /api/payments': (body) => {
      const { id } = body as Sent
      answers[`GET /api/payments/${id}/file`] = file
      answers['GET /api/payments'] = () => json({ code: 'UNKNOWN' }, 500)
      return json({ number: 12 }, 201)
    },
  })
  renderApp('/payments')
  expect(await screen.findByText('This is your first payment file')).toBeInTheDocument()
  await user.click(await button('Download the bank file'))
  const earlier = within(await screen.findByRole('region', { name: 'Earlier payments' }))
  expect(earlier.getByRole('alert')).toBeInTheDocument()
  // Nobody knows now whether it is the first one.
  expect(screen.queryByText('This is your first payment file')).not.toBeInTheDocument()
  answers['GET /api/payments'] = () => json(batches(batchOf()))
  await user.click(earlier.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByRole('region', { name: 'Payment 12' })).toBeInTheDocument()
  expect(screen.queryByRole('region', { name: 'Earlier payments' })).not.toBeInTheDocument()
})

test('a prepared payment shows the report that lowers what somebody gets', async () => {
  signIn({ 'GET /api/payments': () => json(batches(batchOf())) })
  renderApp('/payments')
  const payment = within(await screen.findByRole('region', { name: 'Payment 12' }))
  expect(payment.getByRole('row', { name: /^Luc Morel/ })).toHaveTextContent(
    /No\. 12.*Less CHF.39\.00: no\. 14.*CHF 656\.23/,
  )
  expect(payment.getByRole('row', { name: /^Camille Roux/ })).not.toHaveTextContent('Less')
})

test('cancelling a payment names whoever was to be paid another way', async () => {
  const user = userEvent.setup()
  const inFile = batchOf().payments.slice(1)
  const other = batchOf({ id: id('f13'), number: 13, payments: inFile, total: 65_623 })
  signIn({ 'GET /api/payments': () => json(batches(batchOf(), other)) })
  renderApp('/payments')
  const cancelling = async (number: number) => {
    const payment = within(await screen.findByRole('region', { name: `Payment ${number}` }))
    await user.click(payment.getByRole('button', { name: 'Cancel the payment' }))
    return within(screen.getByRole('dialog', { name: `Cancel payment ${number}?` }))
  }
  const first = await cancelling(12)
  expect(first.getByText(/may have their money already: Camille Roux, CHF.234\.00\./)).toBeInTheDocument()
  await user.click(first.getByRole('button', { name: 'Keep the payment' }))
  expect((await cancelling(13)).queryByText(/may have their money already/)).not.toBeInTheDocument()
})

test('whoever marks a payment as reimbursed is not counted among those who are told', async () => {
  const user = userEvent.setup()
  const [first] = batchOf().payments
  const own = { ...(first as Batch['payments'][number]), person: jonas }
  const lists: Record<string, Batch> = {
    f12: batchOf({ payments: [...batchOf().payments, own] }),
    f13: batchOf({ id: id('f13'), number: 13, payments: [own], ...downloaded }),
  }
  const { answers } = signIn({ 'GET /api/payments': () => json(batches(...Object.values(lists))) })
  lists.f12 = { ...(lists.f12 as Batch), ...downloaded }
  for (const [end, one] of Object.entries(lists)) {
    answers[`POST /api/payments/${one.id}/reimbursed`] = () => {
      const closed = { ...one, state: 'reimbursed' as const, closedBy: jonas, closedAt: '2026-03-21T09:00:00Z' }
      lists[end] = closed
      return json(closed)
    }
  }
  renderApp('/payments')
  const mark = async (number: number) => {
    const payment = within(await screen.findByRole('region', { name: `Payment ${number}` }))
    await user.click(payment.getByRole('button', { name: 'Mark as reimbursed' }))
    const dialog = within(screen.getByRole('dialog'))
    const text = screen.getByRole('dialog').textContent
    await user.click(dialog.getByRole('checkbox'))
    await user.click(dialog.getByRole('button', { name: 'Mark as reimbursed' }))
    return text
  }
  expect(await mark(12)).toMatch(/2 people get an email/)
  expect(await screen.findByText('Payment 12 is marked as reimbursed. 2 people are told.')).toBeInTheDocument()
  expect(await mark(13)).toMatch(/Nobody else is in it/)
  expect(await screen.findByText('Payment 13 is marked as reimbursed.')).toBeInTheDocument()
})

test.each([
  ['Confirm the IBAN of Nadia Haas', 'Confirm the IBAN', 'confirm'],
  ['This is not right: Nadia Haas', 'Refuse the IBAN', 'refuse'],
])('when somebody decided first about an account, the lists are read again (%s)', async (opener, action, route) => {
  const user = userEvent.setup()
  const { answers } = signIn({
    'GET /api/bank-accounts/pending': () => json({ accounts: [newIban], held: [] }),
    [`POST /api/bank-accounts/${newIban.id}/${route}`]: () => {
      answers['GET /api/bank-accounts/pending'] = () => json(NONE_WAITS)
      answers['GET /api/payments/ready'] = () => json(ready({ ...nadia, account: confirmed('4410'), problems: [] }))
      return json({ code: 'ALREADY_DECIDED' }, 409)
    },
  })
  renderApp('/payments')
  await user.click(await button(opener))
  const dialog = within(screen.getByRole('dialog'))
  if (route === 'confirm') await user.type(dialog.getByLabelText('Your password'), 'right')
  await user.click(dialog.getByRole('button', { name: action }))
  expect(await screen.findByText(/^Someone else decided about this account first/)).toBeInTheDocument()
  expect(await box('Nadia Haas')).toBeChecked()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(screen.queryByRole('region', { name: 'Nadia Haas has a new IBAN' })).not.toBeInTheDocument()
})

test('nothing to pay leads to the exports', async () => {
  signIn({ 'GET /api/payments/ready': () => json(ready()) })
  renderApp('/payments')
  expect(await screen.findByText('Nobody waits for money')).toBeInTheDocument()
  expect(screen.queryByText(/test import/)).not.toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Go to the exports' })).toHaveAttribute('href', '/exports')
})

test.each(['en', 'fr', 'de', 'it'])('the page passes the accessibility rules (%s)', async (language) => {
  const closed = { closedBy: jonas, closedAt: '2026-03-21T09:00:00Z' }
  signIn({
    'GET /api/bank-accounts/pending': () =>
      json({
        accounts: [newIban, { ...newIban, id: id('b02'), person: null, name: 'Acme AG' }],
        held: [heldAccount, { ...heldAccount, id: id('b04'), person: null, name: 'Acme AG' }],
      }),
    'GET /api/payments': () =>
      json(batches(batchOf(downloaded), batchOf({ ...closed, id: id('f11'), number: 11, state: 'cancelled' }))),
  })
  await i18n.changeLanguage(language)
  renderApp('/payments')
  await waitFor(() => expect(screen.getAllByRole('table')).toHaveLength(3))
  expect(screen.getByRole('main')).not.toHaveTextContent('accounting.')
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
})

/** Someone with this many expenses that were sent alone, each of CHF 1.00. */
const withMany = (index: number, name: string, count: number): Person => ({
  ...{ ...inOrder, userId: id(`d0${index}`), name, total: count * 100, account: confirmed('0001') },
  reports: Array.from({ length: count }, (_, each) => reportOf(`${name} ${each}`, each + 1, `Lunch ${each}`, 100)),
})
const [ANNA, BRUNO, CHIARA] = ['Anna Frei', 'Bruno Sutter', 'Chiara Conti']

test('of more reports than one payment takes, only the people who fit are ticked, and the page says it', async () => {
  const user = userEvent.setup()
  const everyone = ready(withMany(1, ANNA, 600), withMany(2, BRUNO, 500), withMany(3, CHIARA, 400))
  const { sent } = signIn({
    'GET /api/payments/ready': () => json(everyone),
    'POST /api/payments': () => json({ code: 'TOO_MANY' }, 422),
  })
  renderApp('/payments')
  expect(await box(ANNA)).toBeChecked()
  expect(await box(CHIARA)).toBeChecked()
  // A thousand reports are in already.
  expect(await box(BRUNO)).not.toBeChecked()
  expect(await box(BRUNO)).toBeDisabled()
  expect(screen.getByRole('row', { name: /^Total/ })).toHaveTextContent('CHF 1’000.00')
  expect(screen.getByText(/at most 1’000 reports.*second payment/)).toBeInTheDocument()
  // To pay him another way brings him in only where there is room.
  await user.click(await box(`Pay another way: ${BRUNO}`))
  expect(await box(BRUNO)).not.toBeChecked()
  expect(await box(ANNA)).toBeChecked()

  await user.click(await box(CHIARA))
  expect(await box(BRUNO)).toBeDisabled()
  await user.click(await box(ANNA))
  await user.click(await box(BRUNO))
  await user.click(await box(CHIARA))
  expect(await box(BRUNO)).toBeChecked()
  expect(await box(ANNA)).toBeDisabled()

  await user.click(await button('Download the bank file'))
  expect(await screen.findByText(/too much for one payment/)).toBeInTheDocument()
  expect(sent().map(({ reportIds }) => reportIds.length)).toEqual([900])
}, 30_000)

test('someone with more reports than one payment takes is paid the first of them', async () => {
  const user = userEvent.setup()
  const anna = withMany(1, ANNA, 1_200)
  const debt = reportOf('debt', 1_300, 'Taxi in Basel', -5_000)
  const { sent } = signIn({
    'GET /api/payments/ready': () => json(ready({ ...anna, total: 115_000, reports: [...anna.reports, debt] })),
    'POST /api/payments': () => json({ code: 'TOO_MANY' }, 422),
  })
  renderApp('/payments')
  expect(await box(ANNA)).toBeChecked()
  // 999 lunches less the reversal, which has to be in it.
  expect(screen.getByRole('row', { name: /^Total/ })).toHaveTextContent('CHF 949.00')
  expect(screen.getByText(/second payment/)).toBeInTheDocument()
  await user.click(await button('Download the bank file'))
  await waitFor(() => expect(sent()).toHaveLength(1))
  expect(sent()[0]?.reportIds).toHaveLength(1_000)
  expect(sent()[0]?.reportIds).toContain('debt')
}, 30_000)

test('a payment of as many reports as it can take has nothing more to say', async () => {
  signIn({ 'GET /api/payments/ready': () => json(ready(withMany(1, ANNA, 600), withMany(2, BRUNO, 400))) })
  renderApp('/payments')
  expect(await box(BRUNO)).toBeChecked()
  expect(screen.queryByText(/second payment/)).not.toBeInTheDocument()
}, 30_000)

const AMERICAN = {
  ...{ country: 'US', bankCode: '021000021', branchCode: '', accountNumber: '00123456789', bankName: 'First Bank' },
  accountType: 'checking',
}
const IN_KENYA = {
  'GET /api/companies/current': () =>
    json({ name: 'Savanna Ltd', country: 'KE', currency: 'KES', timeZone: 'Africa/Nairobi' }),
}

test('a file for the bank and a list beside it: the page says who is in which, before and after', async () => {
  const user = userEvent.setup()
  const abroad: Person = { ...camille, way: 'list', problems: [], account: confirmed('6789') }
  const { answers } = signIn({
    'GET /api/payments/ready': () => json(ready(luc, abroad)),
    'POST /api/payments': (body) => {
      const { id } = body as Sent
      const ways = { [LUC]: 'file', [CAMILLE]: 'list' } as const
      const payments = batchOf().payments.map((one) => ({
        ...{ ...one, byHand: false, ibanEnd: '6789' },
        way: ways[one.person.userId] ?? null,
      }))
      const both = batchOf({ id, fileKind: 'pain.001+csv', hasApostrophes: true, payments })
      answers['GET /api/payments/ready'] = () => json(ready())
      answers['GET /api/payments'] = () => json(batches(both))
      answers[`GET /api/payments/${id}/file`] = () => {
        answers['GET /api/payments'] = () => json(batches({ ...both, ...downloaded }))
        return new Response('PK', { headers: { 'content-disposition': 'attachment; filename="payments-12.zip"' } })
      }
      return json({ number: 12 }, 201)
    },
  })
  renderApp('/payments')
  expect(await screen.findByRole('row', { name: /^Camille Roux/ })).toHaveTextContent('Ends in 6789 From the list')
  expect(screen.getByRole('row', { name: /^Luc Morel/ })).not.toHaveTextContent('From the list')
  expect(screen.getByText(/^People in the bank file: 1\. In the list: 1\./)).toBeInTheDocument()
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  await user.click(await button('Download the bank file and the list'))

  const payment = within(await screen.findByRole('region', { name: 'Payment 12' }))
  await waitFor(() => expect(saved).toEqual(['payments-12.zip']))
  expect(payment.getByText('payments-12.zip')).toBeInTheDocument()
  expect(payment.getByText('People in the bank file: 1. In the list: 1.')).toBeInTheDocument()
  expect(payment.getByText(/No bank imports the list.*An apostrophe in front of a number/)).toBeInTheDocument()
  await user.click(payment.getByRole('button', { name: 'Cancel the payment' }))
  expect(await box('The bank file was not sent, and nothing on the list was entered')).toBeInTheDocument()
})

test('a company without an account pays everyone another way with one press, and closes the payment', async () => {
  const user = userEvent.setup()
  const none = { ...ready({ ...luc, way: null }, nadia), companyAccount: { state: 'none', ibanEnd: null } }
  const { sent, answers } = signIn({
    ...IN_KENYA,
    'GET /api/payments/ready': () =>
      json({ ...none, currency: 'KES', hasBankFile: false, problems: ['COMPANY_ACCOUNT_MISSING'] }),
    'POST /api/payments': (body) => {
      const { id } = body as Sent
      const payments = batchOf().payments.map((one) => ({ ...one, byHand: true, ibanEnd: null, way: 'hand' as const }))
      const byHand = batchOf({ id, currency: 'KES', fileKind: 'csv', hasFile: false, payments })
      answers['GET /api/payments/ready'] = () => json({ ...ready(), currency: 'KES', hasBankFile: false })
      answers['GET /api/payments'] = () => json(batches(byHand))
      return json({ number: 12 }, 201)
    },
  })
  renderApp('/payments')
  expect(await button('Download the payment list')).toBeDisabled()
  expect(screen.getByText(/Without it, you can still pay everyone another way/)).toBeInTheDocument()
  await user.click(await button('Pay everyone another way'))
  expect(await box('Pay another way: Nadia Haas')).toBeChecked()
  await user.click(await button('Prepare the payment'))
  await waitFor(() => expect(sent()).toHaveLength(1))
  expect(sent()[0]?.byHand).toEqual([LUC, NADIA].sort())
  expect(await button('Mark as reimbursed')).toBeEnabled()
  expect(screen.queryByText(/bank file|payments-12/)).not.toBeInTheDocument()
})

test('a company in Nairobi enters its account with the numbers that it has, and can have an IBAN', async () => {
  const user = userEvent.setup()
  const { bodies } = signIn({
    ...IN_KENYA,
    'GET /api/payments/ready': () =>
      json({ ...ready(), companyAccount: { state: 'none', ibanEnd: null }, currency: 'KES', hasBankFile: false }),
    'PUT /api/company-account': () => json({ confirmed: null, pending: null, refused: null, held: null }),
  })
  renderApp('/payments')
  await user.click(await button('Enter the account'))
  const dialog = within(screen.getByRole('dialog', { name: 'Account of your company' }))
  expect(dialog.getByLabelText('Country of the bank')).toHaveValue('KE')
  expect(dialog.queryByLabelText('IBAN')).not.toBeInTheDocument()
  await user.type(dialog.getByLabelText('Name of the bank'), 'Bank of Nairobi')
  await user.type(dialog.getByLabelText(/^Bank code/), '01094')
  await user.type(dialog.getByLabelText('Account number'), '0110 2987')
  await user.type(dialog.getByLabelText('Account number once more'), '0110 2978')
  // There are no post codes in many countries.
  await user.type(dialog.getByLabelText('Town'), 'Nairobi')
  await user.type(dialog.getByLabelText('Your password'), 'secret')
  await user.click(dialog.getByRole('button', { name: 'Save the account' }))
  expect(dialog.getByLabelText('Account number once more')).toHaveFocus()
  expect(dialog.getByText(/The two numbers are not the same/)).toBeInTheDocument()
  expect(bodies('PUT /api/company-account')).toEqual([])
  await user.clear(dialog.getByLabelText('Account number once more'))
  await user.type(dialog.getByLabelText('Account number once more'), '0110 2987')
  await user.click(dialog.getByRole('button', { name: 'Save the account' }))
  await waitFor(() =>
    expect(bodies('PUT /api/company-account')).toEqual([
      {
        national: { country: 'KE', bankCode: '01094', accountNumber: '0110 2987', bankName: 'Bank of Nairobi' },
        name: 'Savanna Ltd',
        address: { postCode: '', town: 'Nairobi', country: 'KE' },
        password: 'secret',
      },
    ]),
  )
})

test('an account without an IBAN is shown with each of its numbers, and is not called an IBAN', async () => {
  const user = userEvent.setup()
  const waiting = { ...newIban, iban: '021000021 / 00123456789', national: AMERICAN }
  const { bodies } = signIn({
    'GET /api/bank-accounts/pending': () => json({ accounts: [waiting], held: [] }),
    [`POST /api/bank-accounts/${newIban.id}/confirm`]: () => new Response(null, { status: 204 }),
  })
  renderApp('/payments')
  const account = within(await screen.findByRole('region', { name: 'Nadia Haas has a new bank account' }))
  for (const shown of ['00123456789', 'Routing number', '021000021', 'First Bank', 'United States', 'Checking'])
    expect(account.getByText(shown)).toBeInTheDocument()
  expect(account.queryByText(/IBAN/)).not.toBeInTheDocument()
  await user.click(account.getByRole('button', { name: 'Confirm the account of Nadia Haas' }))
  const dialog = within(screen.getByRole('dialog', { name: 'Confirm this account?' }))
  expect(dialog.getByText('Nadia Haas: from now on, payments use account 00123456789.')).toBeInTheDocument()
  await user.type(dialog.getByLabelText('Your password'), 'secret')
  await user.click(dialog.getByRole('button', { name: 'Confirm the account' }))
  await waitFor(() => expect(bodies(`POST /api/bank-accounts/${newIban.id}/confirm`)).toHaveLength(1))
})
