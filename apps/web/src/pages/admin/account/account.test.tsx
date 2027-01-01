import type { Role } from '@reimbear/core'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { json, mockApi } from '../../../../test/api-mock.ts'
import { axeViolations } from '../../../../test/axe.ts'
import { changesIn, signedIn } from '../../../../test/company-api.ts'
import { renderApp } from '../../../../test/render-app.tsx'

// The days of the samples are of this year.
beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-20T12:00:00Z') }))
afterEach(() => void vi.useRealTimers())

type Answers = Parameters<typeof mockApi>[0]
type Shown = { id: string; name: string; ibanEnd: string; address: object; national?: object | null } | null
type Refused = (NonNullable<Shown> & { refusedAt: string }) | null
type Accounts = { confirmed: Shown; pending: Shown; refused: Refused; held: Shown }

const ADDRESS = { street: 'Rue du Lac', buildingNumber: '12', postCode: '1007', town: 'Lausanne', country: 'CH' }
const accountOf = (ibanEnd: string) => ({ id: ibanEnd, name: 'Anna Rossi', ibanEnd, national: null, address: ADDRESS })
const refusedOf = (ibanEnd: string) => ({ ...accountOf(ibanEnd), refusedAt: '2026-03-11T09:00:00.000Z' })
const NONE = { confirmed: null, pending: null, refused: null, held: null }

/** Each kind of notice as the server gives it to someone who chose nothing. */
const PREFERENCES = Object.entries({
  ...{ 'report-submitted': 'on', 'approval-waiting': 'on', 'nobody-can-approve': 'always', 'report-approved': 'on' },
  ...{ 'report-returned': 'on', 'report-to-review': 'off', 'report-corrected': 'off' },
  ...{ 'report-reversed': 'on', 'report-reimbursed': 'on' },
  ...{ 'comment-added': 'on', 'expense-waiting': 'on', 'bank-account-to-confirm': 'off' },
  ...{ 'bank-account-entered': 'always', 'bank-account-changed': 'always', 'bank-account-refused': 'always' },
  ...{ 'batch-cancelled': 'always', 'approval-rules-changed': 'always', 'mileage-rate-changed': 'on' },
  ...{ 'reading-key-changed': 'always', 'reading-budget': 'on', 'reading-stopped': 'always' },
  ...{ 'maps-key-changed': 'always', 'maps-stopped': 'always' },
}).map(([kind, rule]) => ({ kind, email: rule !== 'off', always: rule === 'always' }))

const ELENA = { userId: 'elena', name: 'Elena Bianchi' }

type Start = {
  roles?: Role[]
  accounts?: Accounts
  currency?: string
  /** Of the company. */
  country?: string
  ssoCompanyId?: string
  others?: Answers
}

async function open(start: Start = {}) {
  const { roles = ['employee'], accounts = NONE, currency = 'CHF', country = 'CH', others } = start
  const user = userEvent.setup()
  const api = mockApi({
    ...signedIn(roles, start.ssoCompanyId === undefined ? {} : { ssoCompanyId: start.ssoCompanyId }),
    'GET /api/bank-account': () => json(accounts),
    'GET /api/accounting-settings': () => json({ country, currency }),
    'GET /api/notice-preferences': () => json({ preferences: PREFERENCES }),
    'GET /api/people/me': () => json({ manager: null, substitute: null, readingSeen: true }),
    'GET /api/people/approvers': () => json({ people: [{ userId: 'anna', name: 'Anna Rossi' }, ELENA] }),
    ...others,
  })
  const app = renderApp('/account')
  await screen.findByRole('heading', { name: 'What the bank receives' })
  await screen.findByRole('heading', { name: 'Always sent' })
  return { user, api, app }
}

const NUMBER = /^Number/
const field = (name: string | RegExp) => screen.getByRole('textbox', { name })
const dialog = () => within(screen.getByRole('dialog', { name: 'Is it you?' }))
const save = () => screen.getByRole('button', { name: 'Save the account' })

