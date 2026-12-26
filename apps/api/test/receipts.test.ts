import { createHash, randomUUID } from 'node:crypto'
import { readFileSync, statSync, utimesSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { PassThrough, Readable } from 'node:stream'
import { buffer } from 'node:stream/consumers'
import { setImmediate as nextTurn, setTimeout as sleep } from 'node:timers/promises'
import type { Role } from '@reimbear/core'
import { eq, sql } from 'drizzle-orm'
import sharp from 'sharp'
import { afterAll, afterEach, beforeAll, describe, expect, onTestFinished, test, vi } from 'vitest'
import { lookAsset, reading } from '../src/db/accounting-schema.ts'
import { membership } from '../src/db/auth-schema.ts'
import { createDb, type Db } from '../src/db/client.ts'
import { expense, fileRemoval, receipt, receiptPage } from '../src/db/expense-schema.ts'
import { withCompany } from '../src/db/with-company.ts'
import { resumeOrphansPass, suspendOrphansPass } from '../src/files/restored.ts'
import { newObjectKey, StorageFull } from '../src/files/store.ts'
import type { Rendered } from '../src/preview/render.ts'
import { cleanUp, cleanupTasks } from '../src/receipts/cleanup.ts'
import { prepareReceipt } from '../src/receipts/prepare.ts'
import { MAX_OPEN_UPLOADS, MAX_UPLOAD_BYTES, storeUpload, uploadOf } from '../src/receipts/upload.ts'
import { seedExpense, seedReport } from './support/expenses.ts'
import { HTML, HTML_AS_PNG, pdf, photoWithPlace } from './support/hostile-files.ts'
import { seedCompany, seedMember, seedPerson, seedSession } from './support/identity.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { attempt, filesIn, photo, type Someone, seedReceipt, sendReceipt } from './support/receipts.ts'
import { countEvents, rawRows } from './support/rows.ts'
import { startTestServer } from './support/server.ts'

let database: TestDatabase
let superDb: Db
let server: Awaited<ReturnType<typeof startTestServer>>
let acme: string
let ada: Someone

/** Adds a person who has sent nothing yet, so that the limits of one test do not touch another. */
async function newPerson(company = acme, roles: Role[] = ['employee']): Promise<Someone> {
  const { id } = await seedPerson(superDb, { email: `${randomUUID()}@acme.test` })
  await seedMember(superDb, company, id, roles)
  return { id, company, cookie: (await seedSession(superDb, id, 'password+totp')).cookie }
}

/** A person in a company of their own, for what looks at all the files of a company. */
async function newCompany(): Promise<Someone> {
  return await newPerson((await seedCompany(superDb)).id)
}

beforeAll(async () => {
  database = await createTestDatabase()
  superDb = createDb(database.superuserUrl)
  acme = (await seedCompany(superDb, { name: 'Acme' })).id
  ada = await newPerson()
  server = await startTestServer(database)
})

afterAll(async () => {
  await server?.stop()
  await superDb?.$client.end()
  await database?.drop()
})

afterEach(() => vi.restoreAllMocks())

const send = (person: Someone, body: unknown, options?: Parameters<typeof sendReceipt>[3]) =>
  sendReceipt(server.call, person, body, options)
const get = (person: Someone, path: string) => server.call('GET', `/api/receipts/${path}`, person)
const remove = (person: Someone, id: string) => server.call('DELETE', `/api/receipts/${id}`, person)

const stored = async (id: string) => (await superDb.select().from(receipt).where(eq(receipt.id, id)))[0]
const filesOf = (person: Someone) => filesIn(server.env.FILES_DIR ?? '').filter((path) => path.includes(person.company))
const pathOf = (key = '') => join(server.env.FILES_DIR ?? '', key.slice(0, 36), key.slice(37, 39), key.slice(37))
const removals = (person: Someone) =>
  superDb.select().from(fileRemoval).where(eq(fileRemoval.companyId, person.company))

const prepare = (person: Someone, id: string, options?: Parameters<typeof attempt>[0]) =>
  prepareReceipt(server.deps, { kind: 'receipt.prepare', companyId: person.company, receiptId: id }, attempt(options))
const renders = (rendered: Rendered) => vi.spyOn(server.deps.renderer, 'render').mockResolvedValue(rendered)

/** What every answer of these routes says to the browser. */
const inert = {
  'content-security-policy': "sandbox; default-src 'none'",
  'x-content-type-options': 'nosniff',
  'cross-origin-resource-policy': 'same-origin',
}

describe('sending a receipt', () => {
  test('the original comes back byte for byte, and its SHA-256 is that of the file', async () => {
    const file = await photo(1_200, 900)
    expect(file.length).toBeGreaterThan(200_000)
    const { id, answer } = await send(ada, file, { name: 'Café du Port.jpg' })
    expect([answer.statusCode, answer.json()]).toEqual([201, { id, sameFileAs: null }])

    const original = await get(ada, `${id}/original`)
    expect(original.rawPayload.equals(file)).toBe(true)
    const sha256 = createHash('sha256').update(file).digest('hex')
    expect((await get(ada, id)).json()).toEqual({
      id,
      name: 'Café du Port.jpg',
      size: file.length,
      sha256,
      receivedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/),
      preview: { state: 'pending', error: null, pages: [], pageCount: null },
      reading: null,
    })
    const events = await superDb.execute(sql`select actor_id, data from app.audit_event where target_id = ${id}`)
    expect(events.rows).toEqual([{ actor_id: ada.id, data: { size: file.length, sha256 } }])
  })

  test('what is on disk is not the file', async () => {
    const person = await newCompany()
    const file = await photo()
    await send(person, file)
    const [path = '', ...others] = filesOf(person)
    expect(others).toEqual([])
    const onDisk = readFileSync(path)
    for (let start = 0; start + 32 <= file.length; start += 32) {
      expect(onDisk.includes(file.subarray(start, start + 32))).toBe(false)
    }
  })

  test('a file is told by its first bytes, whatever its name and its type say', async () => {
    const { id, answer } = await send(ada, await photo(), { name: 'invoice.pdf', type: 'application/pdf' })
    expect(answer.statusCode).toBe(201)
    expect((await get(ada, `${id}/original`)).headers['content-disposition']).toBe(`attachment; filename="${id}.jpg"`)
  })

  test('a file is never called a program, whatever it was sent as', async () => {
    const file = pdf([{ width: 100, height: 100 }])
    const nameOf = async (id: string) => (await get(ada, id)).json().name
    const { id } = await send(ada, file, { name: 'Invoice December.pdf.hta' })
    expect((await stored(id))?.originalName).toBe('Invoice December.pdf')
    expect(await nameOf(id)).toBe('Invoice December.pdf')
    const { id: backwards } = await send(ada, file, { name: 'lunch\u202Efdp.exe' })
    expect(await nameOf(backwards)).toBe('lunchfdp.pdf')

    // One that was stored under the name that it came with.
    await superDb.update(receipt).set({ originalName: '..\\Invoice December.pdf.hta' }).where(eq(receipt.id, id))
    expect(await nameOf(id)).toBe('Invoice December.pdf')
  })

  const heic = Buffer.concat([Buffer.from('\0\0\0\x18ftypheic', 'latin1'), Buffer.alloc(100_000)])
  test.each<[string, unknown, { name?: string; type?: string; id?: string }, number, string]>([
    ['a page of HTML named .jpg', HTML, { name: 'lunch.jpg', type: 'image/jpeg' }, 415, 'UNSUPPORTED_MEDIA_TYPE'],
    ['an SVG named .png', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), {}, 415, 'UNSUPPORTED_MEDIA_TYPE'],
    ['a file shorter than any signature', Buffer.from('x'), {}, 415, 'UNSUPPORTED_MEDIA_TYPE'],
    ['a photo of an iPhone', heic, {}, 415, 'HEIC_NOT_SUPPORTED'],
    ['a photo of an iPhone that says so', heic, { type: 'image/heic' }, 415, 'HEIC_NOT_SUPPORTED'],
    ['an empty file', Buffer.alloc(0), { type: 'image/jpeg' }, 422, 'FILE_EMPTY'],
    ['no file', undefined, {}, 422, 'FILE_EMPTY'],
    ['JSON', { file: 'x' }, { type: 'application/json' }, 415, 'UNSUPPORTED_MEDIA_TYPE'],
    ['no name', HTML, { name: '' }, 400, 'INVALID_REQUEST'],
    ['an id that is none', HTML, { id: 'x' }, 400, 'INVALID_REQUEST'],
    ['an id written as an address', HTML, { id: `urn:uuid:${randomUUID()}` }, 400, 'INVALID_REQUEST'],
  ])('%s is refused, and nothing of it stays', async (_what, body, options, status, code) => {
    const person = await newCompany()
    const { answer } = await send(person, body, options)
    expect([answer.statusCode, answer.json()]).toEqual([status, { code }])
    expect(filesOf(person)).toEqual([])
    expect(await superDb.select().from(receipt).where(eq(receipt.companyId, person.company))).toEqual([])
  })

  test('a query that is not declared is refused', async () => {
    const url = `/api/receipts?id=${randomUUID()}&name=a.jpg&owner=${randomUUID()}`
    const answer = await server.call('POST', url, { ...ada, body: HTML, headers: { 'content-type': 'image/jpeg' } })
    expect([answer.statusCode, answer.json()]).toEqual([400, { code: 'INVALID_REQUEST' }])
  })

  test('the same id sent twice makes one receipt, also at the same moment', async () => {
    const person = await newCompany()
    const [file, id] = [await photo(), randomUUID()]
    const answers = await Promise.all(Array.from({ length: 5 }, () => send(person, file, { id })))
    expect(answers.map(({ answer }) => answer.statusCode).sort()).toEqual([200, 200, 200, 200, 201])
    const again = await send(person, file, { id: id.toUpperCase() })
    expect([again.answer.statusCode, again.answer.json()]).toEqual([200, { id, sameFileAs: null }])
    expect(filesOf(person)).toEqual([pathOf((await stored(id))?.objectKey)])
    expect(await countEvents(superDb, person.company, 'receipt.received')).toBe(1)
  })

  test('an id that is used otherwise is refused, except by another company', async () => {
    const [file, colleague, stranger] = [await photo(), await newPerson(), await newCompany()]
    const { id } = await send(ada, file)
    for (const [person, body] of [
      [ada, await photo()],
      [colleague, file],
    ] as const) {
      const { answer } = await send(person, body, { id })
      expect([answer.statusCode, answer.json()]).toEqual([409, { code: 'ID_ALREADY_USED' }])
    }
    expect((await send(stranger, file, { id })).answer.statusCode).toBe(201)
    expect(filesOf(stranger)).toHaveLength(1)
  })

  test('the same file is named to the person who sent it, and to nobody else', async () => {
    const [file, colleague] = [await photo(), await newPerson()]
    const first = await send(ada, file)
    const second = await send(ada, file)
    expect(second.answer.json()).toEqual({ id: second.id, sameFileAs: first.id })
    expect((await send(ada, file, { id: second.id })).answer.json()).toEqual({ id: second.id, sameFileAs: first.id })
    expect((await send(colleague, file)).answer.json().sameFileAs).toBeNull()
  })
})

