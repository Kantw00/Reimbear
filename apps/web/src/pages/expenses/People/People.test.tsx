import type { Role } from '@reimbear/core'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test } from 'vitest'
import { json } from '../../../../test/api-mock.ts'
import { axeViolations } from '../../../../test/axe.ts'
import {
  changesIn,
  type FakeCompany,
  type FakePerson,
  membershipOf,
  mockCompany,
  signedIn,
} from '../../../../test/company-api.ts'
import { renderApp } from '../../../../test/render-app.tsx'

const person = (name: string, team?: string, manager?: string, roles: Role[] = ['employee']): FakePerson => ({
  name,
  roles,
  ...(team && { team }),
  ...(manager && { manager }),
})

/** Mia approves for Sales and Elena for Office; each approves for the other. Nobody approves for Workshop yet. */
const acme = (): FakeCompany => ({
  people: {
    anna: person('Anna Rossi', 'office', undefined, ['employee', 'admin']),
    camille: person('Camille Roux', 'office', 'mia'),
    elena: person('Elena Bianchi', 'office', 'mia', ['employee', 'manager']),
    henri: person('Henri Dubois', 'workshop'),
    luc: person('Luc Morel', 'sales'),
    mia: person('Mia Keller', 'sales', 'elena', ['employee', 'manager']),
    nadia: person('Nadia Haas', 'sales'),
    sofia: person('Sofia Lindgren'),
  },
  teams: {
    office: { name: 'Office', manager: 'elena' },
    sales: { name: 'Sales', manager: 'mia', newcomers: true },
    workshop: { name: 'Workshop' },
  },
})

const small = (): FakeCompany => {
  const { people } = acme()
  for (const [id, one] of Object.entries(people)) {
    delete one.team
    if (id !== 'sofia') one.manager = id === 'mia' ? 'elena' : 'mia'
  }
  return { people, teams: {} }
}

type User = ReturnType<typeof userEvent.setup>
const group = (name: string) => within(screen.getByRole('region', { name }))
const dialog = () => within(screen.getByRole('dialog'))
const chooser = (name: string) => screen.getByRole('combobox', { name })
const choose = (user: User, name: string, option: string) => user.selectOptions(chooser(name), option)

async function open(company: FakeCompany, others?: Parameters<typeof mockCompany>[1], title = 'Teams') {
  const user = userEvent.setup()
  const api = mockCompany(company, others)
  const app = renderApp('/settings/people#accounts')
  // The title is there before the answer.
  await screen.findByRole('heading', { name: 'Second approval' })
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(title)
  return { user, api, app }
}

async function changeTeam(user: User, team: string, action: string) {
  await user.click(group(team).getByRole('button', { name: `Change the team ${team}` }))
  await user.click(screen.getByRole('menuitem', { name: action }))
}

const told = (text: string | RegExp) =>
  waitFor(() => expect(within(group('Notifications').getByRole('list')).getByText(text)).toBeInTheDocument())

test('a team without a manager and a person without a team come first, and leave that list once it is settled', async () => {
  const { user, api } = await open(acme())
  const headings = screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent)
  expect(headings[0]).toBe('1 team and 1 person have no manager')
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])

  await choose(user, 'Manager of Workshop', 'Elena Bianchi')
  await user.click(screen.getByRole('button', { name: 'Save 1 choice' }))
  expect(await screen.findByRole('heading', { name: '1 person has no manager' })).toBeInTheDocument()
  expect(group('Workshop').getByText('Elena Bianchi')).toBeInTheDocument()

  await choose(user, 'Team of Sofia Lindgren', 'Sales')
  expect(screen.getByText('Mia Keller approves for this team.')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Save 1 choice' }))
  expect(await group('Sales').findByRole('button', { name: 'Sofia Lindgren' })).toBeInTheDocument()
  expect(screen.queryByRole('heading', { name: /no manager/ })).not.toBeInTheDocument()
  expect(changesIn(api)).toEqual([
    ['PATCH /api/teams/workshop', { managerId: 'elena' }],
    ['PUT /api/teams/sales/members', { add: ['sofia'], remove: [] }],
  ])
})