type User = ReturnType<typeof userEvent.setup>

async function fill(user: User, iban = 'CH9300762011623852957') {
  await user.type(field('IBAN'), iban)
  await user.type(field('Street'), 'Rue du Lac')
  await user.type(field(NUMBER), '12')
  await user.type(field('Postcode'), '1007')
  await user.type(field('Town'), 'Lausanne')
}

test('the IBAN is checked as typed, then the password is asked, and the account waits for its confirmation', async () => {
  const accounts: Accounts = { ...NONE }
  const { user, api } = await open({
    accounts,
    others: {
      'PUT /api/bank-account': (body) => {
        if ((body as { password: string }).password !== 'right') return json({ code: 'INVALID_CREDENTIALS' }, 403)
        accounts.pending = accountOf('2957')
        return json(accounts)
      },
    },
  })
  expect(screen.getByText('Your expenses are paid back to this account, in Swiss francs.')).toBeInTheDocument()
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  const iban = field('IBAN')
  await user.type(iban, 'CH930076')
  expect(iban).toHaveValue('CH93 0076')
  expect(screen.getByText('8 of 21 characters')).toBeInTheDocument()
  await user.type(iban, '2011623852959')
  expect(iban).toHaveAccessibleDescription(/does not add up/)
  await user.clear(iban)
  await fill(user)
  expect(iban).toBeValid()
  expect(screen.getByText('This IBAN adds up')).toBeInTheDocument()

  await user.click(save())
  await user.click(dialog().getByRole('button', { name: 'Save the account' }))
  const password = dialog().getByLabelText('Your password')
  expect(password).toHaveAccessibleDescription('Type the password that you sign in with.')
  expect(changesIn(api)).toEqual([])
  await user.type(password, 'wrong')
  await user.click(dialog().getByRole('button', { name: 'Save the account' }))
  await waitFor(() => expect(password).toHaveAccessibleDescription(/This password is not right/))
  expect(await axeViolations(screen.getByRole('dialog'))).toEqual([])
  await user.clear(password)
  await user.type(password, 'right')
  await user.click(dialog().getByRole('button', { name: 'Save the account' }))

  expect(await screen.findByRole('heading', { name: 'Accounting confirms this account next' })).toBeInTheDocument()
  expect(screen.getByText(/An accountant checks every account.*an administrator does it/)).toBeInTheDocument()
  expect(screen.getByText('Ends in 2957')).toBeInTheDocument()
  expect(document.body).not.toHaveTextContent('CH93')
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  expect(changesIn(api).at(-1)).toEqual([
    'PUT /api/bank-account',
    { iban: 'CH93 0076 2011 6238 5295 7', name: 'Anna Rossi', address: ADDRESS, password: 'right' },
  ])
})

test('an incomplete account is not sent: each field says so, and the first one takes the focus', async () => {
  const { user, api } = await open()
  await user.click(save())
  expect(field('IBAN')).toHaveAccessibleDescription(/Enter your IBAN/)
  expect(field('IBAN')).toHaveFocus()
  expect(field('Town')).toHaveAccessibleDescription('Enter the town.')
  // A house in a village can have no number.
  expect(field(NUMBER)).toBeValid()
  await user.type(field('IBAN'), 'CH93')
  expect(field('IBAN')).toHaveAccessibleDescription('Characters are missing: 4 of 21 are there.')
  expect(changesIn(api)).toEqual([])
})

test.each([
  ['CHF', 'CH4431999123000889012', /This is a QR-IBAN/],
  ['EUR', 'US12', /starts with the two letters of a country/],
])('a company that pays in %s cannot use %s, and the field says why', async (currency, iban, why) => {
  const { user } = await open({ currency })
  await user.type(field('IBAN'), iban)
  expect(field('IBAN')).toHaveAccessibleDescription(why)
})

