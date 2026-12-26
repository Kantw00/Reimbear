import { randomUUID } from 'node:crypto'
import type { Role } from '@reimbear/core'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { createDb, type Db } from '../src/db/client.ts'
import { seedMember, seedPerson, seedSession } from './support/identity.ts'
import { companyIn } from './support/mileage.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { createFakeIdp } from './support/saml-idp.ts'
import { startTestServer } from './support/server.ts'

// One request to each route that the other files reach through a helper, by its whole address. What each route refuses,
// and what else it does, is tested there.

const PASSWORD = 'correct horse battery staple'
const DAY = '2026-03-02'
const DONE = [204, null]

/** Sends a request, and gives the status and the body of the answer. */
type Send = Awaited<ReturnType<typeof personWith>>

let database: TestDatabase
let superDb: Db
let server: Awaited<ReturnType<typeof startTestServer>>
let company: string
let admin: Send
let accountant: Send
let employee: Send
const txtRecords = new Map<string, string[][]>()

beforeAll(async () => {
  database = await createTestDatabase()
  superDb = createDb(database.superuserUrl)
  server = await startTestServer(database, { build: { resolveTxt: async (name) => txtRecords.get(name) ?? [] } })
  company = (await companyIn(superDb, 'FR')).id
  admin = await personWith(['admin'])
  accountant = await personWith(['accountant'])
  employee = await personWith(['employee'])
})

afterAll(async () => {
  await server?.stop()
  await superDb?.$client.end()
  await database?.drop()
})

/** Adds a member of the company, and gives what sends a request as that person. */
async function personWith(roles: Role[]) {
  const { id } = await seedPerson(superDb, { email: `${randomUUID()}@acme.test`, password: PASSWORD })
  await seedMember(superDb, company, id, roles)
  const { cookie } = await seedSession(superDb, id, 'password+totp')
  return async (method: string, url: string, body?: unknown, type = 'application/json') => {
    const headers = body === undefined ? undefined : { 'content-type': type }
    const answer = await server.call(method, url, { cookie, company, body, headers })
    return [answer.statusCode, answer.body === '' ? null : answer.json()] as const
  }
}

describe('the settings', () => {
  test('/api/categories: one is added, changed and listed', async () => {
    const id = randomUUID()
    expect(await admin('POST', '/api/categories', { id, name: 'Gifts' })).toEqual([201, { id }])
    expect(await admin('PATCH', `/api/categories/${id}`, { name: 'Presents' })).toMatchObject([200, { id }])
    const [, { categories }] = await employee('GET', '/api/categories')
    expect(categories).toContainEqual(expect.objectContaining({ id, name: 'Presents' }))
  })

  test('/api/projects: one is added, changed and listed, and the changes are kept', async () => {
    const id = randomUUID()
    expect(await admin('POST', '/api/projects', { id, name: 'Office' })).toEqual([201, { id }])
    expect(await admin('PATCH', `/api/projects/${id}`, { code: 'P-1' })).toMatchObject([200, { code: 'P-1' }])
    const [, { projects }] = await employee('GET', '/api/projects')
    expect(projects).toMatchObject([{ id, name: 'Office', code: 'P-1' }])
    const [status, { changes }] = await admin('GET', '/api/setting-changes?area=project')
    expect([status, changes.length]).toEqual([200, 2])
  })

  test('/api/rules: one is removed, added and changed', async () => {
    const delay = async () => {
      const [, { rules }] = await employee('GET', '/api/rules')
      return rules.find(({ kind }: { kind: string }) => kind === 'max-delay')
    }
    expect(await admin('DELETE', `/api/rules/${(await delay()).id}`)).toEqual(DONE)
    expect(await delay()).toBeUndefined()
    const id = randomUUID()
    const rule = { id, kind: 'max-delay', days: 60, level: 'warn' }
    expect(await admin('POST', '/api/rules', rule)).toEqual([201, { id }])
    expect(await admin('PATCH', `/api/rules/${id}`, { days: 30 })).toMatchObject([200, { days: 30 }])
    expect(await delay()).toMatchObject({ id, days: 30 })
  })

  test('/api/vat-rates: one is added, listed and removed', async () => {
    const id = randomUUID()
    const own = async () => (await employee('GET', `/api/vat-rates?day=${DAY}`))[1].own
    const rate = { id, rate: 500, label: 'Special', from: '2026-01-01' }
    expect(await accountant('POST', '/api/vat-rates', rate)).toEqual([201, { id }])
    expect(await own()).toMatchObject([rate])
    expect(await accountant('DELETE', `/api/vat-rates/${id}`)).toEqual(DONE)
    expect(await own()).toEqual([])
  })

  test('/api/accounting-settings: the accountant sets an account', async () => {
    const changes = { employeesAccount: '421' }
    expect(await accountant('PATCH', '/api/accounting-settings', changes)).toMatchObject([200, changes])
    expect(await accountant('GET', '/api/accounting-settings')).toMatchObject([200, { country: 'FR', ...changes }])
  })
})

