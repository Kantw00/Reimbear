import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import { acme, eve, signedInAsAda } from '../../../test/acme-answers.ts'
import { held, json, mockApi } from '../../../test/api-mock.ts'
import { axeViolations } from '../../../test/axe.ts'
import { renderApp } from '../../../test/render-app.tsx'

const LAW = 'https://www.fedlex.admin.ch/eli/cc/27/317_321_377/de'
const NOTHING = { retentionYears: 10, reports: 0, others: 0, dueSince: null, leavers: [] }
const DUE = { ...NOTHING, reports: 12, others: 3, dueSince: '2025-01-01' }
const left = (more: object = {}) => ({
  ...{ userId: eve.userId, name: eve.name, email: eve.email, reports: 1, expenses: 3, receipts: 2, erasable: true },
  ...more,
})
const settings = (retentionYears = 10, confirmed = true) => ({
  ...{ country: 'CH', currency: 'CHF', retentionYears },
  countryRules: {
    ...{ checked: false, retentionYears: 10 },
    sources: [
      { topic: 'vat', url: 'https://vat.example/a', readOn: '2026-12-26', confirmed: true },
      { topic: 'retention', url: LAW, readOn: '2026-12-26', confirmed },
    ],
  },
})

type Answers = Parameters<typeof mockApi>[0]

/** The page, for a company with this old data. An array gives one answer after the other, and then the last one. */
function open(retention: object | object[], more: Answers = {}) {
  const answers = [retention].flat()
  const { calls } = mockApi({
    ...signedInAsAda,
    'GET /api/accounting-settings': () => json(settings()),
    'GET /api/privacy/retention': () => json(answers.length > 1 ? answers.shift() : answers[0]),
    ...more,
  })
  const app = renderApp('/settings/company')
  const sent = () => calls.filter(({ key }) => key.startsWith('POST'))
  return { ...app, sent, user: userEvent.setup() }
}

const throughSso: Answers = {
  'GET /api/session': async () =>
    json({ ...(await signedInAsAda['GET /api/session']().json()), method: 'saml', ssoCompanyId: acme.id }),
}
const part = async () => within(await screen.findByRole('region', { name: 'Old data' }))
const inDialog = () => within(screen.getByRole('dialog'))
const messages = () => screen.getByRole('region', { name: 'Notifications' })
const erased = (reports: number, more: boolean) => json({ reports, expenses: reports * 2, receipts: reports, more })

const saved: string[] = []
beforeEach(() => {
  saved.length = 0
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    saved.push(this.download)
  })
})
const zip = () =>
  new Response('content', { headers: { 'content-disposition': 'attachment; filename="personal-data.zip"' } })

test('the page says how long, by which law, how much is past it and since when', async () => {
  const { container } = open({ ...DUE, leavers: [left()] })
  const old = await part()
  expect(await old.findByText(/^The law of Switzerland asks to keep receipts for 10 years/)).toBeInTheDocument()
  expect(old.getByRole('link', { name: 'fedlex.admin.ch' })).toHaveAttribute('href', LAW)
  expect(old.getByText(/^Acme keeps them just as long\..* never a shorter one, under Rules:/)).toBeInTheDocument()
  const where = old.getByRole('link', { name: 'How long receipts are kept' })
  expect(where).toHaveAttribute('href', '/settings/rules#retention')
  expect(
    old.getByText('Past this period: 12 reports and 3 other items, the oldest since 1 January 2025.'),
  ).toBeInTheDocument()
  expect(await axeViolations(container, { wholePage: true })).toEqual([])
})

test('a longer period of the company is said, and a country that could not be confirmed too', async () => {
  open({ ...NOTHING, retentionYears: 12 }, { 'GET /api/accounting-settings': () => json(settings(12, false)) })
  const old = await part()
  expect(await old.findByText(/^We could not confirm how long the law of Switzerland/)).toBeInTheDocument()
  expect(old.queryByRole('link', { name: 'fedlex.admin.ch' })).not.toBeInTheDocument()
  expect(old.getByText(/^Acme chose to keep them longer: 12 years\./)).toBeInTheDocument()
  expect(old.getByText('Nothing is past this period.')).toBeInTheDocument()
  expect(old.getByText('Nobody has left Acme.')).toBeInTheDocument()
  expect(old.queryByRole('button')).not.toBeInTheDocument()
})