test.each([
  [
    'CHF',
    'DE89 3704 0044 0532 0130 00',
    /^The bank file of Acme reaches accounts in Switzerland and Liechtenstein only/,
  ],
  ['EUR', 'BR15 0000 0000 0000 1093 2840 814P 2', /^The bank file of Acme does not reach the country/],
])('a company that pays in %s takes %s, and says that it is paid from a list', async (currency, iban, why) => {
  const { user, api } = await open({
    currency,
    others: { 'PUT /api/bank-account': () => json({ ...NONE, pending: accountOf('3000') }) },
  })
  await fill(user, iban)
  expect(field('IBAN')).toBeValid()
  expect(screen.getByText('This IBAN adds up')).toBeInTheDocument()
  expect(screen.getByText(why)).toHaveTextContent(/from a list instead\.$/)
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  await user.click(save())
  await user.type(dialog().getByLabelText('Your password'), 'right')
  await user.click(dialog().getByRole('button', { name: 'Save the account' }))
  await waitFor(() => expect(changesIn(api)).toHaveLength(1))
  expect(changesIn(api)[0]?.[1]).toMatchObject({ iban })
})

test('a changed account stops the payments, says so, and warns whoever did not change it', async () => {
  const { user } = await open({ accounts: { ...NONE, confirmed: accountOf('8821'), pending: accountOf('2957') } })
  expect(screen.getByRole('heading', { name: 'Accounting confirms your new account next' })).toBeInTheDocument()
  expect(screen.getByText(/not even to the old account that ends in 8821/)).toBeInTheDocument()
  expect(screen.getByText('You did not change your account?').closest('[role="alert"]')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Change the account' }))
  expect(field('IBAN')).toHaveValue('')
  await user.click(screen.getByRole('button', { name: 'Keep the account as it is' }))
  expect(screen.getByText('Ends in 2957')).toBeInTheDocument()
})

test('a confirmed account is the one that is paid', async () => {
  await open({ accounts: { ...NONE, confirmed: accountOf('2957') } })
  expect(screen.getByRole('heading', { name: 'You are paid to this account' })).toBeInTheDocument()
  expect(screen.getByText('Confirmed')).toBeInTheDocument()
})

test('an account that was refused says so, and is entered again', async () => {
  const { user } = await open({ accounts: { ...NONE, refused: refusedOf('2957') } })
  expect(screen.getByRole('heading', { name: 'This account was not confirmed' })).toBeInTheDocument()
  expect(screen.getByText('Not confirmed')).toBeInTheDocument()
  expect(screen.getByText(/^It was not accepted on 11 March\. Ask accounting why/)).toBeInTheDocument()
  expect(screen.getByText('Ends in 2957')).toBeInTheDocument()
  expect(screen.queryByText(/You are paid to/)).not.toBeInTheDocument()
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  await user.click(screen.getByRole('button', { name: 'Enter the account again' }))
  expect(field('IBAN')).toHaveValue('')
})

test('while nobody knows which account is right, the person reads that neither is used', async () => {
  const { user } = await open({ accounts: { ...NONE, held: accountOf('8821'), refused: refusedOf('2957') } })
  expect(screen.getByRole('heading', { name: 'This account was not confirmed' })).toBeInTheDocument()
  expect(screen.getByText(/not accepted on 11 March\. The one before, which ends in 8821, is not used/)).toBeVisible()
  expect(screen.queryByText(/You are paid to/)).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Enter the account again' }))
  expect(field('IBAN')).toHaveValue('')
})

test('a newer account that waits says that the one on hold is not used either', async () => {
  await open({ accounts: { ...NONE, held: accountOf('8821'), pending: accountOf('4411') } })
  expect(screen.getByText(/not even to the old account that ends in 8821/)).toBeInTheDocument()
})

test('a change that was refused is told beside the older account, once that one is used again', async () => {
  await open({ accounts: { ...NONE, confirmed: accountOf('8821'), refused: refusedOf('2957') } })
  const alert = screen.getByText('Your new account was not confirmed').closest('[role="alert"]')
  expect(alert).toHaveTextContent('The one that ends in 2957 was not accepted on 11 March. You are still paid to')
  expect(screen.getByRole('heading', { name: 'You are paid to this account' })).toBeInTheDocument()
  expect(screen.getByText('Ends in 8821')).toBeInTheDocument()
})

/** Fills the account in, and leaves for the sign-in that single sign-on asks for. */
async function leaveToSignIn() {
  const opened = await open({
    ssoCompanyId: '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0a01',
    others: { 'PUT /api/bank-account': () => json({ code: 'PROOF_NEEDED' }, 403) },
  })
  await fill(opened.user)
  await opened.user.click(save())
  await screen.findByRole('dialog')
  expect(dialog().queryByLabelText('Your password')).not.toBeInTheDocument()
  expect(changesIn(opened.api).at(-1)?.[1]).not.toHaveProperty('password')
  await opened.user.click(dialog().getByRole('button', { name: 'Sign in again' }))
  expect(opened.app.location()).toBe('/sign-in?again=1&return_to=%2Faccount')
  return opened
}

test('with single sign-on a new sign-in is the proof, and the IBAN is not kept meanwhile', async () => {
  const { app } = await leaveToSignIn()
  expect(JSON.stringify(Object.entries(sessionStorage))).not.toMatch(/CH93|3852957/)
  expect(JSON.stringify(Object.entries(sessionStorage))).toContain('Lausanne')

  await app.router.navigate('/account')
  await screen.findByRole('heading', { name: 'What the bank receives' })
  expect(field('IBAN')).toHaveValue('')
  expect(field('Town')).toHaveValue('Lausanne')
  expect(screen.getByText(/^Your IBAN was not kept in this browser/)).toBeInTheDocument()
  // It is there once.
  expect(JSON.stringify(Object.entries(sessionStorage))).not.toContain('Lausanne')
})

test('what was typed is not there for longer than ten minutes', async () => {
  const { app } = await leaveToSignIn()
  const later = Date.now() + 10 * 60_000 + 1000
  vi.spyOn(Date, 'now').mockReturnValue(later)
  await app.router.navigate('/account')
  await screen.findByRole('heading', { name: 'What the bank receives' })
  expect(field('Town')).toHaveValue('')
  expect(screen.queryByText(/^Your IBAN was not kept/)).not.toBeInTheDocument()
  expect(JSON.stringify(Object.entries(sessionStorage))).not.toContain('Lausanne')
  vi.restoreAllMocks()
})

test('only someone who approves plans an absence', async () => {
  await open()
  expect(screen.queryByRole('heading', { name: 'When you are away' })).not.toBeInTheDocument()
})

test('an absence names a substitute and two days in their order, and can be taken back', async () => {
  let substitute: object | null = null
  const { user, api } = await open({
    roles: ['employee', 'manager'],
    others: {
      'GET /api/people/me': () => json({ manager: null, substitute, readingSeen: true }),
      'PUT /api/people/me/substitute': (body) => {
        substitute = body === null ? null : { ...(body as object), name: ELENA.name }
        return json({ manager: null, substitute, readingSeen: true })
      },
    },
  })
  const absence = within(await screen.findByRole('region', { name: 'When you are away' }))
  const who = await absence.findByRole('combobox', { name: 'Your substitute' })
  // Nobody stands in for themselves.
  expect(within(who).queryByRole('option', { name: 'Anna Rossi' })).not.toBeInTheDocument()
  await user.click(absence.getByRole('button', { name: 'Save the absence' }))
  expect(who).toHaveAccessibleDescription(/Choose who approves for you/)
  await user.selectOptions(who, ELENA.name)
  await user.type(absence.getByLabelText('First day'), '2099-03-23')
  await user.type(absence.getByLabelText('Last day'), '2099-03-01')
  expect(absence.getByLabelText('Last day')).toHaveAccessibleDescription('The last day is before the first one.')
  await user.clear(absence.getByLabelText('Last day'))
  await user.type(absence.getByLabelText('Last day'), '2099-04-03')
  expect(
    absence.getByText(/^From 23 March 2099 to 3 April 2099, Elena Bianchi can approve for you/),
  ).toBeInTheDocument()
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  await user.click(absence.getByRole('button', { name: 'Save the absence' }))
  await user.click(await absence.findByRole('button', { name: 'Remove it' }))
  await waitFor(() => expect(absence.queryByRole('button', { name: 'Remove it' })).not.toBeInTheDocument())
  expect(changesIn(api)).toEqual([
    ['PUT /api/people/me/substitute', { userId: 'elena', from: '2099-03-23', until: '2099-04-03' }],
    ['PUT /api/people/me/substitute', null],
  ])
})

const always = () =>
  within(screen.getByRole('region', { name: 'Always sent' }))
    .getAllByRole('listitem')
    .map((row) => row.querySelector('strong')?.textContent)

test.each<[Role, string[], string[]]>([
  ['employee', ['Your own reports and expenses'], ['An account is entered or confirmed for your own reimbursements']],
  [
    'manager',
    ['What you approve', 'Your own reports and expenses'],
    ['An account is entered or confirmed for your own reimbursements'],
  ],
  [
    'accountant',
    ['Accounting', 'Your own reports and expenses'],
    [
      'An account is entered or confirmed for your own reimbursements',
      'The approval rules change',
      'A payment batch is cancelled after its file was downloaded',
    ],
  ],
  [
    'admin',
    ['Administration', 'Your own reports and expenses'],
    [
      'An account is entered or confirmed for your own reimbursements',
      'Someone replaces a confirmed bank account',
      'Nobody can approve what someone sent',
      'The approval rules change',
      'A payment batch is cancelled after its file was downloaded',
      'The key for receipt reading is set or replaced',
      'Receipt reading stops',
      'The key for measuring distances is set or replaced',
      'Distances are no longer measured',
    ],
  ],
])(
  'the emails of the role %s: those to choose, and those always sent, which have a reason and no switch',
  async (role, groups, locked) => {
    await open({ roles: [role] })
    const emails = within(screen.getByRole('region', { name: 'Notices by email' }))
    const titles = emails.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent)
    expect(titles).toEqual([...groups, 'Always sent'])
    expect(always()).toEqual(locked)
    const region = within(screen.getByRole('region', { name: 'Always sent' }))
    expect(region.queryByRole('switch')).not.toBeInTheDocument()
    for (const row of region.getAllByRole('listitem'))
      expect(row.querySelector('strong + span')).not.toBeEmptyDOMElement()
    expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  },
)