describe('an upload that does not end well', () => {
  /** Starts an upload over a real connection, without a Content-Length. */
  async function open(person: Someone) {
    if (!server.app.server.listening) await server.app.listen({ port: 0, host: '127.0.0.1' })
    const { port } = server.app.server.address() as AddressInfo
    const upload = httpRequest({
      port,
      host: '127.0.0.1',
      method: 'POST',
      path: `/api/receipts?id=${randomUUID()}&name=a.jpg`,
      headers: {
        'content-type': 'image/jpeg',
        cookie: person.cookie,
        'x-company-id': person.company,
        origin: 'https://reimbear.example',
      },
    })
    const answered = new Promise<{ status: number | undefined; body: string }>((resolve, reject) => {
      upload.on('error', reject)
      upload.on('response', async (response) => {
        resolve({ status: response.statusCode, body: (await buffer(response)).toString() })
      })
    })
    answered.catch(() => {})
    return { upload, answered }
  }
  const JPEG_START = Buffer.from('ffd8ffe000104a4649460001', 'hex')
  const receipts = (person: Someone) => superDb.select().from(receipt).where(eq(receipt.companyId, person.company))

  test('21 MB without a Content-Length are refused, and leave nothing', async () => {
    const person = await newCompany()
    const { upload, answered } = await open(person)
    Readable.from([JPEG_START, ...Array.from({ length: 21 }, () => Buffer.alloc(1_000_000))]).pipe(upload)
    expect(await answered).toEqual({ status: 413, body: '{"code":"BODY_TOO_LARGE"}' })
    expect(filesOf(person)).toEqual([])
    expect(await receipts(person)).toEqual([])
  })

  test('a stream without an end is cut', async () => {
    const { upload, answered } = await open(await newCompany())
    let megabytes = 0
    async function* endless() {
      yield JPEG_START
      // The server closes the connection. Should it not, this stops by itself and the test fails.
      while (!upload.destroyed && megabytes < 200) {
        megabytes++
        yield Buffer.alloc(1_000_000)
        // The connection cannot say that it was closed before the other work of this process had its turn.
        await nextTurn()
      }
    }
    Readable.from(endless()).pipe(upload)
    await Promise.allSettled([answered])
    await expect.poll(() => upload.destroyed).toBe(true)
    expect(megabytes).toBeLessThan(100)
  })

  test('as much as is allowed is taken', async () => {
    const file = Buffer.concat([JPEG_START, Buffer.alloc(MAX_UPLOAD_BYTES - JPEG_START.length)])
    const person = await newCompany()
    expect((await send(person, file)).answer.statusCode).toBe(201)
    expect((await send(person, Buffer.concat([file, Buffer.alloc(1)]))).answer.statusCode).toBe(413)
    expect(filesOf(person)).toHaveLength(1)
  })

  test('a stream that is cut leaves nothing', async () => {
    const person = await newCompany()
    const { upload } = await open(person)
    upload.write(Buffer.concat([JPEG_START, Buffer.alloc(100_000)]))
    await expect.poll(() => filesOf(person)).toHaveLength(1)
    upload.destroy()
    await expect.poll(() => filesOf(person)).toEqual([])
    expect(await receipts(person)).toEqual([])
  })

  test('a stream that falls silent is given up', async () => {
    const person = await newCompany()
    const body = new PassThrough()
    body.write(JPEG_START)
    const storing = storeUpload(server.deps.files, uploadOf(body, { silenceMs: 50 }), {
      companyId: person.company,
      key: Buffer.alloc(32),
    })
    await expect(storing).rejects.toMatchObject({ statusCode: 400, code: 'INVALID_REQUEST' })
    expect(filesOf(person)).toEqual([])
  })

  test('a slow stream is not a silent one', async () => {
    const body = new PassThrough()
    const storing = storeUpload(server.deps.files, uploadOf(body, { silenceMs: 200 }), {
      companyId: (await newCompany()).company,
      key: Buffer.alloc(32),
    })
    // One byte at a time, so that the signature comes in pieces too.
    for (const byte of JPEG_START) {
      body.write(Buffer.from([byte]))
      await sleep(30)
    }
    body.end()
    expect(await storing).toMatchObject({ mediaType: 'image/jpeg', size: JPEG_START.length })
  })

  /** A body that is never silent and never ends. */
  function trickle(start: Buffer): PassThrough {
    const body = new PassThrough()
    body.write(start)
    const timer = setInterval(() => body.write('x'), 10)
    onTestFinished(() => clearInterval(timer))
    return body
  }

  test('a stream that trickles is cut when its time is over', async () => {
    const person = await newCompany()
    const upload = uploadOf(trickle(JPEG_START), { silenceMs: 5_000, totalMs: 200 })
    const storing = storeUpload(server.deps.files, upload, { companyId: person.company, key: Buffer.alloc(32) })
    await expect(storing).rejects.toMatchObject({ statusCode: 400, code: 'INVALID_REQUEST' })
    expect(filesOf(person)).toEqual([])
    expect(await upload.skipRest()).toBe(false)
  })

  test('a refused stream that trickles is cut much sooner', async () => {
    const person = await newCompany()
    const upload = uploadOf(trickle(HTML), { silenceMs: 5_000, totalMs: 60_000, refusedMs: 200 })
    const storing = storeUpload(server.deps.files, upload, { companyId: person.company, key: Buffer.alloc(32) })
    await expect(storing).rejects.toMatchObject({ code: 'UNSUPPORTED_MEDIA_TYPE' })
    expect(await upload.skipRest()).toBe(false)
  })

  test('a person has so many uploads open at once, and not one more', async () => {
    const [person, other] = [await newCompany(), await newCompany()]
    const all = await Promise.all(Array.from({ length: MAX_OPEN_UPLOADS }, () => open(person)))
    // Refused ones are still being read, and count as well.
    all.forEach(({ upload }, index) => {
      upload.write(index === 0 ? HTML : Buffer.concat([JPEG_START, Buffer.from([index])]))
    })
    await expect.poll(() => filesOf(person)).toHaveLength(MAX_OPEN_UPLOADS - 1)
    const { upload, answered } = await open(person)
    upload.write(JPEG_START)
    expect(await answered).toEqual({ status: 429, body: '{"code":"RATE_LIMITED","retryAfter":5}' })
    expect((await send(other, await photo())).answer.statusCode).toBe(201)

    for (const each of all) each.upload.end()
    const statuses = (await Promise.all(all.map((each) => each.answered))).map(({ status }) => status)
    expect(statuses.sort()).toEqual([...Array(MAX_OPEN_UPLOADS - 1).fill(201), 415])
    expect((await send(person, await photo())).answer.statusCode).toBe(201)
  })

  test('someone who is removed from the company meanwhile leaves nothing', async () => {
    const person = await newCompany()
    const { upload, answered } = await open(person)
    upload.write(JPEG_START)
    await expect.poll(() => filesOf(person)).toHaveLength(1)
    await superDb.update(membership).set({ removedAt: new Date() }).where(eq(membership.userId, person.id))
    upload.end()
    expect(await answered).toEqual({ status: 404, body: '{"code":"NOT_FOUND"}' })
    expect(filesOf(person)).toEqual([])
    expect(await receipts(person)).toEqual([])
  })

  test('a file that the clean-up took for a stray one while it came is refused', async () => {
    const person = await newCompany()
    const { upload, answered } = await open(person)
    upload.write(JPEG_START)
    await expect.poll(() => filesOf(person)).toHaveLength(1)
    const [path = ''] = filesOf(person)
    // Its first bytes would give it the time of now again.
    await expect.poll(() => statSync(path).size).toBeGreaterThan(0)
    const yesterday = new Date(Date.now() - 25 * 3_600_000)
    utimesSync(path, yesterday, yesterday)
    await cleanUp(server.deps)
    expect(await removals(person)).toHaveLength(1)
    upload.end()
    expect(await answered).toEqual({ status: 400, body: '{"code":"INVALID_REQUEST"}' })
    expect(filesOf(person)).toEqual([])
    expect(await receipts(person)).toEqual([])
  })

  test('a full disk answers STORAGE_FULL, and the operator is told', async () => {
    const said = vi.spyOn(server.deps.log, 'error')
    vi.spyOn(server.deps.files, 'put').mockRejectedValue(new StorageFull('There is no room left'))
    const { answer } = await send(ada, await photo())
    expect([answer.statusCode, answer.json()]).toEqual([507, { code: 'STORAGE_FULL' }])
    expect(said).toHaveBeenCalledOnce()
  })
})