test('without a period, the page says that nothing is erased, and where the period is entered', async () => {
  const inKenya = (retentionYears: number | null) => ({
    ...{ country: 'KE', currency: 'KES', timeZone: 'Africa/Nairobi', retentionYears },
    countryRules: { checked: false, retentionYears: null, sources: [] },
  })
  open({ ...NOTHING, retentionYears: null }, { 'GET /api/accounting-settings': () => json(inKenya(null)) })
  const old = await part()
  expect(await old.findByText(/^Nothing is erased until you enter .* no rules for Kenya/)).toBeInTheDocument()
  expect(old.getByRole('link', { name: 'How long receipts are kept' })).toBeInTheDocument()
  expect(old.queryByText(/past this period/)).not.toBeInTheDocument()
  expect(old.queryByText(/The law of|null/)).not.toBeInTheDocument()
  cleanup()

  open({ ...DUE, retentionYears: 7 }, { 'GET /api/accounting-settings': () => json(inKenya(7)) })
  const own = await part()
  expect(await own.findByText(/^Acme keeps receipts for 7 years\./)).toBeInTheDocument()
  expect(own.getByRole('button', { name: 'Erase' })).toBeInTheDocument()
})

test('the erasure says first what goes and what stays, then goes on in batches with the numbers of each', async () => {
  const second = held(() => erased(5, false))
  const batches = [() => erased(7, true), second.answer]
  const { user, sent } = open([DUE, { ...DUE, reports: 5, others: 4 }, NOTHING], {
    'POST /api/privacy/erase': () => batches.shift()?.() ?? json({}, 500),
  })
  await user.click(await (await part()).findByRole('button', { name: 'Erase' }))
  const dialog = screen.getByRole('dialog', { name: 'Erase what is past its period?' })
  expect(dialog).toHaveTextContent(/12 reports and 3 other items/)
  expect(dialog).toHaveTextContent(/ErasedReceipts/)
  expect(dialog).toHaveTextContent(/KeptAmounts/)
  expect(dialog).toHaveTextContent(/This cannot be undone/)

  await user.click(inDialog().getByRole('button', { name: 'Erase for good' }))
  expect(inDialog().getByLabelText('Your password')).toHaveAccessibleDescription(/Type the password/)
  expect(sent()).toEqual([])

  await user.type(inDialog().getByLabelText('Your password'), 'the password')
  await user.click(inDialog().getByRole('button', { name: 'Erase for good' }))
  const progress = await inDialog().findByRole('progressbar', { name: '7 of 12 reports erased' })
  expect(progress).toHaveAttribute('value', '7')
  second.release()
  await waitFor(() => expect(messages()).toHaveTextContent('Erased: 12 reports, 24 expenses and 12 receipts.'))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(await (await part()).findByText('Nothing is past this period.')).toBeInTheDocument()
  expect(sent().map(({ body }) => body)).toEqual([
    { reports: 12, others: 3, password: 'the password' },
    { reports: 5, others: 4, password: 'the password' },
  ])
})

test('an erasure that is stopped ends with its batch, and says what is gone', async () => {
  const first = held(() => erased(7, true))
  const { user, sent } = open([DUE, { ...DUE, reports: 5 }], { 'POST /api/privacy/erase': first.answer })
  await user.click(await (await part()).findByRole('button', { name: 'Erase' }))
  await user.type(inDialog().getByLabelText('Your password'), 'the password{Enter}')
  await inDialog().findByRole('progressbar')
  await user.click(inDialog().getByRole('button', { name: 'Cancel' }))
  expect(inDialog().getByText('It stops after this batch.')).toBeInTheDocument()
  first.release()
  await waitFor(() => expect(messages()).toHaveTextContent('Erased: 7 reports, 14 expenses and 7 receipts.'))
  expect(await (await part()).findByText(/: 5 reports and 3 other items/)).toBeInTheDocument()
  expect(sent()).toHaveLength(1)
})

test('nothing more is erased once the person has left the page', async () => {
  const first = held(() => erased(7, true))
  const { user, sent, router } = open(DUE, { 'POST /api/privacy/erase': first.answer })
  await user.click(await (await part()).findByRole('button', { name: 'Erase' }))
  await user.type(inDialog().getByLabelText('Your password'), 'the password{Enter}')
  await inDialog().findByRole('progressbar')
  await act(() => router.navigate('/account'))
  first.release()
  await waitFor(() => expect(messages()).toHaveTextContent('Erased: 7 reports, 14 expenses and 7 receipts.'))
  expect(sent().map(({ company }) => company)).toEqual([acme.id])
})

test('numbers that changed meanwhile are shown before anything is erased', async () => {
  const { user, sent } = open([DUE, { ...DUE, reports: 13 }], {
    'POST /api/privacy/erase': () => json({ code: 'CHANGED_MEANWHILE' }, 409),
  })
  await user.click(await (await part()).findByRole('button', { name: 'Erase' }))
  await user.type(inDialog().getByLabelText('Your password'), 'the password{Enter}')
  expect(await inDialog().findByText(/^The numbers changed meanwhile/)).toBeInTheDocument()
  await waitFor(() => expect(screen.getByRole('dialog')).toHaveTextContent(/13 reports and 3 other items/))
  expect(sent()).toHaveLength(1)
})

