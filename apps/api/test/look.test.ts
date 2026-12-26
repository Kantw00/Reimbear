import { randomUUID } from 'node:crypto'
import { companyTheme, type Look, reimbearTheme } from '@reimbear/theme'
import { and, eq, sql } from 'drizzle-orm'
import sharp from 'sharp'
import { afterAll, beforeAll, beforeEach, describe, expect, onTestFinished, test, vi } from 'vitest'
import { companyLook, lookAsset } from '../src/db/accounting-schema.ts'
import { membership } from '../src/db/auth-schema.ts'
import { createDb, type Db } from '../src/db/client.ts'
import { receipt } from '../src/db/expense-schema.ts'
import { StorageFull } from '../src/files/store.ts'
import { publishedLook } from '../src/look/service.ts'
import { HTML, HTML_AS_PNG, pdf, photoWithPlace, plainPng } from './support/hostile-files.ts'
import { seedCompany, seedMember, seedPerson, seedSession } from './support/identity.ts'
import { untilWaiting } from './support/locks.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { actionsOf, rawRows } from './support/rows.ts'
import { startTestServer } from './support/server.ts'

type Assets = Record<'logo-light' | 'logo-dark' | 'icon' | 'welcome', string | null>
type Draft = Look & { assets: Assets }

const NO_ASSETS: Assets = { 'logo-light': null, 'logo-dark': null, icon: null, welcome: null }
const NOTHING: Draft = {
  name: null,
  primary: null,
  accent: null,
  welcome: null,
  footer: null,
  showBear: true,
  assets: NO_ASSETS,
}
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><script>alert(1)</script></svg>')

let database: TestDatabase
let superDb: Db
let server: Awaited<ReturnType<typeof startTestServer>>

beforeAll(async () => {
  database = await createTestDatabase()
  superDb = createDb(database.superuserUrl)
  server = await startTestServer(database)
})

afterAll(async () => {
  await server?.stop()
  await superDb?.$client.end()
  await database?.drop()
})

/** A company of its own for a test, with an administrator who is signed in, and what the administrator can do. */
async function openCompany(name: string) {
  const { id } = await seedCompany(superDb, { name })
  const admin = await seedPerson(superDb, { email: `admin-${randomUUID()}@acme.test`, secondFactor: true })
  await seedMember(superDb, id, admin.id, ['admin'])
  const { cookie } = await seedSession(superDb, admin.id, 'password+totp')
  const call = (method: string, path: string, body?: unknown, type?: string) =>
    server.call(method, `/api/look${path}`, {
      cookie,
      company: id,
      body,
      headers: type === undefined ? undefined : { 'content-type': type },
    })
  /** Sends an image, and returns its id. */
  const upload = async (kind: string, bytes: Buffer): Promise<string> => {
    const answer = await call('POST', `/assets?kind=${kind}`, bytes, 'image/png')
    expect(answer.statusCode, answer.body).toBe(201)
    return answer.json().id
  }
  const save = async (draft: Partial<Draft>) => {
    const answer = await call('PUT', '/draft', { ...NOTHING, ...draft })
    expect(answer.statusCode, answer.body).toBe(200)
    return answer.json()
  }
  const publish = async (draft: Partial<Draft>) => {
    await save(draft)
    expect((await call('POST', '/publish')).statusCode).toBe(200)
  }
  return { id, admin, cookie, call, upload, save, publish }
}

const lookOf = async (company: string) => (await server.call('GET', `/api/look?company=${company}`)).json()
const assetOf = (company: string, id: string) => server.call('GET', `/api/look/assets/${id}?company=${company}`)

async function colourOf(image: Buffer): Promise<number[]> {
  return [...(await sharp(image).extract({ left: 0, top: 0, width: 1, height: 1 }).removeAlpha().raw().toBuffer())]
}

const plain = (background: string, width = 40, height = 20) =>
  sharp({ create: { width, height, channels: 3, background } })
    .png()
    .toBuffer()