describe('the limits', () => {
  const refusals = async (sent: ReturnType<typeof send>[]) =>
    (await Promise.all(sent)).map(({ answer }) => (answer.statusCode < 300 ? 'taken' : answer.json().code))

  test('a person has 200 receipts attached to no expense, and not one more', async () => {
    const person = await newPerson()
    const ids: string[] = []
    for (let count = 0; count < 199; count++) ids.push(await seedReceipt(superDb, acme, person.id))
    // One that was submitted is kept whatever its owner does, so it does not count.
    await seedReceipt(superDb, acme, person.id, { lockedAt: new Date() })
    const [file, id] = [await photo(), randomUUID()]
    expect(await refusals([send(person, file, { id })])).toEqual(['taken'])
    const refused = await send(person, await photo())
    expect([refused.answer.statusCode, refused.answer.json().code]).toEqual([409, 'TOO_MANY_LOOSE_RECEIPTS'])
    // The answer to the 200th was lost: it is no new receipt.
    expect((await send(person, file, { id })).answer.statusCode).toBe(200)

    await seedExpense(superDb, acme, person.id, { receiptId: ids[0] ?? null })
    const files = await Promise.all([photo(), photo(), photo()])
    const results = await refusals(files.map((each) => send(person, each)))
    expect(results.sort()).toEqual(['TOO_MANY_LOOSE_RECEIPTS', 'TOO_MANY_LOOSE_RECEIPTS', 'taken'])
  })

  test('a person sends 300 files a day', async () => {
    const person = await newPerson()
    await superDb.execute(sql`delete from auth.rate_limit`)
    await send(person, await photo())
    await superDb.execute(sql`update auth.rate_limit set count = 299`)
    expect(await refusals([send(person, await photo())])).toEqual(['taken'])
    const { answer } = await send(person, await photo())
    expect([answer.statusCode, answer.json().code]).toEqual([429, 'RATE_LIMITED'])
    expect(answer.json().retryAfter).toBeGreaterThan(80_000)
    expect(await refusals([send(await newPerson(), await photo())])).toEqual(['taken'])
  })

  test('the files of a company, their pages included, stay within its storage', async () => {
    const small = await startTestServer(database, { env: { STORAGE_PER_COMPANY: '1' } })
    onTestFinished(small.stop)
    const [person, other] = [await newCompany(), await newCompany()]
    const file = await photo()
    const sendTo = async (someone: Someone) => {
      const { answer } = await sendReceipt(small.call, someone, file)
      return [answer.statusCode, answer.json().code]
    }
    const id = await seedReceipt(superDb, person.company, person.id, { byteSize: 900_000_000 })
    const page = { companyId: person.company, receiptId: id, page: 1, width: 1, height: 1 }
    await superDb.insert(receiptPage).values({
      ...page,
      objectKey: newObjectKey(person.company),
      // Room for one more such file, and not for two.
      byteSize: 100_000_000 - Math.round(file.length * 1.5),
    })
    const both = await Promise.all([sendTo(person), sendTo(person)])
    expect(both.sort()).toEqual([
      [201, undefined],
      [507, 'COMPANY_STORAGE_FULL'],
    ])
    expect(filesIn(small.env.FILES_DIR ?? '')).toHaveLength(1)
    expect(await sendTo(other)).toEqual([201, undefined])
  })

  test('deleting makes room only once the files are gone', async () => {
    const small = await startTestServer(database, { env: { STORAGE_PER_COMPANY: '1' } })
    onTestFinished(small.stop)
    const person = await newCompany()
    const file = await photo()
    // Room for one more such file, and not for two.
    const byteSize = 1_000_000_000 - Math.round(file.length * 1.5)
    await seedReceipt(superDb, person.company, person.id, { byteSize })
    const { id, answer } = await sendReceipt(small.call, person, file)
    expect(answer.statusCode).toBe(201)
    expect((await small.call('DELETE', `/api/receipts/${id}`, person)).statusCode).toBe(204)
    const refused = await sendReceipt(small.call, person, file)
    expect([refused.answer.statusCode, refused.answer.json()]).toEqual([507, { code: 'COMPANY_STORAGE_FULL' }])

    await superDb.update(fileRemoval).set({ removeAfter: new Date() }).where(eq(fileRemoval.companyId, person.company))
    await cleanUp(small.deps)
    expect((await sendReceipt(small.call, person, file)).answer.statusCode).toBe(201)
  })
})