test('/api/look: a look is prepared with an image, published, and reset', async () => {
  const png = await sharp({ create: { width: 40, height: 20, channels: 3, background: '#0f5c5c' } })
    .png()
    .toBuffer()
  const [uploaded, { id: icon }] = await admin('POST', '/api/look/assets?kind=icon', png, 'image/png')
  expect(uploaded).toBe(201)
  const draft = {
    name: 'Acme',
    primary: null,
    accent: null,
    welcome: null,
    footer: null,
    showBear: true,
    assets: { 'logo-light': null, 'logo-dark': null, icon, welcome: null },
  }
  expect(await admin('PUT', '/api/look/draft', draft)).toMatchObject([200, { draft }])
  expect(await admin('GET', '/api/look/draft')).toMatchObject([200, { draft }])
  expect(await admin('POST', '/api/look/publish')).toEqual([200, { version: expect.any(Number) }])
  const published = async () => (await server.call('GET', `/api/look?company=${company}`)).json()
  expect(await published()).toMatchObject({ name: 'Acme', assets: { icon } })
  expect(await admin('POST', '/api/look/reset')).toEqual([200, { version: 0 }])
  expect(await published()).toEqual({ version: 0 })
})

describe('mileage', () => {
  test('/api/vehicles, /api/mileage: a trip is estimated, created and changed', async () => {
    const vehicleId = randomUUID()
    const car = { id: vehicleId, name: 'My car', registration: 'AB-123-CD', kind: 'car', optionId: 'car-5-cv' }
    expect(await employee('POST', '/api/vehicles', car)).toMatchObject([201, car])
    expect(await employee('PATCH', `/api/vehicles/${vehicleId}`, { name: 'Old car' })).toMatchObject([200, {}])
    expect(await employee('GET', '/api/vehicles')).toMatchObject([200, { vehicles: [{ ...car, name: 'Old car' }] }])

    const [status, { options }] = await employee('GET', `/api/mileage/options?day=${DAY}`)
    expect([status, options.some(({ id }: { id: string }) => id === 'car-5-cv')]).toEqual([200, true])

    // 100 km at 0.636 for each, which is the French scale for five horsepower.
    const trip = { vehicleId, spentOn: DAY, metres: 100_000 }
    expect(await employee('POST', '/api/mileage/estimate', trip)).toMatchObject([200, { amount: 6_360 }])
    const id = randomUUID()
    const created = await employee('POST', '/api/mileage', { id, ...trip, from: 'Lyon', to: 'Paris' })
    expect(created).toMatchObject([201, { id, version: 1, amount: 6_360 }])
    const changes = { version: 1, metres: 200_000 }
    expect(await employee('PATCH', `/api/mileage/${id}`, changes)).toMatchObject([200, { amount: 12_720 }])
    // It was not submitted, so the year does not count it.
    expect(await accountant('GET', '/api/mileage/years/2026')).toEqual([
      200,
      { year: 2026, currency: 'EUR', vehicles: [] },
    ])
  })

  test('/api/mileage/rates: the company sets one of its own, and removes it', async () => {
    const rate = { vehicleKind: 'bicycle', fromDay: DAY, perKm: '0.25' }
    const [status, { id }] = await admin('PUT', '/api/mileage/rates', rate)
    expect(status).toBe(200)
    expect(await admin('GET', '/api/mileage/rates')).toMatchObject([200, { rates: [{ id, ...rate }] }])
    expect(await admin('DELETE', `/api/mileage/rates/${id}`)).toEqual(DONE)
    expect(await admin('GET', '/api/mileage/rates')).toMatchObject([200, { rates: [] }])
  })
})

