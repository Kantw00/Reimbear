import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test } from 'vitest'
import { ada, eve, goToBravo, inTwoCompanies, membersOfAcme, nora } from '../../../test/acme-answers.ts'
import { held, json, mockApi } from '../../../test/api-mock.ts'
import { renderApp as renderAt } from '../../../test/render-app.tsx'

const messages = () => screen.getByRole('region', { name: 'Notifications' })
const changes = (calls: { key: string; body: unknown }[]) =>
  calls.filter(({ key }) => !key.startsWith('GET')).map(({ key, body }) => [key, body])

test('each member has a line with the address, the roles and the second factor', async () => {
  mockApi(membersOfAcme)
  renderAt('/members')
  const row = await screen.findByRole('row', { name: /Ada Admin/ })
  for (const text of ['ada@acme.test', 'Administrator', 'Set']) expect(within(row).getByText(text)).toBeInTheDocument()
  expect(within(screen.getByRole('row', { name: /Eve Employee/ })).getByText('Not set')).toBeInTheDocument()
  // The address stands under the name, and nothing is cut to what only a pointer reveals.
  expect(within(row).getByRole('rowheader')).toHaveTextContent(/Ada Admin.*Emergency access.*ada@acme\.test/)
  expect(row.querySelector('[title]')).toBeNull()
  // Only an administrator can have emergency access.
  expect(screen.getAllByRole('button', { name: /emergency access: / })).toHaveLength(1)
  // The server has no teams, so nothing speaks of them.
  expect(screen.queryByText('Team')).not.toBeInTheDocument()
})

test('removing the last administrator is explained, and nothing changes', async () => {
  mockApi({ ...membersOfAcme, [`DELETE /api/members/${ada.id}`]: () => json({ code: 'LAST_ADMIN' }, 409) })
  renderAt('/members')
  await userEvent.click(await screen.findByRole('button', { name: 'Remove Ada Admin' }))
  await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }))
  expect(await within(screen.getByRole('dialog')).findByRole('alert')).toHaveTextContent(
    'A company keeps at least one administrator.',
  )
  expect(screen.getByRole('row', { name: /Ada Admin/, hidden: true })).toBeInTheDocument()
})

test('a member who is removed leaves the list', async () => {
  let members = [ada, eve]
  mockApi({
    ...membersOfAcme,
    'GET /api/members': () => json({ members }),
    [`DELETE /api/members/${eve.id}`]: () => {
      members = [ada]
      return new Response(null, { status: 204 })
    },
  })
  renderAt('/members')
  await userEvent.click(await screen.findByRole('button', { name: 'Remove Eve Employee' }))
  await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }))
  await waitFor(() => expect(messages()).toHaveTextContent('Eve Employee is removed.'))
  await waitFor(() => expect(screen.queryByRole('row', { name: /Eve Employee/ })).not.toBeInTheDocument())
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

test('the roles of a member are changed in a dialog, which wants at least one', async () => {
  const { calls } = mockApi({ ...membersOfAcme, [`PATCH /api/members/${eve.id}`]: () => json({}) })
  renderAt('/members')
  await userEvent.click(await screen.findByRole('button', { name: 'Change roles of Eve Employee' }))
  const dialog = within(screen.getByRole('dialog', { name: 'Roles of Eve Employee' }))
  expect(dialog.getAllByRole('checkbox')).toHaveLength(4)

  await userEvent.click(dialog.getByRole('checkbox', { name: 'Employee' }))
  await userEvent.click(dialog.getByRole('button', { name: 'Save the roles' }))
  expect(dialog.getByText('Choose at least one role.')).toBeInTheDocument()
  expect(changes(calls)).toEqual([])

  await userEvent.click(dialog.getByRole('checkbox', { name: 'Manager' }))
  expect(dialog.queryByText('Choose at least one role.')).not.toBeInTheDocument()
  await userEvent.click(dialog.getByRole('button', { name: 'Save the roles' }))
  await waitFor(() => expect(messages()).toHaveTextContent('The roles of Eve Employee are changed.'))
  expect(changes(calls)).toEqual([
    [`PATCH /api/members/${eve.id}`, { roles: ['manager'], expectedRoles: ['employee'] }],
  ])
})

const CHANGED = /^Someone else changed the roles of Eve Employee meanwhile\./