test('a manager who may no longer approve is named, and what is refused is said while the choice stays', async () => {
  const company = acme()
  company.people.elena = person('Elena Bianchi', 'office', 'mia')
  company.people.jonas = person('Jonas Weber', 'sales', undefined, ['manager'])
  const { user } = await open(company, {
    'PATCH /api/teams/office': () => json({ code: 'MANAGER_NOT_ALLOWED' }, 422),
  })
  const waiting = group('2 teams and 2 people have no manager')
  expect(waiting.getByText('Elena Bianchi can no longer approve')).toBeInTheDocument()
  expect(waiting.getByText('The manager chosen for them can no longer approve')).toBeInTheDocument()
  await choose(user, 'Manager of Office', 'Jonas Weber')
  await user.click(screen.getByRole('button', { name: 'Save 1 choice' }))
  expect(await waiting.findByText(/^This person cannot be the manager here/)).toBeInTheDocument()
  expect(chooser('Manager of Office')).toHaveDisplayValue('Jonas Weber')
  expect(screen.queryByText('Choice saved.')).not.toBeInTheDocument()
})

test('a team says who approves for its own manager', async () => {
  await open(acme())
  expect(group('Sales').getByText('The expenses of Mia Keller go to Elena Bianchi.')).toBeInTheDocument()
  expect(group('Office').getByText('The expenses of Elena Bianchi go to Mia Keller.')).toBeInTheDocument()
})

test('a person has a manager of their own until one action gives them back to the team', async () => {
  const { user, api } = await open(acme())
  const camille = () => group('Office').getByRole('button', { name: 'Camille Roux' }).closest('li')
  expect(camille()).toHaveTextContent('Mia Keller approves')
  await user.click(screen.getByRole('button', { name: 'Use the team’s manager for Camille Roux' }))
  await told('Elena Bianchi approves for Camille Roux again.')
  expect(camille()).not.toHaveTextContent('approves')

  await user.click(group('Office').getByRole('button', { name: 'Camille Roux' }))
  expect(await axeViolations(screen.getByRole('dialog'))).toEqual([])
  await choose(user, 'Manager', 'Mia Keller')
  await user.click(dialog().getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(camille()).toHaveTextContent('Mia Keller approves')
  expect(changesIn(api)).toEqual([
    ['PATCH /api/people/camille', { managerId: null }],
    ['PATCH /api/people/camille', { managerId: 'mia' }],
  ])
})

test('nobody is offered as their own manager', async () => {
  const { user } = await open(acme())
  await user.click(group('Office').getByRole('button', { name: /^Elena Bianchi/ }))
  const options = () => [...chooser('Manager').querySelectorAll('option')].map((option) => option.textContent)
  expect(options()).toEqual(['Choose a manager', 'Mia Keller'])
  await choose(user, 'Manager', 'Choose a manager')
  await user.click(dialog().getByRole('button', { name: 'Save' }))
  expect(chooser('Manager')).toHaveAccessibleDescription(/Nobody approves their own expenses/)
  await choose(user, 'Team', 'Sales')
  expect(options()).toEqual(['The one of the team, Mia Keller'])
})

test('someone who lost the right to approve a moment ago is refused by name, and the choice stays open', async () => {
  const company = acme()
  const { user } = await open(company)
  await user.click(group('Sales').getByRole('button', { name: 'Luc Morel' }))
  await choose(user, 'Manager', 'Elena Bianchi')
  company.people.elena = person('Elena Bianchi', 'office', 'mia')
  await user.click(dialog().getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(chooser('Manager')).toHaveAccessibleDescription(/^Elena Bianchi can no longer approve/))
  // The page behind has what is true now.
  expect(within(chooser('Manager')).queryByRole('option', { name: 'Elena Bianchi' })).not.toBeInTheDocument()
  await choose(user, 'Manager', 'The one of the team, Mia Keller')
  expect(chooser('Manager')).toBeValid()
})

test('a new team takes a name, a manager and people from anywhere, on the same page', async () => {
  const { user, api } = await open(acme())
  await user.click(screen.getByRole('button', { name: 'New team' }))
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('New team')
  expect(screen.getByRole('heading', { level: 1 })).toHaveFocus()
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])

  const name = screen.getByRole('textbox', { name: 'Name' })
  await user.click(screen.getByRole('button', { name: 'Create the team' }))
  expect(name).toHaveAccessibleDescription('Enter a name.')
  expect(chooser('Manager')).toHaveAccessibleDescription('Choose who approves for this team.')
  await user.type(name, 'saLES')
  expect(name).toHaveAccessibleDescription(/already uses this name/)
  await user.clear(name)
  await user.type(name, 'Trade fairs')
  await choose(user, 'Manager', 'Mia Keller')
  const newcomers = screen.getByRole('checkbox', { name: 'Let new people enter this team' })
  expect(newcomers).not.toBeChecked()
  expect(newcomers).toHaveAccessibleDescription(/They enter Sales now/)

  const people = within(screen.getByRole('group', { name: 'People' }))
  expect(people.getAllByRole('checkbox').map((box) => box.closest('li')?.textContent)).toEqual([
    'Sofia Lindgren No team',
    ...['Anna Rossi Office', 'Camille Roux Office', 'Elena Bianchi Office', 'Henri Dubois Workshop'],
    ...['Luc Morel Sales', 'Mia Keller Sales', 'Nadia Haas Sales'],
  ])
  await user.type(people.getByRole('searchbox', { name: 'Find a person' }), 'henri')
  await user.click(people.getByRole('checkbox'))
  await user.clear(people.getByRole('searchbox', { name: 'Find a person' }))
  await user.click(people.getByRole('checkbox', { name: /^Camille Roux/ }))
  expect(people.getByText('2 chosen: Camille Roux and Henri Dubois')).toBeInTheDocument()
  expect(screen.getByText('Camille Roux: the manager chosen for them stays, Mia Keller.')).toBeInTheDocument()
  expect(screen.getByText(/^Mia Keller approves for Henri Dubois at once/)).toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: 'Create the team' }))
  await told('The team Trade fairs is ready.')
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Teams')
  expect(
    group('Trade fairs')
      .getAllByRole('listitem')
      .map((item) => item.textContent),
  ).toEqual(['Camille Roux', 'Henri Dubois'])
  const [created, moved] = changesIn(api)
  const { id } = (created?.[1] ?? {}) as { id?: string }
  expect(created).toEqual(['POST /api/teams', { id, name: 'Trade fairs', managerId: 'mia', newcomers: false }])
  expect(moved).toEqual([`PUT /api/teams/${id}/members`, { add: ['camille', 'henri'], remove: [] }])
})