test('an administrator who does the accounting sees each choice once', async () => {
  await open({ roles: ['admin', 'accountant'] })
  expect(screen.getAllByRole('switch', { name: 'A mileage rate of the company changes' })).toHaveLength(1)
  expect(screen.getAllByRole('switch', { name: 'A bank account waits for your confirmation' })).toHaveLength(1)
})

test('an administrator chooses the email about an account to confirm', async () => {
  const { user, api } = await open({
    roles: ['admin'],
    others: { 'PATCH /api/notice-preferences': (body) => json({ ...(body as object), always: false }) },
  })
  const waiting = screen.getByRole('switch', { name: 'A bank account waits for your confirmation' })
  expect(waiting).not.toBeChecked()
  await user.click(waiting)
  await waitFor(() => expect(waiting).toBeChecked())
  expect(changesIn(api)).toEqual([['PATCH /api/notice-preferences', { kind: 'bank-account-to-confirm', email: true }]])
})

test('a switch moves once the server has saved it, and says so when it has not', async () => {
  let isDown = true
  const { user, api } = await open({
    others: {
      'PATCH /api/notice-preferences': (body) =>
        isDown ? json({ code: 'UNKNOWN' }, 502) : json({ ...(body as object), always: false }),
    },
  })
  const paid = screen.getByRole('switch', { name: 'You are reimbursed' })
  expect(paid).toBeChecked()
  await user.click(paid)
  expect(await screen.findByText('Your change was not saved: “You are reimbursed” is still on.')).toBeInTheDocument()
  expect(paid).toBeChecked()
  isDown = false
  await user.click(paid)
  await waitFor(() => expect(paid).not.toBeChecked())
  expect(screen.queryByText(/was not saved/)).not.toBeInTheDocument()
  expect(changesIn(api).at(-1)).toEqual(['PATCH /api/notice-preferences', { kind: 'report-reimbursed', email: false }])
})