test('the choice of roles starts from those of this moment, not from those of the page', async () => {
  let roles = ['employee']
  const { calls } = mockApi({
    ...membersOfAcme,
    'GET /api/members': () => json({ members: [ada, { ...eve, roles }] }),
    [`PATCH /api/members/${eve.id}`]: () => json({}),
  })
  renderAt('/members')
  const button = await screen.findByRole('button', { name: 'Change roles of Eve Employee' })
  roles = ['employee', 'accountant']
  await userEvent.click(button)
  const dialog = within(screen.getByRole('dialog'))
  expect(await dialog.findByText(CHANGED)).toBeInTheDocument()
  expect(dialog.getByRole('checkbox', { name: 'Accountant' })).toBeChecked()

  // And again, between the opening of the dialog and the press on the button.
  roles = ['employee']
  await userEvent.click(dialog.getByRole('checkbox', { name: 'Manager' }))
  await userEvent.click(dialog.getByRole('button', { name: 'Save the roles' }))
  await waitFor(() => expect(dialog.getByRole('checkbox', { name: 'Accountant' })).not.toBeChecked())
  expect(dialog.getByRole('checkbox', { name: 'Manager' })).not.toBeChecked()
  expect(dialog.getByText(CHANGED)).toBeInTheDocument()
  expect(changes(calls)).toEqual([])

  await userEvent.click(dialog.getByRole('checkbox', { name: 'Manager' }))
  await userEvent.click(dialog.getByRole('button', { name: 'Save the roles' }))
  await waitFor(() => expect(messages()).toHaveTextContent('The roles of Eve Employee are changed.'))
  const body = { roles: ['employee', 'manager'], expectedRoles: ['employee'] }
  expect(changes(calls)).toEqual([[`PATCH /api/members/${eve.id}`, body]])
})

test('a colleague who is quicker by a moment is not undone', async () => {
  let roles = ['employee']
  const { calls } = mockApi({
    ...membersOfAcme,
    'GET /api/members': () => json({ members: [ada, { ...eve, roles }] }),
    [`PATCH /api/members/${eve.id}`]: (body) => {
      const { expectedRoles } = body as { expectedRoles: string[] }
      if (roles.length === 1) roles = ['employee', 'accountant']
      return expectedRoles.length === roles.length ? json({}) : json({ code: 'CHANGED_MEANWHILE' }, 409)
    },
  })
  renderAt('/members')
  await userEvent.click(await screen.findByRole('button', { name: 'Change roles of Eve Employee' }))
  const dialog = within(screen.getByRole('dialog'))
  await userEvent.click(dialog.getByRole('checkbox', { name: 'Manager' }))
  await userEvent.click(dialog.getByRole('button', { name: 'Save the roles' }))
  expect(await dialog.findByText(CHANGED)).toBeInTheDocument()
  expect(dialog.getByRole('checkbox', { name: 'Accountant' })).toBeChecked()
  expect(dialog.getByRole('checkbox', { name: 'Manager' })).not.toBeChecked()

  await userEvent.click(dialog.getByRole('checkbox', { name: 'Manager' }))
  await userEvent.click(dialog.getByRole('button', { name: 'Save the roles' }))
  await waitFor(() => expect(messages()).toHaveTextContent('The roles of Eve Employee are changed.'))
  expect(changes(calls).at(-1)).toEqual([
    `PATCH /api/members/${eve.id}`,
    { roles: ['employee', 'manager', 'accountant'], expectedRoles: ['employee', 'accountant'] },
  ])
})

test('roles are not sent to a company that was chosen meanwhile', async () => {
  const reading = held(membersOfAcme['GET /api/members'])
  let answer: () => Response | Promise<Response> = membersOfAcme['GET /api/members']
  const { calls } = mockApi({ ...membersOfAcme, ...inTwoCompanies, 'GET /api/members': () => answer() })
  renderAt('/members')
  await userEvent.click(await screen.findByRole('button', { name: 'Change roles of Eve Employee' }))
  const dialog = within(screen.getByRole('dialog'))
  await userEvent.click(dialog.getByRole('checkbox', { name: 'Manager' }))
  answer = reading.answer
  await userEvent.click(dialog.getByRole('button', { name: 'Save the roles' }))
  await goToBravo()
  reading.release()
  await waitFor(() => expect(messages()).toHaveTextContent('You went to another company before all of this was saved.'))
  expect(changes(calls)).toEqual([])
})

test('taking the last emergency access is refused in the dialog', async () => {
  const { calls } = mockApi({
    ...membersOfAcme,
    [`PATCH /api/members/${ada.id}`]: () => json({ code: 'EMERGENCY_ADMIN_REQUIRED' }, 409),
  })
  renderAt('/members')
  await userEvent.click(await screen.findByRole('button', { name: 'Take emergency access: Ada Admin' }))
  const dialog = within(screen.getByRole('dialog', { name: 'Take emergency access from Ada Admin?' }))
  await userEvent.click(dialog.getByRole('button', { name: 'Take it away' }))
  expect(await dialog.findByRole('alert')).toHaveTextContent('one administrator keeps emergency access')
  expect(changes(calls)).toEqual([[`PATCH /api/members/${ada.id}`, { emergencyAccess: false }]])
})