test('a lost answer and a second press make one team', async () => {
  const company = acme()
  let isLost = true
  const { user, api } = await open(company, {
    'POST /api/teams': (body) => {
      const { id, name } = body as { id: string; name: string }
      company.teams[id] ??= { name, manager: 'mia' }
      if (!isLost) return json({}, 200)
      isLost = false
      throw new TypeError('The connection was lost')
    },
  })
  await user.click(screen.getByRole('button', { name: 'New team' }))
  await user.type(screen.getByRole('textbox', { name: 'Name' }), 'Trade fairs')
  await choose(user, 'Manager', 'Mia Keller')
  await user.click(screen.getByRole('checkbox', { name: /^Luc Morel/ }))
  await user.click(screen.getByRole('button', { name: 'Create the team' }))
  expect(await screen.findByText(/^Something went wrong/)).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Create the team' }))
  await told('The team Trade fairs is ready.')
  expect(group('Trade fairs').getByRole('button', { name: 'Luc Morel' })).toBeInTheDocument()
  expect(changesIn(api).filter(([key]) => key === 'POST /api/teams')).toHaveLength(1)
})

test('a whole team is moved at once, and then it can be archived', async () => {
  const { user } = await open(acme())
  await changeTeam(user, 'Office', 'Move people')
  const people = within(screen.getByRole('group', { name: 'People' }))
  expect(people.getAllByRole('checkbox')).toHaveLength(3)
  await user.click(people.getByRole('button', { name: 'Tick all 3' }))
  await user.click(screen.getByRole('button', { name: 'Move 3 people' }))
  expect(chooser('Into the team')).toHaveAccessibleDescription('Choose a team.')
  await choose(user, 'Into the team', 'Sales')
  await user.click(screen.getByRole('button', { name: 'Move 3 people' }))
  await told(/^3 people moved to Sales/)
  expect(group('Sales').getByRole('button', { name: /^Anna Rossi/ })).toBeInTheDocument()
  expect(group('Office').getByText('Nobody is in this team.')).toBeInTheDocument()

  await changeTeam(user, 'Office', 'Archive')
  await user.click(dialog().getByRole('button', { name: 'Archive the team' }))
  await told('Office is archived.')
  expect(screen.queryByRole('region', { name: 'Office' })).not.toBeInTheDocument()
})