describe('the draft', () => {
  test('is the look of Reimbear until someone changes it', async () => {
    const { call } = await openCompany('Empty')
    expect((await call('GET', '/draft')).json()).toEqual({ draft: NOTHING, adjusted: [] })
  })

  test('is kept as it was typed, and the colours that will be moved are named', async () => {
    const { call, save, upload } = await openCompany('Orange')
    const icon = await upload('icon', await plain('#e8833a'))
    const draft: Draft = {
      name: 'Orange',
      primary: '#0f5c5c',
      accent: '#e8833a',
      welcome: 'Welcome.\nAsk Mia.',
      footer: 'Orange AG, Bern',
      showBear: false,
      assets: { ...NO_ASSETS, icon },
    }
    const saved = await save(draft)
    expect(saved).toEqual({ draft, adjusted: companyTheme(draft).adjusted })
    expect(saved.adjusted).toContainEqual(expect.objectContaining({ mode: 'light', token: 'link', from: '#e8833a' }))
    expect((await call('GET', '/draft')).json()).toEqual(saved)
  })

  test.each([
    ['a colour that is none', { primary: 'red' }],
    ['a name with an address', { name: 'https://acme.example' }],
    ['a text with a hidden character', { welcome: 'Wel\u202ecome' }],
    ['a text that is too long', { footer: 'a'.repeat(301) }],
    ['a field that is not declared', { css: 'body {}' }],
    ['an image of an unknown kind', { assets: { ...NO_ASSETS, banner: null } }],
    ['an image that is no id', { assets: { ...NO_ASSETS, icon: 'x' } }],
    ['an image with an id in another notation', { assets: { ...NO_ASSETS, icon: `urn:uuid:${randomUUID()}` } }],
  ])('refuses %s', async (_what, change) => {
    const { call } = await openCompany('Strict')
    const answer = await call('PUT', '/draft', { ...NOTHING, ...change })
    expect([answer.statusCode, answer.json()]).toEqual([400, { code: 'INVALID_REQUEST' }])
    expect((await call('GET', '/draft')).json().draft).toEqual(NOTHING)
  })

  test('refuses an image that is not of the company, or not of that kind', async () => {
    const [acme, bravo] = [await openCompany('Acme'), await openCompany('Bravo')]
    const theirs = await bravo.upload('icon', await plain('#0000ff'))
    const own = await acme.upload('welcome', await plain('#0000ff'))
    for (const icon of [theirs, own, randomUUID()]) {
      const answer = await acme.call('PUT', '/draft', { ...NOTHING, assets: { ...NO_ASSETS, icon } })
      expect([answer.statusCode, answer.json()]).toEqual([422, { code: 'UNKNOWN_IMAGE' }])
    }
  })

  test('and its images are not public', async () => {
    const { id, call, save, upload, publish } = await openCompany('Secretive')
    const [first, second] = [await upload('icon', await plain('#ff0000')), await upload('icon', await plain('#00ff00'))]
    await save({ name: 'Not yet', welcome: 'Not yet', assets: { ...NO_ASSETS, icon: first } })
    expect(await lookOf(id)).toEqual({ version: 0 })
    expect((await assetOf(id, first)).statusCode).toBe(404)
    expect(await publishedLook(server.deps, id)).toBeNull()

    await publish({ name: 'Public', assets: { ...NO_ASSETS, icon: first } })
    const before = await lookOf(id)
    await save({ name: 'Next', welcome: 'Next', primary: '#0f5c5c', assets: { ...NO_ASSETS, icon: second } })
    expect(await lookOf(id)).toEqual(before)
    expect(before).toMatchObject({ name: 'Public', assets: { icon: first }, version: 1 })
    expect((await assetOf(id, first)).statusCode).toBe(200)
    expect([(await assetOf(id, second)).statusCode, (await assetOf(id, second)).json()]).toEqual([
      404,
      { code: 'NOT_FOUND' },
    ])

    // An image that is published no more is gone for the public at once.
    await call('POST', '/publish')
    expect((await assetOf(id, first)).statusCode).toBe(404)
    expect((await assetOf(id, second)).statusCode).toBe(200)
  })

  test('and its images are read by whoever edits it, before anything is published', async () => {
    const { id, call, save, upload } = await openCompany('Preparing')
    const icon = await upload('icon', await plain('#ff0000'))
    const read = (asset: string) => call('GET', `/draft/assets/${asset}`)
    // It was sent a moment ago, and the draft does not name it yet.
    expect((await read(icon)).statusCode).toBe(200)
    await save({ assets: { ...NO_ASSETS, icon } })
    const image = await read(icon.toUpperCase())
    expect(await colourOf(image.rawPayload)).toEqual([255, 0, 0])
    expect(image.headers).toMatchObject({
      'content-type': 'image/png',
      'cache-control': 'no-store',
      'content-security-policy': "sandbox; default-src 'none'",
      'x-content-type-options': 'nosniff',
      'cross-origin-resource-policy': 'same-origin',
    })
    expect((await assetOf(id, icon)).statusCode).toBe(404)

    const other = await openCompany('Elsewhere')
    for (const answer of [await read(randomUUID()), await other.call('GET', `/draft/assets/${icon}`)]) {
      expect([answer.statusCode, answer.json()]).toEqual([404, { code: 'NOT_FOUND' }])
    }
  })

  test('belongs to those who manage the settings', async () => {
    const { id } = await openCompany('Guarded')
    const accountant = await seedPerson(superDb, { email: `eli-${randomUUID()}@acme.test`, secondFactor: true })
    await seedMember(superDb, id, accountant.id, ['accountant'])
    const { cookie } = await seedSession(superDb, accountant.id, 'password+totp')
    for (const [method, path] of [
      ['GET', 'draft'],
      ['PUT', 'draft'],
      ['GET', `draft/assets/${randomUUID()}`],
      ['POST', 'assets?kind=icon'],
      ['POST', 'publish'],
      ['POST', 'reset'],
    ] as const) {
      const answer = await server.call(method, `/api/look/${path}`, { cookie, company: id })
      expect([answer.statusCode, answer.json()], path).toEqual([403, { code: 'FORBIDDEN' }])
    }
  })
})

