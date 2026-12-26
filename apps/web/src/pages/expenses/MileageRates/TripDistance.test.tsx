import type { Role } from '@reimbear/core'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test } from 'vitest'
import { json } from '../../../../test/api-mock.ts'
import { axeViolations } from '../../../../test/axe.ts'
import { renderApp } from '../../../../test/render-app.tsx'
import type { MapsStatus } from '../../../expenses/maps/mapsRoutes.ts'
import { acme, signInTo } from '../configure/fakeCompany.ts'

const KEY = 'a-key-made-up-for-these-tests-cdef'
const OFF: MapsStatus = {
  ...{ on: false, provider: 'Geoapify', state: 'off', keyOf: 'company', keyEnd: null },
  ...{ requestsToday: 0, dailyRequests: null },
}
const WORKING: MapsStatus = { ...OFF, on: true, state: 'working', keyEnd: 'cdef', requestsToday: 1_312 }

function open(start: MapsStatus, answers: Parameters<typeof signInTo>[2] = {}, roles: Role[] = ['admin'], hash = '') {
  let status = start
  const become = (next: Partial<MapsStatus>) => {
    status = { ...status, ...next }
  }
  const signedIn = signInTo(acme(), roles, {
    'GET /api/maps': () => json(status),
    'PUT /api/maps/key': () => {
      status = WORKING
      return json({ state: 'working' })
    },
    'POST /api/maps/test': () => {
      become({ on: true, state: 'working' })
      return json({ state: 'working' })
    },
    'DELETE /api/maps/key': () => {
      status = OFF
      return json({ state: 'off' })
    },
    ...answers,
  })
  renderApp(`/settings/mileage${hash}`)
  return { ...signedIn, become, user: userEvent.setup() }
}
const PROTECT =
  'Once the key works, allow only the public IP address of your own server for it at Geoapify, so that nobody else can use it up. Then press “Test key” on this page to check that it still works.'
const part = async () => within(await screen.findByRole('region', { name: 'Distance of trips' }))

test('without a key, an administrator reads how to get one, what it costs and what is sent', async () => {
  const { user, sent } = open(OFF)
  const section = await part()
  expect(section.getAllByRole('listitem')).toHaveLength(4)
  expect(section.getByRole('link', { name: 'myprojects.geoapify.com' })).toHaveAttribute(
    'href',
    'https://myprojects.geoapify.com',
  )
  expect(section.getByText(/3,000 requests a day.*about 230 trips.*no card/)).toBeInTheDocument()
  expect(section.getByText(/^What people type in “From” and “To”/)).toBeInTheDocument()
  expect(section.getByText(PROTECT)).toBeInTheDocument()
  expect(section.queryByRole('button', { name: 'Remove key' })).not.toBeInTheDocument()
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])

  const field = section.getByLabelText('Key from Geoapify')
  expect(field).toHaveAttribute('type', 'password')
  await user.type(field, ` ${KEY} `)
  await user.click(section.getByRole('button', { name: 'Add the key' }))
  expect(await section.findByText('In use')).toBeInTheDocument()
  expect(sent()).toEqual([{ key: 'PUT /api/maps/key', body: { key: KEY } }])
  expect(document.documentElement.outerHTML).not.toContain(KEY)
  expect(section.getByText(/ends in cdef/)).toBeInTheDocument()
  expect(section.getByText(/^Asked today: 1,312 requests/)).toBeInTheDocument()
  expect(section.queryByRole('link', { name: 'myprojects.geoapify.com' })).not.toBeInTheDocument()
  expect(section.getByText('Protect the key')).toBeInTheDocument()
  expect(section.getByText(PROTECT)).toBeInTheDocument()
  expect(section.getByRole('button', { name: 'Test key' })).toBeInTheDocument()
})

test('a key that is refused is said beside the field, and one that could not be tested is tested again', async () => {
  let code = 'MAPS_KEY_REFUSED'
  const server = open(OFF, {
    'PUT /api/maps/key': () => {
      if (code === 'MAPS_DOWN') server.become({ state: 'untested', keyEnd: 'cdef' })
      return json({ code }, 422)
    },
  })
  const { user } = server
  const section = await part()
  const field = section.getByLabelText('Key from Geoapify')
  await user.type(field, KEY)
  await user.click(section.getByRole('button', { name: 'Add the key' }))
  await waitFor(() => expect(field).toHaveAccessibleDescription(/refuses this key/))
  expect(section.queryByText('In use')).not.toBeInTheDocument()
  code = 'MAPS_DOWN'
  await user.click(section.getByRole('button', { name: 'Add the key' }))
  expect(await section.findByText('Not tested yet')).toBeInTheDocument()
  await user.click(section.getByRole('button', { name: 'Test key' }))
  expect(await section.findByText('In use')).toBeInTheDocument()
})

test('the key is removed after a question', async () => {
  const { user, sent } = open(WORKING)
  const section = await part()
  await user.click(section.getByRole('button', { name: 'Remove key' }))
  const dialog = within(screen.getByRole('dialog', { name: 'Remove the key?' }))
  expect(dialog.getByText(/^People then type the distance/)).toBeInTheDocument()
  expect(sent()).toEqual([])
  await user.click(dialog.getByRole('button', { name: 'Remove key' }))
  expect(await section.findByLabelText('Key from Geoapify')).toBeInTheDocument()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(sent()).toEqual([{ key: 'DELETE /api/maps/key', body: undefined }])
})

test('a key that cannot be removed says why', async () => {
  const { user } = open(WORKING, { 'DELETE /api/maps/key': () => json({ code: 'FORBIDDEN' }, 403) })
  await user.click((await part()).getByRole('button', { name: 'Remove key' }))
  const dialog = within(screen.getByRole('dialog'))
  await user.click(dialog.getByRole('button', { name: 'Remove key' }))
  expect(await dialog.findByText(/^Your roles do not allow this\./)).toBeInTheDocument()
})

test('with the key of the installation, the page only says that it works', async () => {
  open({ ...WORKING, keyOf: 'installation', keyEnd: null, dailyRequests: 500 })
  const section = await part()
  expect(section.getByText(/^Reimbear measures the distance of trips with Geoapify\./)).toBeInTheDocument()
  expect(section.queryByRole('button')).not.toBeInTheDocument()
  expect(section.queryByText(/key|requests/i)).not.toBeInTheDocument()
})

test.each<Role>(['manager', 'accountant'])(
  'somebody who cannot change the settings (%s) sees nothing of it',
  async (role) => {
    open(WORKING, {}, [role])
    await screen.findByRole('heading', { name: 'Today' })
    expect(screen.queryByRole('heading', { name: 'Distance of trips' })).not.toBeInTheDocument()
  },
)

test('the link of the page of a trip leads to the part', async () => {
  open(OFF, {}, ['admin'], '#trip-distance')
  await waitFor(() => expect(screen.getByRole('heading', { name: 'Distance of trips' })).toHaveFocus())
})