test('a team that has people is not archived: it asks where they go first', async () => {
  const { user } = await open(acme())
  await changeTeam(user, 'Workshop', 'Archive')
  expect(dialog().queryByRole('button', { name: /Archive/ })).not.toBeInTheDocument()
  await choose(user, 'Move them to', 'Office')
  await user.click(dialog().getByRole('button', { name: 'Move 1 person' }))
  await told('Workshop is empty, and can now be archived.')
  expect(group('Office').getByRole('button', { name: 'Henri Dubois' })).toBeInTheDocument()
  expect(screen.getByRole('region', { name: 'Workshop' })).toBeInTheDocument()
})

test('one team receives new people, and one action gives that to another', async () => {
  const { user } = await open(acme())
  const sentence = 'New people enter this team unless their invitation names another.'
  expect(group('Sales').getByText(sentence)).toBeInTheDocument()
  await changeTeam(user, 'Office', 'Let new people enter here')
  expect(await group('Office').findByText(sentence)).toBeInTheDocument()
  expect(screen.getAllByText(sentence)).toHaveLength(1)
})

test('a name that another administrator took a moment ago is refused beside the field', async () => {
  const company = acme()
  const { user } = await open(company)
  await changeTeam(user, 'Workshop', 'Rename')
  const name = dialog().getByRole('textbox', { name: 'Name' })
  await user.clear(name)
  await user.type(name, 'Production')
  company.teams.other = { name: 'Production' }
  await user.click(dialog().getByRole('button', { name: 'Rename the team' }))
  await waitFor(() => expect(name).toHaveAccessibleDescription(/already uses this name/))
  await user.type(name, ' 2')
  expect(name).toBeValid()
  await user.click(dialog().getByRole('button', { name: 'Rename the team' }))
  await told('Team renamed.')
  expect(screen.getByRole('region', { name: 'Production 2' })).toBeInTheDocument()
})

test('a manager who is replaced can give everything else to the new one, in the same action', async () => {
  const company = acme()
  company.teams.workshop = { name: 'Workshop', manager: 'mia' }
  company.people.jonas = person('Jonas Weber', 'sales', undefined, ['manager'])
  const { user, api } = await open(company)
  await changeTeam(user, 'Sales', 'Choose another manager')
  await choose(user, 'Manager', 'Jonas Weber')
  const rest = within(dialog().getByRole('list', { name: 'Mia Keller also approves for' }))
  expect(rest.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
    'The team Workshop, with 1 person',
    'Camille Roux and Elena Bianchi, as the manager chosen for them',
  ])
  expect(dialog().getByRole('status')).toHaveTextContent(/Those of Jonas Weber go to Mia Keller/)
  await user.click(dialog().getByRole('checkbox', { name: 'Give all of this to Jonas Weber too' }))
  expect(dialog().getByRole('status')).toHaveTextContent('Jonas Weber stays with Mia Keller')
  expect(await axeViolations(screen.getByRole('dialog'))).toEqual([])
  await user.click(dialog().getByRole('button', { name: 'Change manager' }))
  await told(/Mia Keller still approves for Jonas Weber\.$/)
  expect(group('Workshop').getByText('Jonas Weber')).toBeInTheDocument()
  expect(changesIn(api)).toEqual([
    ['PATCH /api/teams/sales', { managerId: 'jonas' }],
    ['PATCH /api/teams/workshop', { managerId: 'jonas' }],
    ['PATCH /api/people/camille', { managerId: 'jonas' }],
    ['PATCH /api/people/elena', { managerId: 'jonas' }],
    ['PATCH /api/people/jonas', { managerId: 'mia' }],
  ])
})