/** An erasure of 12 reports whose first batch takes 7, and whose second is refused. Then there is this. */
async function halfDone(refusal: () => Response, left: () => Response, more: Answers = {}) {
  const batches = [() => erased(7, true), refusal]
  const numbers = [() => json(DUE), () => json({ ...DUE, reports: 5 }), left]
  const opened = open(DUE, {
    'GET /api/privacy/retention': () => (numbers.shift() ?? left)(),
    'POST /api/privacy/erase': () => (batches.shift() ?? (() => erased(5, false)))(),
    ...more,
  })
  await opened.user.click(await (await part()).findByRole('button', { name: 'Erase' }))
  const password = inDialog().queryByLabelText('Your password')
  if (password) await opened.user.type(password, 'the password')
  await opened.user.click(inDialog().getByRole('button', { name: 'Erase for good' }))
  expect(
    await inDialog().findByText(/^Already erased for good: 7 reports, 14 expenses and 7 receipts\./),
  ).toBeInTheDocument()
  expect(inDialog().queryByRole('progressbar')).not.toBeInTheDocument()
  return opened
}
const refusal = (code: string, status: number) => () => json({ code }, status)
const five = () => json({ ...DUE, reports: 5 })

test('a batch that fails leaves in view what is gone and what is left, and the rest can follow', async () => {
  const { user, sent } = await halfDone(refusal('UNKNOWN', 502), five)
  expect(screen.getByRole('dialog')).toHaveTextContent(/This is about 5 reports and 3 other items/)
  expect(screen.getByRole('dialog')).toHaveTextContent(/Something went wrong/)
  await user.click(inDialog().getByRole('button', { name: 'Erase for good' }))
  await waitFor(() => expect(messages()).toHaveTextContent('Erased: 12 reports, 24 expenses and 12 receipts.'))
  expect(sent().at(-1)?.body).toMatchObject({ reports: 5, others: 3 })
})