const AMERICAN = {
  ...{ country: 'US', bankCode: '021000021', branchCode: '', accountNumber: '00123456789', bankName: 'First Bank' },
}

test('somebody paid in the United States enters a routing number, and the account number twice', async () => {
  const accounts: Accounts = { ...NONE }
  const { user, api } = await open({
    accounts,
    others: {
      'PUT /api/bank-account': () => {
        accounts.pending = { ...accountOf('6789'), national: AMERICAN } as Shown
        return json(accounts)
      },
    },
  })
  await user.click(screen.getByRole('button', { name: 'This account has no IBAN' }))
  expect(screen.queryByRole('textbox', { name: 'IBAN' })).not.toBeInTheDocument()
  const country = screen.getByRole('combobox', { name: 'Country of the bank' })
  // Everybody in Switzerland has an IBAN, so the country is not known yet, and is not offered.
  expect(country).toHaveValue('')
  expect(within(country).queryByRole('option', { name: 'Switzerland' })).not.toBeInTheDocument()
  expect(within(country).getByRole('option', { name: 'Kosovo' })).toBeInTheDocument()
  await user.click(save())
  expect(country).toHaveFocus()
  expect(country).toHaveAccessibleDescription('Choose the country of the bank.')

  await user.selectOptions(country, 'Canada')
  expect(field('Institution number')).toBeInTheDocument()
  expect(field('Transit number')).toBeInTheDocument()
  await user.selectOptions(country, 'United States')
  expect(screen.queryByRole('textbox', { name: 'Transit number' })).not.toBeInTheDocument()
  await user.type(field('Name of the bank'), 'First Bank')
  await user.type(field('Routing number'), '021000022')
  await user.type(field('Account number'), '00123456789')
  await user.type(field('Account number once more'), '00123456798')
  await user.type(field('Street'), 'Rue du Lac')
  await user.type(field(NUMBER), '12')
  await user.type(field('Postcode'), '1007')
  await user.type(field('Town'), 'Lausanne')
  await user.click(save())
  expect(field('Routing number')).toHaveFocus()
  expect(field('Routing number')).toHaveAccessibleDescription(/nine digits that fit together/)
  expect(field('Account number once more')).toHaveAccessibleDescription(/The two numbers are not the same/)
  const kind = screen.getByRole('combobox', { name: 'Kind of account' })
  expect(kind).toHaveAccessibleDescription(/Choose the kind of account/)
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  await user.selectOptions(kind, 'Savings')
  expect(kind).toBeValid()
  await user.clear(field('Routing number'))
  await user.type(field('Routing number'), '021000021')
  await user.clear(field('Account number once more'))
  await user.type(field('Account number once more'), '00123456789')
  await user.click(save())
  expect(screen.getByText(/goes to the account that ends in 6789/)).toBeInTheDocument()
  await user.type(dialog().getByLabelText('Your password'), 'right')
  await user.click(dialog().getByRole('button', { name: 'Save the account' }))

  expect(await screen.findByRole('heading', { name: 'Accounting confirms this account next' })).toBeInTheDocument()
  // Its owner sees all of it again.
  expect(screen.getByText('00123456789')).toBeInTheDocument()
  expect(screen.getByText('021000021')).toBeInTheDocument()
  expect(screen.getByText(/^You see all of it/)).toBeInTheDocument()
  expect(changesIn(api).at(-1)?.[1]).toEqual({
    national: {
      ...{ country: 'US', bankCode: '021000021', accountNumber: '00123456789', bankName: 'First Bank' },
      accountType: 'savings',
    },
    ...{ name: 'Anna Rossi', address: ADDRESS, password: 'right' },
  })
})