describe('an image', () => {
  test.each([
    ['logo-light', 600, 160],
    ['logo-dark', 600, 160],
    ['icon', 512, 512],
    ['welcome', 1600, 1200],
  ])('%s is written again as a PNG within %i by %i', async (kind, width, height) => {
    const { id, call, publish } = await openCompany('Large')
    const answer = await call('POST', `/assets?kind=${kind}`, await plainPng(width * 2, height * 2), 'image/png')
    expect([answer.statusCode, answer.json()]).toEqual([201, { id: expect.any(String), width, height }])
    await publish({ assets: { ...NO_ASSETS, [kind]: answer.json().id } })
    const image = await assetOf(id, answer.json().id)
    expect(await sharp(image.rawPayload).metadata()).toMatchObject({ format: 'png', width, height })
  })

  test('loses what the file said beside the picture, whatever type its sender gave it', async () => {
    const { id, call, publish } = await openCompany('Photo')
    const answer = await call('POST', '/assets?kind=welcome', await photoWithPlace(), 'application/json')
    expect(answer.json()).toMatchObject({ width: 200, height: 400 })
    await publish({ assets: { ...NO_ASSETS, welcome: answer.json().id } })
    const image = await assetOf(id, answer.json().id)
    expect((await sharp(image.rawPayload).metadata()).exif).toBeUndefined()
    expect(image.headers).toMatchObject({
      'content-type': 'image/png',
      'content-disposition': `inline; filename="${answer.json().id}.png"`,
      'content-security-policy': "sandbox; default-src 'none'",
      'x-content-type-options': 'nosniff',
      'cross-origin-resource-policy': 'same-origin',
    })
  })

  test.each<[string, () => Promise<Buffer> | Buffer, number, string]>([
    ['an SVG', () => SVG, 415, 'UNSUPPORTED_MEDIA_TYPE'],
    ['an HTML file', () => HTML, 415, 'UNSUPPORTED_MEDIA_TYPE'],
    ['a PDF', () => pdf([{ width: 10, height: 10 }]), 415, 'UNSUPPORTED_MEDIA_TYPE'],
    ['nothing', () => Buffer.alloc(0), 415, 'UNSUPPORTED_MEDIA_TYPE'],
    ['an HTML file that starts as a PNG', () => HTML_AS_PNG, 422, 'IMAGE_REFUSED'],
    ['an image of too many pixels', () => plainPng(8_000, 8_000), 422, 'IMAGE_REFUSED'],
    [
      'an image of 3 MB',
      async () => Buffer.concat([await plain('#fff'), Buffer.alloc(3_000_000)]),
      413,
      'BODY_TOO_LARGE',
    ],
  ])('%s is refused, and nothing of it stays', async (_what, make, status, code) => {
    const { id, call } = await openCompany('Refusing')
    const file = await make()
    for (const type of ['image/png', 'image/svg+xml', 'text/html']) {
      const answer = await call('POST', '/assets?kind=icon', file, type)
      expect([answer.statusCode, answer.json()], type).toEqual([status, { code }])
    }
    expect((await rawRows(superDb, 'app.look_asset')).filter((row) => row.company_id === id)).toEqual([])
    expect(await filesOf(id)).toEqual([])
  })

  test('of an unknown kind is refused', async () => {
    const { call } = await openCompany('Kinds')
    for (const query of ['?kind=banner', '']) {
      expect((await call('POST', `/assets${query}`, await plain('#fff'), 'image/png')).statusCode).toBe(400)
    }
  })

  test('is encrypted where it is kept', async () => {
    const { id, upload } = await openCompany('Sealed')
    await upload('icon', await plain('#ff0000'))
    const [objectKey = ''] = await filesOf(id)
    const stored = Buffer.concat(await (await server.deps.files.get(objectKey)).toArray())
    expect(stored.toString('latin1', 0, 4)).toBe('RBF1')
    expect(stored.includes('PNG')).toBe(false)
  })

  test('is not refused because the service that opens it is away, which is logged', async () => {
    const { id, call } = await openCompany('Waiting')
    const { renderer, log } = server.deps
    const render = vi.spyOn(renderer, 'render').mockResolvedValue({ ok: false, reason: 'away' })
    const logged = vi.spyOn(log, 'error')
    onTestFinished(() => {
      render.mockRestore()
      logged.mockRestore()
    })
    const send = async () => call('POST', '/assets?kind=icon', await plain('#fff'), 'image/png')
    const away = await send()
    expect([away.statusCode, away.json()]).toEqual([503, { code: 'PREVIEW_UNAVAILABLE' }])
    expect(logged).toHaveBeenCalledExactlyOnceWith({ company: id }, expect.stringContaining('preview service'))
    // An image that takes the process down with it is about the image.
    render.mockResolvedValue({ ok: false, reason: 'crashed' })
    const crashed = await send()
    expect([crashed.statusCode, crashed.json()]).toEqual([422, { code: 'IMAGE_REFUSED' }])
    expect(logged).toHaveBeenCalledTimes(1)
    expect(await filesOf(id)).toEqual([])
  })

  test('is refused with a reason when the disk is full', async () => {
    const { call } = await openCompany('Full')
    const put = vi.spyOn(server.deps.files, 'put').mockRejectedValueOnce(new StorageFull('There is no room left'))
    onTestFinished(() => put.mockRestore())
    const answer = await call('POST', '/assets?kind=icon', await plain('#fff'), 'image/png')
    expect([answer.statusCode, answer.json()]).toEqual([507, { code: 'STORAGE_FULL' }])
  })

  test('leaves no file behind when it cannot be recorded', async () => {
    const { id, call } = await openCompany('Unlucky')
    await superDb.execute(
      sql`alter table app.look_asset add constraint no_more check (company_id <> ${sql.raw(`'${id}'`)})`,
    )
    onTestFinished(async () => {
      await superDb.execute(sql`alter table app.look_asset drop constraint no_more`)
    })
    expect((await call('POST', '/assets?kind=icon', await plain('#fff'), 'image/png')).statusCode).toBe(500)
    expect(await filesOf(id)).toEqual([])
  })

  test('that no look uses is given up after a day, and its file a week later', async () => {
    const { id, upload, publish, save } = await openCompany('Tidy')
    const ids: string[] = []
    for (const colour of ['#111111', '#222222', '#333333', '#444444'])
      ids.push(await upload('icon', await plain(colour)))
    const [published = '', drafted = '', unused = '', recent = ''] = ids
    await publish({ assets: { ...NO_ASSETS, icon: published } })
    await save({ assets: { ...NO_ASSETS, icon: drafted } })
    await superDb.execute(sql`update app.look_asset set created_at = now() - interval '25 hours'
      where company_id = ${id} and id <> ${recent}`)
    const ofCompany = async (table: string) => (await rawRows(superDb, table)).filter((row) => row.company_id === id)
    const givenUp = (await ofCompany('app.look_asset')).find((row) => row.id === unused)

    const last = await upload('icon', await plain('#555555'))
    expect((await ofCompany('app.look_asset')).map((row) => row.id).sort()).toEqual(
      [published, drafted, recent, last].sort(),
    )
    const [removal, ...others] = await ofCompany('app.file_removal')
    expect(others).toEqual([])
    expect(removal).toMatchObject({ object_key: givenUp?.object_key, reason: 'replaced' })
    const days = (new Date(String(removal?.remove_after)).getTime() - Date.now()) / 86_400_000
    expect(days).toBeCloseTo(7, 1)
    expect(await filesOf(id)).toContain(givenUp?.object_key)
  })
})