test('when only the answer of the last batch was lost, nothing is left to erase', async () => {
  const { user, sent } = await halfDone(refusal('UNKNOWN', 502), () => json(NOTHING))
  expect(screen.getByRole('dialog')).toHaveTextContent(/Nothing is past this period/)
  expect(inDialog().getByRole('button', { name: 'Erase for good' })).toBeDisabled()
  await user.type(inDialog().getByLabelText('Your password'), '{Enter}')
  expect(sent()).toHaveLength(2)
  await user.click(inDialog().getByRole('button', { name: 'Cancel' }))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

test('a sign-in that gets too old between two batches does not hide what is gone', async () => {
  await halfDone(refusal('PROOF_NEEDED', 403), five, throughSso)
  expect(inDialog().getByRole('button', { name: 'Sign in again' })).toBeInTheDocument()
  expect(screen.getByRole('dialog')).toHaveTextContent(/This is about 5 reports and 3 other items/)
})

test('numbers that change between two batches are shown with what is gone', async () => {
  await halfDone(refusal('CHANGED_MEANWHILE', 409), () => json({ ...DUE, reports: 6 }))
  expect(inDialog().getByText(/^The numbers changed meanwhile/)).toBeInTheDocument()
  expect(screen.getByRole('dialog')).toHaveTextContent(/This is about 6 reports and 3 other items/)
})

test('what is gone is still said when the numbers cannot be loaded any more', async () => {
  await halfDone(refusal('UNKNOWN', 502), refusal('UNKNOWN', 502))
  expect(screen.getByRole('dialog')).toHaveTextContent(/How much is left could not be loaded/)
  expect(inDialog().getByRole('button', { name: 'Erase for good' })).toBeDisabled()
})

test('a wrong password is said at its field', async () => {
  const { user } = open(DUE, { 'POST /api/privacy/erase': () => json({ code: 'INVALID_CREDENTIALS' }, 403) })
  await user.click(await (await part()).findByRole('button', { name: 'Erase' }))
  const password = inDialog().getByLabelText('Your password')
  await user.type(password, 'wrong{Enter}')
  await waitFor(() => expect(password).toHaveAccessibleDescription(/This password is not right/))
})

test('with single sign-on, a sign-in that is too old is asked for again', async () => {
  const { user, location } = open(DUE, {
    ...throughSso,
    'POST /api/privacy/erase': () => json({ code: 'PROOF_NEEDED' }, 403),
  })
  await user.click(await (await part()).findByRole('button', { name: 'Erase' }))
  expect(inDialog().queryByLabelText('Your password')).not.toBeInTheDocument()
  await user.click(inDialog().getByRole('button', { name: 'Erase for good' }))
  await user.click(await inDialog().findByRole('button', { name: 'Sign in again' }))
  expect(location()).toBe('/sign-in?again=1&return_to=%2Fsettings%2Fcompany')
})

test('of someone who has left, what was never sent is erased', async () => {
  const { user, sent } = open(
    [
      { ...NOTHING, leavers: [left()] },
      { ...NOTHING, leavers: [left({ reports: 0, erasable: false })] },
    ],
    { 'POST /api/privacy/erase': () => json({ reports: 1, expenses: 3, receipts: 2, more: false }) },
  )
  const old = await part()
  expect(await old.findByRole('row', { name: /Eve Employee/ })).toHaveTextContent('1 report, 3 expenses and 2 receipts')
  await user.click(old.getByRole('button', { name: 'Erase what Eve Employee (eve@acme.test) never sent' }))
  expect(screen.getByRole('dialog', { name: 'Erase what Eve Employee (eve@acme.test) never sent?' })).toHaveTextContent(
    /What was sent stays/,
  )
  await user.type(inDialog().getByLabelText('Your password'), 'the password{Enter}')
  await waitFor(() => expect(messages()).toHaveTextContent('What Eve Employee (eve@acme.test) never sent is erased.'))
  expect(sent().map(({ body }) => body)).toEqual([{ userId: eve.userId, password: 'the password' }])
  await waitFor(() => expect(old.queryByRole('button', { name: /^Erase what/ })).not.toBeInTheDocument())
  expect(old.getByRole('row', { name: /Eve Employee/ })).toHaveTextContent('Nothing')
})

test('two people of the same name who have left are told apart wherever one of them is chosen', async () => {
  const [one, other] = ['olga@acme.test', 'olga.b@acme.test']
  const olga = (userId: string, email: string) => left({ userId, email, name: 'Olga' })
  const { user, sent } = open(
    { ...NOTHING, leavers: [olga(acme.id, one), olga(eve.userId, other)] },
    { 'POST /api/privacy/erase': () => json({ reports: 1, expenses: 3, receipts: 2, more: false }) },
  )
  const old = await part()
  expect(await old.findByRole('row', { name: /Olga ?olga@acme\.test/ })).toBeInTheDocument()
  expect(old.getByRole('row', { name: /Olga ?olga\.b@acme\.test/ })).toBeInTheDocument()
  await user.click(old.getByRole('button', { name: `Download the data of Olga (${one})` }))
  expect(screen.getByRole('dialog', { name: `Download the data of Olga (${one})?` })).toBeInTheDocument()
  await user.click(inDialog().getByRole('button', { name: 'Cancel' }))
  await user.click(old.getByRole('button', { name: `Erase what Olga (${other}) never sent` }))
  expect(screen.getByRole('dialog', { name: `Erase what Olga (${other}) never sent?` })).toBeInTheDocument()
  await user.type(inDialog().getByLabelText('Your password'), 'the password{Enter}')
  await waitFor(() => expect(messages()).toHaveTextContent(`What Olga (${other}) never sent is erased.`))
  expect(sent().map(({ body }) => body)).toEqual([{ userId: eve.userId, password: 'the password' }])
})

test('the data of someone who has left is downloaded for them, also when nothing can be erased', async () => {
  const settingsOnly = left({ userId: acme.id, name: 'Sam Settings', reports: 0, expenses: 0, receipts: 0 })
  const nothing = left({ reports: 0, expenses: 0, receipts: 0, erasable: false })
  const { user, sent } = open(
    { ...NOTHING, leavers: [settingsOnly, nothing] },
    { [`POST /api/privacy/leavers/${eve.userId}/export`]: zip },
  )
  const old = await part()
  expect(await old.findByRole('row', { name: /Sam Settings/ })).toHaveTextContent('Settings and notices')
  await user.click(old.getByRole('button', { name: 'Download the data of Eve Employee (eve@acme.test)' }))
  expect(screen.getByRole('dialog')).toHaveTextContent(/The activity log says that you downloaded it/)
  await user.type(inDialog().getByLabelText('Your password'), 'the password{Enter}')
  await waitFor(() => expect(saved).toEqual(['personal-data.zip']))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(sent().map(({ body }) => body)).toEqual([{ password: 'the password' }])
})

test('old data that cannot be loaded does not take the rest of the page away', async () => {
  open(DUE, { 'GET /api/privacy/retention': () => json({ code: 'UNKNOWN' }, 500) })
  expect(await (await part()).findByRole('button', { name: 'Try again' })).toBeInTheDocument()
  expect(await screen.findByRole('textbox', { name: 'Company name' })).toBeInTheDocument()
})