describe('the preview', () => {
  test('a photo is shown upright, without what its file says beside', async () => {
    const { id } = await send(ada, await photoWithPlace())
    await prepare(ada, id)
    expect((await get(ada, id)).json().preview).toEqual({
      state: 'ready',
      error: null,
      pages: [{ width: 200, height: 400 }],
      pageCount: 1,
    })
    const page = await get(ada, `${id}/pages/1`)
    expect(page.headers).toMatchObject({ 'content-type': 'image/webp', ...inert })
    const shown = await sharp(page.rawPayload).metadata()
    expect([shown.format, shown.width, shown.height, shown.exif]).toEqual(['webp', 200, 400, undefined])
    for (const missing of ['2', '20']) expect((await get(ada, `${id}/pages/${missing}`)).statusCode).toBe(404)
    for (const wrong of ['0', '21', 'x']) expect((await get(ada, `${id}/pages/${wrong}`)).statusCode).toBe(400)
  })

  test('every page of a PDF is shown, in order', async () => {
    const sizes = [
      { width: 100, height: 200 },
      { width: 200, height: 100 },
    ]
    const { id } = await send(ada, pdf(sizes))
    await prepare(ada, id)
    const { preview } = (await get(ada, id)).json()
    expect(preview).toMatchObject({
      pageCount: 2,
      pages: [
        { width: 1000, height: 2000 },
        { width: 2000, height: 1000 },
      ],
    })
    const second = await get(ada, `${id}/pages/2`)
    expect(await sharp(second.rawPayload).metadata()).toMatchObject({ width: 2000, height: 1000 })
  })

  test('a failed preview leaves the original, and the browser can never run it', async () => {
    const files = [HTML_AS_PNG, Buffer.concat([HTML_AS_PNG.subarray(0, 8), Buffer.from('<svg onload="alert(1)"/>')])]
    for (const file of files) {
      const { id } = await send(ada, file, { name: 'photo.png', type: 'image/png' })
      await prepare(ada, id)
      const about = await get(ada, id)
      expect(about.json().preview).toEqual({ state: 'failed', error: 'damaged', pages: [], pageCount: null })
      const original = await get(ada, `${id}/original`)
      expect(original.rawPayload.equals(file)).toBe(true)
      for (const answer of [about, original]) expect(answer.headers).toMatchObject(inert)
      expect(original.headers).toMatchObject({
        'content-type': 'application/octet-stream',
        'content-disposition': `attachment; filename="${id}.png"`,
        'content-length': String(file.length),
      })
      expect((await get(ada, `${id}/pages/1`)).statusCode).toBe(404)
    }
  })

  test('nothing of a PDF is given as something that the browser opens', async () => {
    const { id } = await send(ada, pdf([{ width: 100, height: 100 }]), { name: 'invoice.pdf' })
    await prepare(ada, id)
    const answers = await Promise.all([get(ada, id), get(ada, `${id}/pages/1`), get(ada, `${id}/original`)])
    for (const answer of answers) expect(answer.headers).toMatchObject(inert)
    expect(answers.map((answer) => answer.headers['content-type'])).toEqual([
      expect.stringContaining('application/json'),
      'image/webp',
      'application/octet-stream',
    ])
    expect(answers[2]?.headers['content-disposition']).toBe(`attachment; filename="${id}.pdf"`)
  })

  test('the sixth failed preview of a day is not tried, and is tried the next day', async () => {
    const person = await newCompany()
    const render = renders({ ok: false, reason: 'timeout' })
    const ids: string[] = []
    for (let count = 0; count < 6; count++) {
      const { id } = await send(person, await photo())
      await prepare(person, id)
      ids.push(id)
    }
    expect(render).toHaveBeenCalledTimes(5)
    const errors = async () => Promise.all(ids.map(async (id) => (await stored(id))?.previewError))
    expect(await errors()).toEqual([...Array(5).fill('timeout'), 'too-many-failures'])
    // Another person is not held back.
    const other = await newPerson(person.company)
    await prepare(other, (await send(other, await photo())).id)
    expect(render).toHaveBeenCalledTimes(6)

    await superDb.execute(sql`update auth.rate_limit set window_start = window_start - interval '1 day'`)
    await cleanUp(server.deps)
    const last = ids[5] ?? ''
    expect(await stored(last)).toMatchObject({ previewState: 'pending', previewError: null })
    vi.restoreAllMocks()
    await prepare(person, last)
    expect(await stored(last)).toMatchObject({ previewState: 'ready', previewError: null, pageCount: 1 })
  })

  test('previews that succeed do not count as failures', async () => {
    const person = await newPerson()
    const page = {
      bytes: await sharp(await photo())
        .webp()
        .toBuffer(),
      width: 300,
      height: 200,
    }
    renders({ ok: true, pages: [page], pageCount: 1 })
    for (let count = 0; count < 7; count++) {
      const { id } = await send(person, await photo())
      await prepare(person, id)
      expect((await stored(id))?.previewState).toBe('ready')
    }
  })

  test.each(['crashed', 'away'] as const)(
    'a preview that broke (%s) is tried again, and is written as failed after the last time',
    async (reason) => {
      const person = await newPerson()
      const { id } = await send(person, await photo())
      renders({ ok: false, reason })
      // More often than a person may fail in a day: only what is given up counts.
      for (let count = 0; count < 7; count++) await expect(prepare(person, id)).rejects.toThrow()
      expect(await stored(id)).toMatchObject({ previewState: 'pending', previewError: null })
      await prepare(person, id, { last: true })
      expect(await stored(id)).toMatchObject({ previewState: 'failed', previewError: 'crashed' })
    },
  )

  test('a store that fails on the last attempt ends the preview too', async () => {
    const { id } = await send(ada, await photo())
    vi.spyOn(server.deps.files, 'get').mockRejectedValue(new Error('the disk does not answer'))
    await expect(prepare(ada, id, { last: true })).rejects.toThrow('the disk does not answer')
    expect(await stored(id)).toMatchObject({ previewState: 'failed', previewError: 'crashed' })
  })

  test('pages that were stored before a crash already wait for their removal', async () => {
    const person = await newCompany()
    const page = { width: 10, height: 10 }
    const { id } = await send(person, pdf([page, page, page]))
    const put = server.deps.files.put
    let stores = 0
    vi.spyOn(server.deps.files, 'put').mockImplementation(async (key, body) => {
      if (++stores === 3) throw new Error('the server stopped')
      await put(key, body)
    })
    await expect(prepare(person, id)).rejects.toThrow('the server stopped')
    const aside = (await removals(person)).map((row) => pathOf(row.objectKey))
    const pages = filesOf(person).filter((path) => aside.includes(path))
    expect([aside.length, pages.length, filesOf(person).length]).toEqual([3, 2, 3])
    for (const { byteSize } of await removals(person)) expect(byteSize).toBeGreaterThan(0)
  })

  test('pages that were removed while the others were stored are drawn again', async () => {
    const person = await newCompany()
    const page = { width: 10, height: 10 }
    const { id } = await send(person, pdf([page, page]))
    const put = server.deps.files.put
    let stores = 0
    const slow = vi.spyOn(server.deps.files, 'put').mockImplementation(async (key, body) => {
      await put(key, body)
      if (++stores < 2) return
      await superDb
        .update(fileRemoval)
        .set({ removeAfter: new Date() })
        .where(eq(fileRemoval.companyId, person.company))
      await cleanUp(server.deps)
    })
    await expect(prepare(person, id)).rejects.toThrow('Pages were removed')
    expect(await stored(id)).toMatchObject({ previewState: 'pending' })
    expect(await superDb.select().from(receiptPage).where(eq(receiptPage.receiptId, id))).toEqual([])
    slow.mockRestore()
    await prepare(person, id)
    for (const number of [1, 2]) expect((await get(person, `${id}/pages/${number}`)).statusCode).toBe(200)
  })

  test('a job that runs twice at once keeps one set of pages, and one that comes late changes nothing', async () => {
    const person = await newCompany()
    const { id } = await send(person, await photo())
    await Promise.all([prepare(person, id), prepare(person, id)])
    await prepare(person, id)
    const pages = await superDb.select().from(receiptPage).where(eq(receiptPage.receiptId, id))
    expect(pages).toHaveLength(1)
    // The pages that lost are put aside, and nothing is stored that nobody owns.
    const owned = [(await stored(id))?.objectKey, ...pages.map((page) => page.objectKey)]
    const aside = (await removals(person)).map((row) => row.objectKey)
    expect(aside).toHaveLength(1)
    expect(filesOf(person).sort()).toEqual([...owned, ...aside].map(pathOf).sort())
  })

  test('a receipt deleted while it is drawn does not come back', async () => {
    const person = await newCompany()
    const { id } = await send(person, await photo())
    const render = server.deps.renderer.render
    vi.spyOn(server.deps.renderer, 'render').mockImplementation(async (...args) => {
      expect((await remove(person, id)).statusCode).toBe(204)
      return await render(...args)
    })
    await prepare(person, id)
    expect(await stored(id)).toBeUndefined()
    expect(await rawRows(superDb, `app.receipt_page where company_id = '${person.company}'`)).toEqual([])
  })

  test('whoever has more previews waiting comes later', async () => {
    const queueJob = vi.spyOn(server.deps.outbox, 'queueJob')
    const [person, other] = [await newPerson(), await newPerson()]
    for (const someone of [person, person, person, other]) await send(someone, await photo())
    expect(queueJob.mock.calls.map(([, , options]) => 0 + (options?.priority ?? 0))).toEqual([0, -1, -2, 0])
  })

  test('the last reading of a receipt is told with it', async () => {
    const { id } = await send(ada, await photo())
    const row = { companyId: acme, receiptId: id, provider: 'anthropic' as const }
    const fields = { merchant: { value: 'Café du Port' } }
    await superDb.insert(reading).values([
      { ...row, state: 'failed', reason: 'timeout', createdAt: new Date('2026-12-01') },
      { ...row, state: 'done', fields, createdAt: new Date('2026-12-02') },
    ])
    expect((await get(ada, id)).json().reading).toEqual({ state: 'done', reason: null, fields })
  })
})