test('when only one person approves, someone else is made a manager first', async () => {
  const company = acme()
  company.people.elena = person('Elena Bianchi', 'office', 'mia')
  const { user, api } = await open(company)
  await changeTeam(user, 'Sales', 'Choose another manager')
  expect(dialog().getByText(/There is no other manager/)).toBeInTheDocument()
  expect(dialog().getByRole('button', { name: 'Change manager' })).toBeDisabled()
  await user.click(dialog().getByRole('button', { name: 'Cancel' }))

  expect(screen.getByRole('heading', { name: 'Nobody can approve for Mia Keller' })).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Make them a manager' }))
  expect(chooser('Who approves for Mia Keller')).toHaveAccessibleDescription('Choose a person.')
  await choose(user, 'Who approves for Mia Keller', 'Elena Bianchi')
  await user.click(screen.getByRole('button', { name: 'Make them a manager' }))
  await told(/^Saved\./)
  expect(screen.queryByRole('heading', { name: /Nobody can approve/ })).not.toBeInTheDocument()
  expect(changesIn(api)).toEqual([
    [`PATCH /api/members/${membershipOf('elena')}`, { roles: ['employee', 'manager'] }],
    ['PATCH /api/people/mia', { managerId: 'elena' }],
  ])
})

test('a company in which nobody approves yet is asked for its first manager', async () => {
  const company = small()
  for (const one of Object.values(company.people)) {
    one.roles = one.roles.filter((role) => role !== 'manager')
    delete one.manager
  }
  const { user, api } = await open(company, {}, 'Teams')
  await choose(user, 'Who approves', 'Mia Keller')
  await user.click(screen.getByRole('button', { name: 'Make them a manager' }))
  await told(/^Saved\./)
  expect(changesIn(api)).toEqual([[`PATCH /api/members/${membershipOf('mia')}`, { roles: ['employee', 'manager'] }]])
  // Mia is now the only one, and everyone else needs a choice.
  expect(await screen.findByRole('heading', { name: 'Nobody can approve for Mia Keller' })).toBeInTheDocument()
  expect(screen.getByRole('heading', { name: '7 people have no manager' })).toBeInTheDocument()
})

test('a small company without a team sees its managers, and one sentence that offers a team', async () => {
  const { user } = await open(small(), {}, 'Teams')
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  await user.click(group('Mia Keller').getByRole('button', { name: 'Move all 6 people' }))
  expect(chooser('Manager')).toHaveDisplayValue('Elena Bianchi')
  expect(dialog().getByRole('status')).toHaveTextContent('Elena Bianchi stays with Mia Keller')
  await user.click(dialog().getByRole('button', { name: 'Move 5 people' }))
  await told('Manager changed. What waits has moved too.')
  expect(group('Elena Bianchi').getByRole('button', { name: 'Luc Morel' })).toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: 'Make a team' }))
  // Otherwise the first team would spare nobody the set-up of a new person.
  expect(screen.getByRole('checkbox', { name: 'Let new people enter this team' })).toBeChecked()
})

test('someone alone in the company is led to the invitations', async () => {
  mockCompany({ people: { anna: person('Anna Rossi', undefined, undefined, ['admin']) }, teams: {} })
  const { location } = renderApp('/settings/people')
  await userEvent.click(await screen.findByRole('button', { name: 'Invite someone' }))
  expect(location()).toBe('/members')
})

test('an absence is shown beside whoever is away and whoever stands in', async () => {
  const company = acme()
  Object.assign(company.people.mia ?? {}, {
    substitute: { userId: 'elena', from: '2020-01-01', until: '2099-04-03' },
  })
  Object.assign(company.people.elena ?? {}, {
    substitute: { userId: 'mia', from: '2020-01-01', until: '2020-01-02' },
  })
  await open(company)
  expect(
    group('Sales').getByText('1 January 2020 to 3 April 2099. Elena Bianchi can approve in the meantime.'),
  ).toBeVisible()
  expect(group('Office').getByText('Also for Mia Keller from 1 January 2020 to 3 April 2099.')).toBeVisible()
  expect(group('Office').queryByText(/in the meantime/)).not.toBeInTheDocument()
})