test('an invitation goes out with the address and the roles', async () => {
  const { calls } = mockApi({ ...membersOfAcme, 'POST /api/invitations': () => json({ id: nora.id }, 201) })
  renderAt('/members')
  await userEvent.click(await screen.findByRole('button', { name: 'Invite' }))
  const dialog = within(screen.getByRole('dialog', { name: 'Invite someone to Acme' }))
  expect(dialog.queryByRole('combobox', { name: 'Team' })).not.toBeInTheDocument()
  await userEvent.click(dialog.getByRole('button', { name: 'Send the invitation' }))
  expect(dialog.getByRole('textbox', { name: 'Email' })).toHaveAccessibleDescription(/Enter an email address/)

  await userEvent.type(dialog.getByRole('textbox', { name: 'Email' }), ' new@acme.test ')
  await userEvent.click(dialog.getByRole('checkbox', { name: 'Accountant' }))
  await userEvent.click(dialog.getByRole('button', { name: 'Send the invitation' }))
  await waitFor(() => expect(messages()).toHaveTextContent('The invitation to new@acme.test is sent.'))
  expect(changes(calls)).toEqual([['POST /api/invitations', { email: 'new@acme.test', roles: ['accountant'] }]])
})

test('a pending invitation can be sent again and cancelled', async () => {
  const { calls } = mockApi({
    ...membersOfAcme,
    [`POST /api/invitations/${nora.id}/resend`]: () => json({ code: 'NOT_FOUND' }, 404),
    [`DELETE /api/invitations/${nora.id}`]: () => new Response(null, { status: 204 }),
  })
  renderAt('/members')
  const row = await screen.findByRole('row', { name: /nora@acme\.test/ })
  expect(row).toHaveTextContent('Employee, Accountant')
  expect(row).toHaveTextContent('18 March 2026')
  await userEvent.click(within(row).getByRole('button', { name: 'Send again to nora@acme.test' }))
  await waitFor(() => expect(messages()).toHaveTextContent('This no longer exists'))
  await userEvent.click(screen.getByRole('button', { name: 'Cancel the invitation of nora@acme.test' }))
  await waitFor(() => expect(messages()).toHaveTextContent('The invitation of nora@acme.test is cancelled.'))
  expect(changes(calls).map(([key]) => key)).toEqual([
    `POST /api/invitations/${nora.id}/resend`,
    `DELETE /api/invitations/${nora.id}`,
  ])
})

test('someone who is alone is asked to invite', async () => {
  mockApi({
    ...membersOfAcme,
    'GET /api/members': () => json({ members: [ada] }),
    'GET /api/invitations': () => json({ invitations: [] }),
  })
  renderAt('/members')
  expect(await screen.findByRole('heading', { name: 'You are the only member' })).toBeInTheDocument()
})

const SALES = {
  id: '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f2a01',
  name: 'Sales',
  manager: { userId: ada.userId, name: 'Mia Keller' },
  managerValid: true,
  members: 1,
  newcomers: true,
}
const WORKSHOP = { ...SALES, id: '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f2a02', name: 'Workshop', manager: null }
const withTeams = {
  ...membersOfAcme,
  'GET /api/invitations': () => json({ invitations: [{ ...nora, teamId: WORKSHOP.id }] }),
  'GET /api/teams': () => json({ teams: [SALES, { ...WORKSHOP, managerValid: false, newcomers: false }] }),
  'GET /api/people': () => json({ people: [{ userId: eve.userId, teamId: SALES.id }] }),
}

test('where the company has teams, the lists show them', async () => {
  mockApi(withTeams)
  renderAt('/members')
  expect(within(await screen.findByRole('row', { name: /Eve Employee/ })).getByText('Sales')).toBeInTheDocument()
  expect(within(screen.getByRole('row', { name: /nora@acme/ })).getByText('Workshop')).toBeInTheDocument()
})

test('an invitation names a team, first the one for newcomers, and says who approves for it', async () => {
  const { calls } = mockApi({ ...withTeams, 'POST /api/invitations': () => json({ id: nora.id }, 201) })
  renderAt('/members')
  await userEvent.click(await screen.findByRole('button', { name: 'Invite' }))
  const dialog = within(screen.getByRole('dialog'))
  const team = dialog.getByRole('combobox', { name: 'Team' })
  expect(team).toHaveDisplayValue('Sales')
  expect(dialog.getByText('Mia Keller approves for this team.')).toBeInTheDocument()
  await userEvent.selectOptions(team, 'Workshop')
  expect(dialog.getByText('Nobody can approve for this team yet.')).toBeInTheDocument()

  await userEvent.type(dialog.getByRole('textbox', { name: 'Email' }), 'new@acme.test')
  await userEvent.click(dialog.getByRole('checkbox', { name: 'Employee' }))
  await userEvent.click(dialog.getByRole('button', { name: 'Send the invitation' }))
  await waitFor(() =>
    expect(changes(calls)).toEqual([
      ['POST /api/invitations', { email: 'new@acme.test', roles: ['employee'], teamId: WORKSHOP.id }],
    ]),
  )
})