test.each([
  ['US', 'USD', 'Routing number'],
  ['GB', 'GBP', 'Sort code'],
  ['KE', 'KES', /^Bank code/],
  ['BR', 'BRL', 'IBAN'],
  ['DE', 'EUR', 'IBAN'],
])('the form of a company in %s starts with what people know there', async (country, currency, label) => {
  const { user } = await open({ country, currency })
  expect(field(label)).toBeInTheDocument()
  // The other kind is one press away.
  const isIban = label === 'IBAN'
  await user.click(screen.getByRole('button', { name: `This account has ${isIban ? 'no' : 'an'} IBAN` }))
  expect(screen.queryByRole('textbox', { name: 'IBAN' }) === null).toBe(isIban)
})

test('the kind of account is asked for where banks need it, and forgotten with the country', async () => {
  const { user } = await open({ country: 'JP', currency: 'JPY' })
  const country = screen.getByRole('combobox', { name: 'Country of the bank' })
  const kinds = () =>
    within(screen.getByRole('combobox', { name: 'Kind of account' }))
      .getAllByRole('option')
      .map((option) => option.textContent)
  expect(kinds()).toEqual(['Choose the kind', 'Ordinary (futsu)', 'Current (cheque)', 'Savings', 'Another kind'])
  await user.selectOptions(screen.getByRole('combobox', { name: 'Kind of account' }), 'Ordinary (futsu)')
  await user.selectOptions(country, 'South Africa')
  expect(kinds()).toEqual(['Choose the kind', 'Current (cheque)', 'Savings', 'Transmission', 'Another kind'])
  await user.selectOptions(country, 'Kenya')
  expect(screen.queryByRole('combobox', { name: 'Kind of account' })).not.toBeInTheDocument()
})