test('a receipt is prepared soon after it was sent', { timeout: 60_000 }, async () => {
  const own = await createTestDatabase()
  const ownDb = createDb(own.superuserUrl)
  const running = await startTestServer(own, { background: true })
  onTestFinished(async () => {
    await running.stop()
    await ownDb.$client.end()
    await own.drop()
  })
  const company = (await seedCompany(ownDb)).id
  const { id: userId } = await seedPerson(ownDb, { email: 'ada@acme.test' })
  await seedMember(ownDb, company, userId, ['employee'])
  const person = { id: userId, company, cookie: (await seedSession(ownDb, userId, 'password+totp')).cookie }
  const { id } = await sendReceipt(running.call, person, await photo())
  const state = async () => (await running.call('GET', `/api/receipts/${id}`, person)).json().preview.state
  await expect.poll(state, { timeout: 45_000 }).toBe('ready')
})

describe('deleting a receipt', () => {
  test('takes the receipt at once, and its files seven days later', async () => {
    const person = await newCompany()
    const { id } = await send(person, await photo())
    await prepare(person, id)
    const files = filesOf(person)
    expect(files).toHaveLength(2)
    const [page] = await superDb.select().from(receiptPage).where(eq(receiptPage.receiptId, id))
    const sizes = [(await stored(id))?.byteSize, page?.byteSize]
    const answer = await remove(person, id)
    expect([answer.statusCode, answer.body]).toEqual([204, ''])
    for (const path of [id, `${id}/pages/1`, `${id}/original`]) expect((await get(person, path)).statusCode).toBe(404)
    expect((await remove(person, id)).statusCode).toBe(404)
    expect(await countEvents(superDb, person.company, 'receipt.deleted')).toBe(1)

    const aside = await removals(person)
    expect(aside.map((row) => [row.reason, pathOf(row.objectKey)]).sort()).toEqual(
      files.map((path) => ['deleted', path]).sort(),
    )
    expect(aside.map((row) => row.byteSize).sort()).toEqual(sizes.sort())
    await superDb.execute(sql`update app.file_removal set remove_after = remove_after - interval '167 hours'`)
    await cleanUp(server.deps)
    expect(filesOf(person)).toHaveLength(2)
    await superDb.execute(sql`update app.file_removal set remove_after = remove_after - interval '61 minutes'`)
    await cleanUp(server.deps)
    expect(filesOf(person)).toEqual([])
    expect(await removals(person)).toEqual([])
  })

  test('is for its owner, and only until it was submitted', async () => {
    const colleague = await newPerson(acme, ['admin'])
    const { id } = await send(ada, await photo())
    expect((await remove(colleague, id)).json()).toEqual({ code: 'NOT_FOUND' })
    await superDb.update(receipt).set({ lockedAt: new Date() }).where(eq(receipt.id, id))
    const answer = await remove(ada, id)
    expect([answer.statusCode, answer.json()]).toEqual([409, { code: 'RECEIPT_LOCKED' }])
    expect(await stored(id)).toBeDefined()
  })

  test('takes it out of the expense of a draft, with its reading', async () => {
    const { id } = await send(ada, await photo())
    const readingId = randomUUID()
    await superDb.insert(reading).values({ id: readingId, companyId: acme, receiptId: id, provider: 'anthropic' })
    const { expenseIds } = await seedReport(superDb, acme, ada.id, {
      state: 'draft',
      expenses: [{ receiptId: id, readingId }],
    })
    expect((await remove(ada, id)).statusCode).toBe(204)
    const [held] = await superDb
      .select()
      .from(expense)
      .where(eq(expense.id, expenseIds[0] ?? ''))
    expect(held).toMatchObject({ receiptId: null, readingId: null, version: 2, amount: 4650 })
  })
})