test('a second approval takes an amount and a person', async () => {
  let settings = { country: 'CH', currency: 'CHF', secondApprovalAbove: null, secondApproverId: null }
  const { user, api } = await open(acme(), {
    'GET /api/accounting-settings': () => json(settings),
    'PATCH /api/accounting-settings': (body) => {
      settings = { ...settings, ...(body as object) }
      return json(settings)
    },
  })
  const second = group('Second approval')
  await user.click(await second.findByRole('button', { name: 'Change' }))
  await user.click(dialog().getByRole('button', { name: 'Save' }))
  const amount = dialog().getByRole('textbox', { name: 'Above this amount, in CHF' })
  expect(amount).toHaveAccessibleDescription(/Enter an amount above zero/)
  await user.type(amount, '2000')
  await choose(user, 'Second approver', 'Elena Bianchi')
  await user.click(dialog().getByRole('button', { name: 'Save' }))
  await told('Second approval saved.')
  expect(second.getByText(/^Above CHF 2.000\.00, Elena Bianchi also approves/)).toBeInTheDocument()
  expect(changesIn(api)).toEqual([
    ['PATCH /api/accounting-settings', { secondApprovalAbove: 200_000, secondApproverId: 'elena' }],
  ])
})

const PENDING = {
  id: 'account',
  person: { userId: 'nadia', name: 'Nadia Haas', email: 'nadia@acme.test' },
  iban: 'CH9300762011623852957',
  national: null,
  name: 'Nadia Haas',
  address: { street: 'Lindenweg', postCode: '4056', town: 'Basel', country: 'CH' },
  changed: true,
  previousEnd: '7728',
  paidEnd: '7728',
  enteredAt: '2026-03-11T07:57:00.000Z',
}

const OLDER = { id: 'older', person: PENDING.person, name: 'Nadia Haas', ibanEnd: '7728', heldAt: PENDING.enteredAt }

test('without an accountant the administrator confirms an account, and shows who they are first', async () => {
  let isConfirmed = false
  const { user, api } = await open(acme(), {
    'GET /api/bank-accounts/pending': () => json({ accounts: isConfirmed ? [] : [PENDING], held: [] }),
    'POST /api/bank-accounts/account/confirm': (body) => {
      isConfirmed = (body as { password?: string }).password === 'right'
      return isConfirmed ? new Response(null, { status: 204 }) : json({ code: 'INVALID_CREDENTIALS' }, 403)
    },
  })
  // Each look is written in the log: nothing is asked before the person wants it.
  expect(api.calls.map(({ key }) => key)).not.toContain('GET /api/bank-accounts/pending')
  // A notice leads here.
  expect(screen.getByRole('region', { name: 'Bank accounts to confirm' })).toHaveFocus()
  await user.click(screen.getByRole('button', { name: 'Show the accounts that wait' }))
  const account = within(await screen.findByRole('region', { name: 'Bank account of Nadia Haas' }))
  expect(account.getAllByText('CH93 0076 2011 6238 5295 7')).toHaveLength(2)
  expect(account.getByText('Ended in 7728')).toBeInTheDocument()
  expect(account.getByText('nadia@acme.test')).toBeInTheDocument()
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  await user.click(account.getByRole('button', { name: 'Confirm the IBAN' }))
  const password = dialog().getByLabelText('Your password')
  await user.type(password, 'wrong')
  await user.click(dialog().getByRole('button', { name: 'Confirm the IBAN' }))
  await waitFor(() => expect(password).toHaveAccessibleDescription(/This password is not right/))
  await user.clear(password)
  await user.type(password, 'right')
  await user.click(dialog().getByRole('button', { name: 'Confirm the IBAN' }))
  await told('The IBAN is confirmed.')
  expect(await screen.findByText('No account waits for you.')).toBeInTheDocument()
})