test('where we do not know the numbers, both are compared sign by sign, as the first one is kept', async () => {
  const { user } = await open({ country: 'KE', currency: 'KES' })
  const [first, second] = [field('Account number'), field('Account number once more')]
  await user.type(first, '01-23 4')
  await user.type(second, '0-1234')
  await user.click(save())
  expect(second).toHaveAccessibleDescription(/The two numbers are not the same/)
  await user.clear(second)
  await user.type(second, ' 01-23 4 ')
  expect(second).toBeValid()
  // In the United States the signs between the digits are left out, so they make no difference.
  await user.selectOptions(screen.getByRole('combobox', { name: 'Country of the bank' }), 'United States')
  await user.clear(second)
  await user.type(second, '0-1234')
  expect(second).toBeValid()
})

test('a company without a file for its bank reaches every IBAN', async () => {
  const { user } = await open({ country: 'XK', currency: 'EUR' })
  await user.type(field('IBAN'), 'BR1500000000000010932840814P2')
  expect(screen.getByText('This IBAN adds up')).toBeInTheDocument()
})

test('with single sign-on the numbers of an account are not kept, and the country of the bank is', async () => {
  const { user, app } = await open({
    ssoCompanyId: '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0a01',
    country: 'KE',
    currency: 'KES',
    others: { 'PUT /api/bank-account': () => json({ code: 'PROOF_NEEDED' }, 403) },
  })
  await user.type(field('Name of the bank'), 'Bank of Nairobi')
  await user.type(field('Account number'), '0110298765')
  await user.type(field('Account number once more'), '0110298765')
  await user.type(field('Street'), 'Moi Avenue')
  await user.type(field('Town'), 'Nairobi')
  await user.click(save())
  await user.click(await screen.findByRole('button', { name: 'Sign in again' }))
  expect(JSON.stringify(Object.entries(sessionStorage))).not.toContain('0110298765')
  await app.router.navigate('/account')
  await screen.findByRole('heading', { name: 'What the bank receives' })
  expect(screen.getByRole('combobox', { name: 'Country of the bank' })).toHaveValue('KE')
  expect(field('Account number')).toHaveValue('')
  expect(screen.getByText(/^The numbers of your account were not kept/)).toBeInTheDocument()
})