test('/api/bank-accounts/:id/refuse: an accountant refuses an account', async () => {
  // The example of France in the registry of the IBAN.
  const address = { street: 'Rue de la Paix', buildingNumber: '1', postCode: '75002', town: 'Paris', country: 'FR' }
  const account = { iban: 'FR1420041010050500013M02606', name: 'Ada Martin', address, password: PASSWORD }
  const [status, { pending }] = await employee('PUT', '/api/bank-account', account)
  expect(status).toBe(200)
  expect(await accountant('POST', `/api/bank-accounts/${pending.id}/refuse`)).toEqual(DONE)
  expect(await employee('GET', '/api/bank-account')).toMatchObject([200, { pending: null }])
})

test('/api/sso/providers: a SAML provider is added, changed, described, refused a response, and deleted', async () => {
  const [first, second] = [createFakeIdp(), createFakeIdp()]
  const [added, { id }] = await admin('POST', '/api/sso/providers', {
    kind: 'saml',
    name: 'Acme SAML',
    idpEntityId: first.entityId,
    ssoUrl: first.ssoUrl,
    certificates: [first.certificate],
  })
  expect(added).toBe(201)
  expect(await admin('PATCH', `/api/sso/providers/${id}`, { name: 'Staff' })).toMatchObject([200, {}])

  const { certificate } = second
  const [, { id: certificateId }] = await admin('POST', `/api/sso/providers/${id}/certificates`, { certificate })
  const shown = async () => (await admin('GET', '/api/sso/providers'))[1].providers[0]
  expect(await shown()).toMatchObject({ id, name: 'Staff' })
  expect((await shown()).saml.certificates).toHaveLength(2)
  expect(await admin('DELETE', `/api/sso/providers/${id}/certificates/${certificateId}`)).toEqual(DONE)
  expect((await shown()).saml.certificates).toHaveLength(1)

  const domain = 'acme.test'
  const [, { id: domainId, record }] = await admin('POST', `/api/sso/providers/${id}/domains`, { domain })
  txtRecords.set(record.name, [[record.value]])
  expect(await admin('POST', `/api/sso/providers/${id}/verify-domain`, { domain })).toEqual([200, { verified: true }])
  expect(await admin('DELETE', `/api/sso/providers/${id}/domains/${domainId}`)).toEqual(DONE)
  expect((await shown()).domains).toEqual([])

  const metadata = await server.call('GET', `/api/sso/${company}/${id}/saml/metadata`)
  expect([metadata.statusCode, metadata.headers['content-type']]).toEqual([
    200,
    expect.stringMatching(/^application\/samlmetadata\+xml/),
  ])
  // A provider sends the form from its own site.
  const posted = await server.call('POST', `/api/sso/${company}/${id}/saml/acs`, {
    origin: 'https://idp.acme.test',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: 'SAMLResponse=forged',
  })
  expect([posted.statusCode, posted.cookies]).toEqual([400, []])
  expect(posted.body).toContain('/sign-in?sso_error=SAML_REFUSED')

  expect(await admin('DELETE', `/api/sso/providers/${id}`)).toEqual(DONE)
  expect(await admin('GET', '/api/sso/providers')).toEqual([200, { providers: [] }])
})