describe('the images of a look', () => {
  /** As many images that no look has, a minute apart, from the oldest, `hours` ago. Returns their ids. */
  async function unusedImages(company: string, count: number, hours: number): Promise<string[]> {
    const rows = Array.from({ length: count }, (_, index) => ({
      ...{ id: randomUUID(), companyId: company, kind: 'icon' as const, objectKey: randomUUID() },
      ...{ width: 1, height: 1, sha256: Buffer.alloc(32), byteSize: 1_000 },
      createdAt: new Date(Date.now() - hours * 3_600_000 + index * 60_000),
    }))
    await superDb.insert(lookAsset).values(rows)
    return rows.map(({ id }) => id)
  }
  const imagesOf = async (company: string) =>
    (await rawRows(superDb, 'app.look_asset')).filter((row) => row.company_id === company)

  test('take room in the storage of the company, also while they wait to be removed', async () => {
    const small = await startTestServer(database, { env: { STORAGE_PER_COMPANY: '1' } })
    onTestFinished(small.stop)
    const { id, upload } = await openCompany('Small')
    const { cookie, company } = await administratorOf(id)
    const picture = await plain('#abcdef')
    const send = async () => {
      const answer = await small.call('POST', '/api/look/assets?kind=icon', {
        ...{ cookie, company, body: picture },
        headers: { 'content-type': 'image/png' },
      })
      return [answer.statusCode, answer.json().code]
    }
    await upload('icon', picture)
    const [stored] = await imagesOf(id)
    const size = Number(stored?.byte_size)
    expect(size).toBeGreaterThan(50)

    // Room for one more, and not for two at the same moment.
    const person = { ownerId: (await administratorOf(id)).userId, companyId: id }
    const file = { originalName: 'a.jpg', mediaType: 'image/jpeg' as const, sha256: Buffer.alloc(32) }
    const filled = { ...person, ...file, byteSize: 1_000_000_000 - Math.round(size * 2.5) }
    await superDb.insert(receipt).values({ ...filled, objectKey: randomUUID() })
    expect((await Promise.all([send(), send()])).sort()).toEqual([
      [201, undefined],
      [507, 'COMPANY_STORAGE_FULL'],
    ])
    expect(await filesIn(small, id)).toHaveLength(1)

    // An image that goes takes its room along for the days that its file stays.
    await superDb.execute(
      sql`update app.look_asset set created_at = now() - interval '25 hours' where company_id = ${id}`,
    )
    await superDb
      .update(receipt)
      .set({ byteSize: filled.byteSize - size })
      .where(eq(receipt.companyId, id))
    expect(await send()).toEqual([201, undefined])
    const removed = (await rawRows(superDb, 'app.file_removal')).filter((row) => row.company_id === id)
    expect(removed.map((row) => Number(row.byte_size))).toEqual([size, size])
    expect(await send()).toEqual([507, 'COMPANY_STORAGE_FULL'])
  })

  test('that no look has are ten at most, and the oldest go first', async () => {
    const { id, upload, publish, save } = await openCompany('Collector')
    const [published = '', drafted = ''] = await unusedImages(id, 2, 5)
    await publish({ assets: { ...NO_ASSETS, icon: published } })
    await save({ assets: { ...NO_ASSETS, icon: drafted } })
    const others = await unusedImages(id, 10, 1)
    const last = await upload('icon', await plain('#123456'))
    const kept = (await imagesOf(id)).map((row) => row.id).sort()
    expect(kept).toEqual([published, drafted, ...others.slice(1), last].sort())
    // One that leaves the look is one of them from then on.
    await save({ assets: { ...NO_ASSETS, icon: last } })
    await save({})
    expect((await imagesOf(id)).map((row) => row.id).sort()).toEqual([published, ...others.slice(1), last].sort())
  })

  test('are sixty an hour at most', async () => {
    const { id, call } = await openCompany('Busy')
    const { call: ofOther } = await openCompany('Calm')
    // What is refused as no image counts too, and is quick.
    const send = async (as = call) =>
      (await as('POST', '/assets?kind=icon', Buffer.from('no image'), 'image/png')).json()
    for (let time = 0; time < 60; time++) expect(await send()).toEqual({ code: 'UNSUPPORTED_MEDIA_TYPE' })
    expect(await send()).toEqual({ code: 'RATE_LIMITED', retryAfter: expect.any(Number) })
    // Another administrator does not start again from nothing.
    const { cookie } = await administratorOf(id)
    const body = Buffer.from('no image')
    const headers = { 'content-type': 'image/png' }
    const again = await server.call('POST', '/api/look/assets?kind=icon', { cookie, company: id, body, headers })
    expect(again.statusCode).toBe(429)
    expect(await send(ofOther)).toEqual({ code: 'UNSUPPORTED_MEDIA_TYPE' })
  })
})