test('an account without an IBAN is compared by each of its numbers', async () => {
  const national = { country: 'GB', bankCode: '089999', branchCode: '', accountNumber: '66374958', bankName: 'A bank' }
  const { user } = await open(acme(), {
    'GET /api/bank-accounts/pending': () =>
      json({ accounts: [{ ...PENDING, iban: '089999 / 66374958', national }], held: [] }),
    'POST /api/bank-accounts/account/confirm': () => new Response(null, { status: 204 }),
  })
  await user.click(screen.getByRole('button', { name: 'Show the accounts that wait' }))
  const account = within(await screen.findByRole('region', { name: 'Bank account of Nadia Haas' }))
  expect(account.getAllByText('66374958')).toHaveLength(2)
  expect(account.getByText('Sort code').nextElementSibling).toHaveTextContent('089999')
  expect(account.queryByText(/IBAN/)).not.toBeInTheDocument()
  await user.click(account.getByRole('button', { name: 'Confirm the account' }))
  expect(dialog().getByText(/goes to the account that ends in 4958/)).toBeInTheDocument()
  await user.type(dialog().getByLabelText('Your password'), 'right{Enter}')
  await told('The account is confirmed.')
})

test('an account is refused only after a question that says what it stops, and the account of the company pays', async () => {
  const ofCompany = { ...PENDING, id: 'company', person: null, name: 'Acme AG', previousEnd: null, paidEnd: null }
  const { user, api } = await open(acme(), {
    'GET /api/bank-accounts/pending': () => json({ accounts: [PENDING, ofCompany], held: [] }),
  })
  await user.click(screen.getByRole('button', { name: 'Show the accounts that wait' }))
  const account = within(await screen.findByRole('region', { name: 'Bank account of Nadia Haas' }))
  await user.click(account.getByRole('button', { name: 'This is not right' }))
  expect(screen.getByRole('dialog', { name: 'Refuse this IBAN?' })).toBeInTheDocument()
  expect(dialog().getByText(/the account that ends in 7728 is on hold/)).toBeInTheDocument()
  await user.click(dialog().getByRole('button', { name: 'Cancel' }))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(api.calls.map(({ key }) => key)).not.toContain('POST /api/bank-accounts/account/refuse')

  expect(account.getByText('Pay to').nextElementSibling).toHaveTextContent('Nadia Haas')
  // Money leaves the account of the company: nobody is paid to it.
  const company = within(screen.getAllByRole('region', { name: /^Bank account of/ })[1] as HTMLElement)
  expect(company.getByText('From').nextElementSibling).toHaveTextContent('Acme AG')
  expect(company.queryByText('Pay to')).not.toBeInTheDocument()
})

test('an account that is not right is refused, and the one before waits', async () => {
  const waiting: { accounts: object[]; held: object[] } = { accounts: [PENDING], held: [] }
  const { user } = await open(acme(), {
    'GET /api/bank-accounts/pending': () => json(waiting),
    'POST /api/bank-accounts/account/refuse': () => {
      Object.assign(waiting, { accounts: [], held: [OLDER] })
      return new Response(null, { status: 204 })
    },
    'POST /api/bank-accounts/older/use-again': () => {
      waiting.held = []
      return new Response(null, { status: 204 })
    },
  })
  await user.click(screen.getByRole('button', { name: 'Show the accounts that wait' }))
  await user.click(await screen.findByRole('button', { name: 'This is not right' }))
  await user.click(dialog().getByRole('button', { name: 'Refuse the IBAN' }))
  await told('The IBAN is refused. The account that ends in 7728 is on hold.')
  // The one before is on hold until the administrator knows that it is right.
  const held = within(await screen.findByRole('region', { name: 'Nadia Haas: which account is right?' }))
  expect(screen.queryByRole('region', { name: 'Bank account of Nadia Haas' })).not.toBeInTheDocument()
  await user.click(held.getByRole('button', { name: 'Use the account ending in 7728 again' }))
  await user.type(dialog().getByLabelText('Your password'), 'right{Enter}')
  expect(await screen.findByText('No account waits for you.')).toBeInTheDocument()
})