describe('the daily clean-up', () => {
  /** Stores a file that nobody owns, written so many hours ago. Returns its key. */
  async function strayFile(person: Someone, hours: number): Promise<string> {
    const key = newObjectKey(person.company)
    await server.deps.files.put(key, Readable.from([Buffer.from('a file')]))
    age(key, hours)
    return key
  }
  function age(key: string, hours: number): void {
    const then = new Date(Date.now() - hours * 3_600_000)
    utimesSync(pathOf(key), then, then)
  }

  test('puts aside what a crash left, and nothing that has an owner or is recent', async () => {
    const person = await newCompany()
    const { id } = await send(person, await photo())
    await prepare(person, id)
    const [page] = await superDb.select().from(receiptPage).where(eq(receiptPage.receiptId, id))
    // The server stops between the file and its row.
    vi.spyOn(server.deps.audit, 'recordEvent').mockRejectedValueOnce(new Error('the server stopped'))
    expect((await send(person, await photo())).answer.statusCode).toBe(500)
    const known = [(await stored(id))?.objectKey, page?.objectKey]
    const crashed = (await listed(person)).find((key) => !known.includes(key)) ?? ''
    for (const key of [...known, crashed]) age(key ?? '', 25)
    const look = await strayFile(person, 25)
    const image = { kind: 'icon' as const, width: 1, height: 1, sha256: Buffer.alloc(32), byteSize: 1 }
    await superDb.insert(lookAsset).values({ companyId: person.company, objectKey: look, ...image })
    const recent = await strayFile(person, 23)

    await cleanUp(server.deps)
    const aside = await removals(person)
    expect(aside.map((row) => [row.objectKey, row.reason])).toEqual([[crashed, 'orphan']])
    expect(aside[0]?.byteSize).toBe(readFileSync(pathOf(crashed)).length)
    expect(aside[0]?.removeAfter.getTime()).toBeGreaterThan(Date.now() + 6.9 * 86_400_000)
    expect((await listed(person)).sort()).toEqual([...known, crashed, look, recent].sort())
    await cleanUp(server.deps)
    expect(await removals(person)).toHaveLength(1)
  })

  async function listed(person: Someone): Promise<string[]> {
    const keys: string[] = []
    for await (const { objectKey } of server.deps.files.list(person.company)) keys.push(objectKey)
    return keys
  }

  test('keeps a file that is due but has an owner, and forgets that it was due', async () => {
    const person = await newCompany()
    const { id } = await send(person, await photo())
    await prepare(person, id)
    const [page] = await superDb.select().from(receiptPage).where(eq(receiptPage.receiptId, id))
    const [look, stray] = [await strayFile(person, 1), await strayFile(person, 1)]
    const image = { kind: 'icon' as const, width: 1, height: 1, sha256: Buffer.alloc(32), byteSize: 1 }
    await superDb.insert(lookAsset).values({ companyId: person.company, objectKey: look, ...image })
    await superDb.update(receipt).set({ lockedAt: new Date(), retainUntil: '2036-12-31' }).where(eq(receipt.id, id))
    const owned = [(await stored(id))?.objectKey ?? '', page?.objectKey ?? '', look]
    await superDb.insert(fileRemoval).values(
      [...owned, stray].map((objectKey) => {
        return { companyId: person.company, objectKey, reason: 'orphan' as const, removeAfter: new Date() }
      }),
    )
    await cleanUp(server.deps)
    expect((await listed(person)).sort()).toEqual(owned.sort())
    expect(await removals(person)).toEqual([])
    for (const path of [`${id}/original`, `${id}/pages/1`]) expect((await get(person, path)).statusCode).toBe(200)
  })

  test('tries again to remove a file that the disk did not let go', async () => {
    const person = await newCompany()
    const stray = await strayFile(person, 1)
    const row = { companyId: person.company, objectKey: stray, reason: 'orphan' as const, removeAfter: new Date() }
    await superDb.insert(fileRemoval).values(row)
    vi.spyOn(server.deps.files, 'remove').mockRejectedValueOnce(new Error('the disk does not answer'))
    await cleanUp(server.deps)
    expect([await listed(person), (await removals(person)).length]).toEqual([[stray], 1])
    await cleanUp(server.deps)
    expect([await listed(person), await removals(person)]).toEqual([[], []])
  })

  test('stops at 21 files that nobody owns, and says so', async () => {
    const [many, few] = [await newCompany(), await newCompany()]
    for (let count = 0; count < 21; count++) await strayFile(many, 25)
    for (let count = 0; count < 20; count++) await strayFile(few, 25)
    const said = vi.spyOn(server.deps.log, 'error')
    await cleanUp(server.deps)
    expect(await removals(many)).toEqual([])
    expect(await removals(few)).toHaveLength(20)
    expect(said.mock.calls.map(([fields]) => fields)).toEqual([{ company: many.company, files: 21 }])
  })

  test('goes on with the other companies when one fails', async () => {
    const [broken, whole] = [await newCompany(), await newCompany()]
    for (const person of [broken, whole]) await strayFile(person, 25)
    const said = vi.spyOn(server.deps.log, 'error')
    const list = server.deps.files.list
    vi.spyOn(server.deps.files, 'list').mockImplementation((company) => {
      if (company === broken.company) throw new Error('a folder cannot be read')
      return list(company)
    })
    await cleanUp(server.deps)
    expect(await removals(whole)).toHaveLength(1)
    expect(said.mock.calls.map(([fields]) => fields)).toContainEqual({ company: broken.company, code: 'Error' })
  })

  test('queues a preview that never ended three times, then ends it', async () => {
    const person = await newCompany()
    const { id } = await send(person, await photo())
    const old = await seedReceipt(superDb, person.company, person.id, { receivedAt: new Date(Date.now() - 3_660_000) })
    const queueJob = vi.spyOn(server.deps.outbox, 'queueJob')
    const queuedAgain = () => queueJob.mock.calls.map(([, job]) => 'receiptId' in job && job.receiptId)
    const inThisCompany = () => queuedAgain().filter((each) => each === old || each === id)
    for (let day = 1; day <= 3; day++) {
      await cleanUp(server.deps)
      expect(inThisCompany()).toEqual(Array(day).fill(old))
      expect((await stored(old))?.previewState).toBe('pending')
    }
    await cleanUp(server.deps)
    expect(inThisCompany()).toHaveLength(3)
    expect(await stored(old)).toMatchObject({ previewState: 'failed', previewError: 'crashed' })
    expect((await stored(id))?.previewState).toBe('pending')
  })

  test('runs once a day, however often the server starts, and again after a failure', async () => {
    const person = await newCompany()
    await superDb.execute(sql`delete from auth.rate_limit`)
    const [task, ...others] = cleanupTasks(server.deps)
    expect([task?.name, others]).toEqual(['receipts:clean-up', []])
    const companies = vi.spyOn(server.deps.authDb, 'select').mockImplementationOnce(() => {
      throw new Error('the database does not answer')
    })
    await expect(task?.run()).rejects.toThrow('the database does not answer')
    companies.mockRestore()
    await strayFile(person, 25)
    await task?.run()
    expect(await removals(person)).toHaveLength(1)
    await strayFile(person, 25)
    await cleanupTasks(server.deps)[0]?.run()
    expect(await removals(person)).toHaveLength(1)
  })

  test('leaves alone what nobody owns after a restore, until an operator has looked', async () => {
    const person = await newCompany()
    await strayFile(person, 25)
    await suspendOrphansPass(server.deps.config.filesDir)
    onTestFinished(() => resumeOrphansPass(server.deps.config.filesDir))
    await cleanUp(server.deps)
    expect(await removals(person)).toHaveLength(0)
    await resumeOrphansPass(server.deps.config.filesDir)
    await cleanUp(server.deps)
    expect(await removals(person)).toHaveLength(1)
  })
})

test('a file that was altered on the disk is not given out', async () => {
  const { id } = await send(ada, await photo())
  const other = await send(ada, await photo())
  const [first, second] = [await stored(id), await stored(other.id)]
  // One file in the place of the other.
  const key = first?.objectKey ?? ''
  await server.deps.files.remove(key)
  await server.deps.files.put(key, await server.deps.files.get(second?.objectKey ?? ''))
  const answer = await get(ada, `${id}/original`)
  expect([answer.statusCode, answer.json().code]).toEqual([500, 'SERVER_ERROR'])
  expect(answer.headers['content-length']).toBe(String(answer.rawPayload.length))
})

test('a receipt whose row is of another company is out of reach', async () => {
  const stranger = await newCompany()
  const { id } = await send(ada, await photo())
  for (const path of [id, `${id}/pages/1`, `${id}/original`]) {
    expect((await get(stranger, path)).json()).toEqual({ code: 'NOT_FOUND' })
  }
  expect((await remove(stranger, id)).statusCode).toBe(404)
  const rows = await withCompany(server.deps.db, stranger.company, (tx) =>
    tx.select().from(receipt).where(eq(receipt.id, id)),
  )
  expect(rows).toEqual([])
})