/** One more administrator of a company. */
async function administratorOf(company: string) {
  const { id: userId } = await seedPerson(superDb, { email: `admin-${randomUUID()}@acme.test`, secondFactor: true })
  await seedMember(superDb, company, userId, ['admin'])
  return { userId, company, ...(await seedSession(superDb, userId, 'password+totp')) }
}

async function filesIn({ deps }: typeof server, company: string): Promise<string[]> {
  const keys: string[] = []
  for await (const { objectKey } of deps.files.list(company)) keys.push(objectKey)
  return keys
}
const filesOf = (company: string) => filesIn(server, company)

describe('publishing', () => {
  test('shows the look to everyone, with colours that can be read', async () => {
    const { id, publish, upload } = await openCompany('Acme')
    const icon = await upload('icon', await plain('#e8833a'))
    const look = { name: 'Acme expenses', accent: '#e8833a', welcome: 'Hello', footer: 'Acme AG', showBear: false }
    await publish({ ...look, assets: { ...NO_ASSETS, icon } })
    expect(await lookOf(id)).toEqual({
      name: 'Acme expenses',
      colours: companyTheme({ ...NOTHING, ...look }).theme.colors,
      assets: { ...NO_ASSETS, icon },
      welcome: 'Hello',
      showBear: false,
      version: 1,
    })
  })

  test('without a draft publishes the look of Reimbear', async () => {
    const { id, call } = await openCompany('Plain')
    expect((await call('POST', '/publish')).json()).toEqual({ version: 1 })
    expect(await lookOf(id)).toMatchObject({
      name: 'Reimbear',
      colours: reimbearTheme.colors,
      showBear: true,
      version: 1,
    })
  })

  test('and returning to the look of Reimbear are kept in the activity log, and a version never comes back', async () => {
    const { id, admin, call, publish } = await openCompany('Fickle')
    await publish({ name: 'First' })
    await publish({ name: 'Second' })
    expect(await lookOf(id)).toMatchObject({ name: 'Second', version: 2 })

    expect((await call('POST', '/reset')).statusCode).toBe(200)
    expect(await lookOf(id)).toEqual({ version: 0 })
    expect(await publishedLook(server.deps, id)).toBeNull()
    expect((await call('GET', '/draft')).json().draft).toEqual(NOTHING)

    await publish({ name: 'Third' })
    expect(await lookOf(id)).toMatchObject({ name: 'Third', version: 4 })
    expect(await actionsOf(superDb, id)).toEqual(['look.published', 'look.published', 'look.reset', 'look.published'])
    const events = (await rawRows(superDb, 'app.audit_event')).filter((row) => row.company_id === id)
    expect(events.map((row) => row.data)).toEqual([{ version: 1 }, { version: 2 }, { version: 3 }, { version: 4 }])
    expect(events.every((row) => row.actor_id === admin.id)).toBe(true)
  })

  test('at the same moment gives each its own version', async () => {
    const { id, call } = await openCompany('Busy')
    const answers = await Promise.all(Array.from({ length: 10 }, () => call('POST', '/publish')))
    const versions = answers.map((answer) => answer.json().version as number)
    expect(versions.sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    expect((await lookOf(id)).version).toBe(10)
  })
})

describe('an administrator who was let in, and then loses', () => {
  const losses = [
    { loss: 'the role', change: { roles: ['employee' as const] }, refused: [403, { code: 'FORBIDDEN' }] },
    { loss: 'the membership', change: { removedAt: new Date() }, refused: [404, { code: 'NOT_FOUND' }] },
  ]
  const requests: { what: string; method: string; path: string; body?: () => unknown; type?: string }[] = [
    { what: 'saves no draft', method: 'PUT', path: '/draft', body: () => ({ ...NOTHING, name: 'Mine' }) },
    { what: 'publishes nothing', method: 'POST', path: '/publish' },
    { what: 'does not take the look away', method: 'POST', path: '/reset' },
    {
      what: 'leaves no image',
      method: 'POST',
      path: '/assets?kind=icon',
      body: () => plain('#ff0000'),
      type: 'image/png',
    },
  ]
  test.each(losses.flatMap((loss) => requests.map((request) => ({ ...loss, ...request }))))(
    '$loss $what',
    async ({ change, refused, method, path, body, type }) => {
      const { id, admin, call, publish, save } = await openCompany('Dismissing')
      // Every company keeps an administrator.
      const other = await seedPerson(superDb, { email: `other-${randomUUID()}@acme.test`, secondFactor: true })
      await seedMember(superDb, id, other.id, ['admin'])
      await publish({ name: 'Published' })
      await save({ name: 'Prepared' })
      const stored = async () => {
        const tables = ['app.company_look', 'app.look_asset', 'app.audit_event']
        const rows = await Promise.all(tables.map((table) => rawRows(superDb, table)))
        return [rows.map((all) => all.filter((row) => row.company_id === id)), await filesOf(id)]
      }
      const before = await stored()
      const sent = await body?.()

      let answer: ReturnType<typeof call> | undefined
      // The look is held until the request has passed the guard. The right is gone when its turn comes.
      await superDb.transaction(async (tx) => {
        await tx.select().from(companyLook).where(eq(companyLook.companyId, id)).for('update')
        answer = call(method, path, sent, type)
        await untilWaiting(superDb, 1)
        await tx
          .update(membership)
          .set(change)
          .where(and(eq(membership.companyId, id), eq(membership.userId, admin.id)))
      })
      const late = await answer
      expect([late?.statusCode, late?.json()]).toEqual(refused)
      expect(await stored()).toEqual(before)
    },
  )
})

describe('the company of a look', () => {
  test('that does not exist answers like one without a look, and leaves nothing', async () => {
    const nobody = randomUUID()
    expect(await lookOf(nobody)).toEqual({ version: 0 })
    expect((await assetOf(nobody, randomUUID())).statusCode).toBe(404)
    for (const company of ['x', `urn:uuid:${randomUUID()}`]) {
      expect(await lookOf(company)).toEqual({ code: 'INVALID_REQUEST' })
    }
    for (const table of ['app.company_look', 'app.company_key']) {
      expect((await rawRows(superDb, table)).filter((row) => row.company_id === nobody)).toEqual([])
    }
  })

  test('is the only one of the installation, when none is named', async () => {
    const own = await createTestDatabase()
    const ownDb = createDb(own.superuserUrl)
    const small = await startTestServer(own)
    onTestFinished(async () => {
      await small.stop()
      await ownDb.$client.end()
      await own.drop()
    })
    const read = async () => (await small.call('GET', '/api/look')).json()
    expect(await read()).toEqual({ version: 0 })

    const { id } = await seedCompany(ownDb, { name: 'Only' })
    const admin = await seedPerson(ownDb, { email: 'only@acme.test', secondFactor: true })
    await seedMember(ownDb, id, admin.id, ['admin'])
    const { cookie } = await seedSession(ownDb, admin.id, 'password+totp')
    const call = (method: string, path: string, body?: unknown) =>
      small.call(method, `/api/look${path}`, {
        cookie,
        company: id,
        body,
        headers: body instanceof Buffer ? { 'content-type': 'image/png' } : {},
      })
    const icon = (await call('POST', '/assets?kind=icon', await plain('#ff0000'))).json().id
    await call('PUT', '/draft', { ...NOTHING, name: 'Only', assets: { ...NO_ASSETS, icon } })
    await call('POST', '/publish')
    expect(await read()).toMatchObject({ name: 'Only', version: 1 })
    expect((await small.call('GET', `/api/look/assets/${icon}`)).statusCode).toBe(200)

    await seedCompany(ownDb, { name: 'Second' })
    expect(await read()).toEqual({ version: 0 })
    expect((await small.call('GET', `/api/look/assets/${icon}`)).statusCode).toBe(404)
  })

  test("one company's look never appears in another", async () => {
    const companies = await Promise.all(
      (
        [
          ['Red', '#b3001b', [255, 0, 0]],
          ['Blue', '#0050b3', [0, 0, 255]],
        ] as const
      ).map(async ([name, primary, colour]) => {
        const company = await openCompany(name)
        const logo = await company.upload('logo-light', await plain(`rgb(${colour.join(',')})`))
        await company.publish({ name, primary, footer: name, assets: { ...NO_ASSETS, 'logo-light': logo } })
        return { id: company.id, name, primary, colour, logo }
      }),
    )
    const [red, blue] = companies
    if (!red || !blue) throw new Error('There are two companies')
    await Promise.all(
      Array.from({ length: 50 }, async (_, turn) => {
        const [own, other] = turn % 2 === 0 ? [red, blue] : [blue, red]
        const [answer, image, look, foreign] = await Promise.all([
          lookOf(own.id),
          assetOf(own.id, own.logo),
          publishedLook(server.deps, own.id),
          assetOf(own.id, other.logo),
        ])
        expect(answer).toMatchObject({ name: own.name, assets: { 'logo-light': own.logo } })
        expect(answer.colours.light.primary).toBe(own.primary)
        expect(await colourOf(image.rawPayload)).toEqual([...own.colour])
        expect(look).toMatchObject({ name: own.name, footer: own.name })
        expect(look?.theme.colors.light.primary).toBe(own.primary)
        expect(await colourOf(look?.logo?.light ?? Buffer.alloc(0))).toEqual([...own.colour])
        expect(foreign.statusCode).toBe(404)
      }),
    )
  })
})

describe('publishedLook', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  test('gives emails what they need, and one logo stands for both modes when there is no other', async () => {
    const { id, publish, upload } = await openCompany('Mail')
    const [light, dark] = [
      await upload('logo-light', await plain('#ff0000')),
      await upload('logo-dark', await plain('#0000ff')),
    ]
    const look = { name: 'Mail', primary: '#0f5c5c', footer: 'Mail AG', showBear: false }
    await publish({ ...look, assets: { ...NO_ASSETS, 'logo-dark': dark } })
    const first = await publishedLook(server.deps, id)
    expect(first).toEqual({
      name: 'Mail',
      theme: companyTheme({ ...NOTHING, ...look }).theme,
      logo: { light: expect.any(Buffer), dark: expect.any(Buffer) },
      footer: 'Mail AG',
      showBear: false,
      version: 1,
    })
    expect(await colourOf(first?.logo?.light ?? Buffer.alloc(0))).toEqual([0, 0, 255])

    await publish({ ...look, assets: { ...NO_ASSETS, 'logo-light': light, 'logo-dark': dark } })
    const second = await publishedLook(server.deps, id.toUpperCase())
    expect(await colourOf(second?.logo?.light ?? Buffer.alloc(0))).toEqual([255, 0, 0])
    expect(await colourOf(second?.logo?.dark ?? Buffer.alloc(0))).toEqual([0, 0, 255])

    await publish(look)
    expect(await publishedLook(server.deps, id)).toMatchObject({ logo: null, version: 3 })
  })

  test('opens the images once in 60 seconds for a version, and once more after', async () => {
    const { id, publish, upload } = await openCompany('Cached')
    const logo = await upload('logo-light', await plain('#ff0000'))
    await publish({ name: 'Cached', assets: { ...NO_ASSETS, 'logo-light': logo } })
    const get = vi.spyOn(server.deps.files, 'get')
    const now = vi.spyOn(Date, 'now')
    const start = Date.now()
    await Promise.all([publishedLook(server.deps, id), publishedLook(server.deps, id)])
    now.mockReturnValue(start + 59_000)
    await publishedLook(server.deps, id)
    expect(get).toHaveBeenCalledTimes(1)
    now.mockReturnValue(start + 61_000)
    await publishedLook(server.deps, id)
    expect(get).toHaveBeenCalledTimes(2)
  })

  test('does not keep a failure', async () => {
    const { id, publish, upload } = await openCompany('Shaky')
    const logo = await upload('logo-light', await plain('#ff0000'))
    await publish({ assets: { ...NO_ASSETS, 'logo-light': logo } })
    vi.spyOn(server.deps.files, 'get').mockRejectedValueOnce(new Error('The disk did not answer'))
    await expect(publishedLook(server.deps, id)).rejects.toThrow('The disk did not answer')
    expect((await publishedLook(server.deps, id))?.logo).not.toBeNull()
  })

  test('without the file of its logo is the look without a logo, which is logged', async () => {
    const { id, publish, upload } = await openCompany('Restored')
    const logo = await upload('logo-light', await plain('#ff0000'))
    await publish({ name: 'Restored', primary: '#0f5c5c', assets: { ...NO_ASSETS, 'logo-light': logo } })
    for (const objectKey of await filesOf(id)) await server.deps.files.remove(objectKey)
    const logged = vi.spyOn(server.deps.log, 'error')
    expect(await publishedLook(server.deps, id)).toMatchObject({ name: 'Restored', logo: null, version: 1 })
    expect(logged).toHaveBeenCalledExactlyOnceWith({ company: id, image: logo }, expect.any(String))
    // Nor does the image exist for the pages.
    expect((await assetOf(id, logo)).statusCode).toBe(404)
  })

  test('reads a look that was stored without images', async () => {
    const { id, publish } = await openCompany('Older')
    await publish({ name: 'Older' })
    const { assets: _, ...look } = { ...NOTHING, name: 'Older' }
    await superDb.update(companyLook).set({ published: look }).where(eq(companyLook.companyId, id))
    expect(await publishedLook(server.deps, id)).toMatchObject({ name: 'Older', logo: null })
  })
})