test.each(['confirm', 'refuse'])(
  'when another administrator decided first, the accounts are read again (%s)',
  async (way) => {
    let accounts = [PENDING]
    const { user } = await open(acme(), {
      'GET /api/bank-accounts/pending': () => json({ accounts, held: [] }),
      [`POST /api/bank-accounts/account/${way}`]: () => {
        accounts = []
        return json({ code: 'ALREADY_DECIDED' }, 409)
      },
    })
    await user.click(screen.getByRole('button', { name: 'Show the accounts that wait' }))
    if (way === 'refuse') {
      await user.click(await screen.findByRole('button', { name: 'This is not right' }))
      await user.click(dialog().getByRole('button', { name: 'Refuse the IBAN' }))
    } else {
      await user.click(await screen.findByRole('button', { name: 'Confirm the IBAN' }))
      await user.type(dialog().getByLabelText('Your password'), 'right{Enter}')
    }
    expect(await screen.findByText(/^Someone else decided about this account first/)).toBeInTheDocument()
    expect(await screen.findByText('No account waits for you.')).toBeInTheDocument()
  },
)

test('an administrator who had to sign in again comes back to the accounts, and sees them', async () => {
  let isRecent = false
  const { user, app, api } = await open(acme(), {
    ...signedIn(['admin'], { ssoCompanyId: '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0a01' }),
    'GET /api/bank-accounts/pending': () => json({ accounts: [PENDING], held: [OLDER] }),
    'POST /api/bank-accounts/account/confirm': () =>
      isRecent ? new Response(null, { status: 204 }) : json({ code: 'PROOF_NEEDED' }, 403),
    'POST /api/bank-accounts/older/use-again': () => json({ code: 'PROOF_NEEDED' }, 403),
  })
  const looks = () => api.calls.filter(({ key }) => key === 'GET /api/bank-accounts/pending').length
  await user.click(screen.getByRole('button', { name: 'Show the accounts that wait' }))
  await user.click(await screen.findByRole('button', { name: 'Confirm the IBAN' }))
  await user.click(await screen.findByRole('button', { name: 'Sign in again' }))
  expect(app.location()).toBe('/sign-in?again=1&return_to=%2Fsettings%2Fpeople')
  expect(looks()).toBe(1)

  isRecent = true
  await app.router.navigate('/settings/people')
  expect(await screen.findByRole('region', { name: 'Bank account of Nadia Haas' })).toBeInTheDocument()
  expect(screen.getByRole('region', { name: 'Bank accounts to confirm' })).toHaveFocus()
  expect(looks()).toBe(2)

  // The same from the account that was on hold.
  await user.click(screen.getByRole('button', { name: 'Use the account ending in 7728 again' }))
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^Use the account/ }))
  await user.click(await screen.findByRole('link', { name: 'Sign in again' }))
  await waitFor(() => expect(screen.queryByRole('heading', { name: 'Teams' })).not.toBeInTheDocument())
  await app.router.navigate('/settings/people')
  expect(await screen.findByRole('region', { name: 'Bank account of Nadia Haas' })).toBeInTheDocument()

  // Later, a look takes a decision again.
  await app.router.navigate('/account')
  await screen.findByRole('heading', { level: 1, name: 'Account' })
  await app.router.navigate('/settings/people')
  expect(await screen.findByRole('button', { name: 'Show the accounts that wait' })).toBeInTheDocument()
  expect(looks()).toBe(3)
})

test('with several accountants, or as one of them, the page says nothing of bank accounts', async () => {
  const company = acme()
  company.people.jonas = person('Jonas Weber', 'sales', undefined, ['accountant'])
  company.people.pietro = person('Pietro Galli', 'sales', undefined, ['accountant'])
  const { app } = await open(company)
  expect(screen.queryByRole('heading', { name: 'Bank accounts to confirm' })).not.toBeInTheDocument()
  app.unmount()
  await open(acme(), signedIn(['admin', 'accountant']))
  expect(screen.queryByRole('heading', { name: 'Bank accounts to confirm' })).not.toBeInTheDocument()
})

test('teams that did not arrive can be asked for again', async () => {
  let isDown = true
  mockCompany(acme(), {
    'GET /api/teams': () => (isDown ? json({ code: 'UNKNOWN' }, 502) : json({ teams: [] })),
  })
  renderApp('/settings/people')
  const alert = within(await within(await screen.findByRole('main')).findByRole('alert'))
  isDown = false
  await userEvent.click(alert.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByRole('heading', { name: '2 managers' })).toBeInTheDocument()
})
