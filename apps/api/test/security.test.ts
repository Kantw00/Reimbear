import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { type AddressInfo, connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Writable } from 'node:stream'
import { text } from 'node:stream/consumers'
import type { Role } from '@reimbear/core'
import { sql } from 'drizzle-orm'
import type { FastifyInstance, LightMyRequestResponse } from 'fastify'
import { afterAll, beforeAll, describe, expect, onTestFinished, test } from 'vitest'
import { declaredRoutes, routesWithoutAccessRule } from '../src/auth/access.ts'
import { base32Decode, hotp } from '../src/auth/totp.ts'
import { createDb, type Db } from '../src/db/client.ts'
import { seedCompany, seedMember, seedPerson, seedSession } from './support/identity.ts'
import { startOidcIdp } from './support/oidc-idp.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { type Call, startTestServer } from './support/server.ts'
import { valid } from './valid-env.ts'

type Actor = { memberId: string; email: string; companyId: string; cookie: string }

const PASSWORD = 'correct horse battery staple'

let database: TestDatabase
let superDb: Db
let server: Awaited<ReturnType<typeof startTestServer>>
let app: FastifyInstance
let call: Call
let admin: Actor
let otherAdmin: Actor
let employee: Actor

beforeAll(async () => {
  database = await createTestDatabase()
  superDb = createDb(database.superuserUrl)
  server = await startTestServer(database, { background: true })
  ;({ app, call } = server)
  const { id } = await seedCompany(superDb, { name: 'Acme' })
  admin = await seedActor(id, ['admin'])
  otherAdmin = await seedActor(id, ['admin'])
  employee = await seedActor(id, ['employee'])
})

afterAll(async () => {
  await server?.stop()
  await superDb?.$client.end()
  await database?.drop()
})

async function seedActor(companyId: string, roles: Role[]): Promise<Actor> {
  // The mail server is shared with other test files, and each has a domain of its own.
  const { id, email } = await seedPerson(superDb, { email: `${randomUUID()}@security.test`, password: PASSWORD })
  const { id: memberId } = await seedMember(superDb, companyId, id, roles)
  return { memberId, email, companyId, cookie: (await seedSession(superDb, id, 'password+totp')).cookie }
}

const signIn = (email: string) => call('POST', '/api/session/password', { body: { email, password: PASSWORD } })

const refusedSsoCallback = () => call('GET', `/api/sso/${randomUUID()}/${randomUUID()}/oidc/callback?state=forged`)

describe('the headers of an answer', () => {
  test('pages forbid inline scripts and framing', async () => {
    const csp = String((await app.inject('/')).headers['content-security-policy'])
    expect(csp.split(';').sort()).toEqual([
      "base-uri 'self'",
      "connect-src 'self'",
      "default-src 'self'",
      "font-src 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
      "img-src 'self' blob:",
      "object-src 'none'",
      "script-src 'self'",
      "style-src 'self'",
    ])
  })

  test('a refusal carries the headers too', async () => {
    const answers = [
      [await call('GET', '/api/session'), 401],
      [await refusedSsoCallback(), 403],
      [await call('POST', '/nothing'), 404],
    ] as const
    for (const [answer, status] of answers) {
      expect(answer.statusCode).toBe(status)
      expect([answer.headers['x-content-type-options'], answer.headers['referrer-policy']]).toEqual([
        'nosniff',
        'no-referrer',
      ])
      expect(answer.headers['content-security-policy']).toContain("frame-ancestors 'none'")
    }
  })

  test('the proxy alone tells browsers to use HTTPS', async () => {
    expect((await app.inject('/')).headers).not.toHaveProperty('strict-transport-security')
  })

  test.each([
    ['an address that cannot be decoded', 400, ['GET /%zz HTTP/1.1', 'Host: localhost', 'Connection: close']],
    ['a request without a host', 400, ['GET / HTTP/1.1']],
    ['a method that does not exist', 400, ['BREW / HTTP/1.1', 'Host: localhost']],
  ])('the answer to %s, which reaches no route, carries them', async (_name, status, lines) => {
    const { app, stop } = await startTestServer(database)
    onTestFinished(stop)
    await app.listen({ host: '127.0.0.1', port: 0 })
    const socket = connect((app.server.address() as AddressInfo).port, '127.0.0.1')
    socket.write(`${lines.join('\r\n')}\r\n\r\n`)
    const answer = (await text(socket)).toLowerCase()
    expect(answer).toContain(`http/1.1 ${status} `)
    expect(answer).toContain('\r\nx-content-type-options: nosniff\r\n')
    expect(answer).toContain('\r\nreferrer-policy: no-referrer\r\n')
    expect(answer).toMatch(/\r\ncontent-security-policy: [^\r]*frame-ancestors 'none'/)
  })
})

describe('the web app', () => {
  const indexPage = readFileSync(join(import.meta.dirname, 'fixtures/web/index.html'), 'utf8')

  test.each(['/', '/members', '/settings/sso?tested=1', '/index.html', '/assets', '/apis'])(
    'its page answers %s, and is asked for again each time',
    async (url) => {
      const answer = await call('GET', url)
      expect([answer.statusCode, answer.headers['cache-control'], answer.headers['content-type']]).toEqual([
        200,
        'no-cache',
        'text/html; charset=utf-8',
      ])
      expect(answer.body).toBe(indexPage)
    },
  )

  test('a browser keeps its assets, whose names change with their content', async () => {
    const answer = await call('GET', '/assets/app.js')
    expect([answer.statusCode, answer.headers['cache-control']]).toEqual([200, 'public, max-age=31536000, immutable'])
    expect(answer.headers['content-type']).toMatch(/^(text|application)\/javascript/)
    expect(answer.body).toContain('The web app of the tests')
  })

  test.each(['/api/nothing', '/%61pi/nothing', '/api%2Fnothing', '/api/', '/api/session/password'])(
    'an unknown address of the API is still refused: %s',
    async (url) => {
      const answer = await call('GET', url)
      expect([answer.statusCode, answer.json(), answer.headers['cache-control']]).toEqual([
        404,
        { code: 'NOT_FOUND' },
        'no-store',
      ])
    },
  )

  test.each([
    ['climbs', '/..%2f..%2fpackage.json'],
    ['climbs further', '/..%2f..%2f..%2fpackage.json'],
    ['climbs in clear', '/../../../package.json'],
    ['climbs from a folder', '/assets/..%2f..%2f..%2f..%2fpackage.json'],
    ['climbs with dots that are encoded', '/%2e%2e/%2e%2e/%2e%2e/package.json'],
    ['climbs with backslashes', '/..%5c..%5c..%5cpackage.json'],
    ['is the whole path of a file', `/${encodeURIComponent(join(import.meta.dirname, '../package.json'))}`],
  ])('no file outside its folder is served to an address that %s', async (_name, url) => {
    expect((await call('GET', url)).body).toBe(indexPage)
  })

  describe('a condition or a range in the request', () => {
    const errors: string[] = []
    let web: Awaited<ReturnType<typeof startTestServer>>

    beforeAll(async () => {
      const logStream = new Writable({
        write(chunk, _encoding, done) {
          errors.push(String(chunk))
          done()
        },
      })
      web = await startTestServer(database, { env: { LOG_LEVEL: 'error' }, build: { logStream } })
    })

    afterAll(() => web?.stop())

    describe.each(['/', '/members', '/assets/app.js'])('for %s', (url) => {
      test.each([
        ['a range past the end', { range: 'bytes=99999999-' }, 416, 'RANGE_NOT_SATISFIABLE'],
        ['another version', { 'if-match': '"x"' }, 412, 'PRECONDITION_FAILED'],
        [
          'no change since a date before the last one',
          { 'if-unmodified-since': 'Thu, 01 Jan 1970 00:00:00 GMT' },
          412,
          'PRECONDITION_FAILED',
        ],
      ])('%s is refused, and is no error of the server', async (_name, headers, status, code) => {
        const size = (await web.call('GET', url)).rawPayload.length
        const answer = await web.call('GET', url, { headers })
        expect([answer.statusCode, answer.json(), answer.headers['cache-control']]).toEqual([
          status,
          { code },
          'no-store',
        ])
        // Says how long the file is, so that the client can ask again.
        expect(answer.headers['content-range']).toBe(status === 416 ? `bytes */${size}` : undefined)
        expect(errors).toEqual([])
      })

      test('one that can be met is', async () => {
        const whole = await web.call('GET', url)
        const etag = String(whole.headers.etag)
        const part = await web.call('GET', url, { headers: { range: 'bytes=0-4', 'if-match': etag } })
        expect([part.statusCode, part.body]).toEqual([206, whole.body.slice(0, 5)])
        expect((await web.call('GET', url, { headers: { 'if-none-match': etag } })).statusCode).toBe(304)
      })
    })
  })

  test('the manifest for the home screen of a phone is served as one, under a policy that lets the page read it', async () => {
    const { statusCode, headers } = await call('GET', '/manifest.webmanifest')
    expect([statusCode, headers['content-type'], headers['cache-control']]).toEqual([
      200,
      'application/manifest+json',
      'no-cache',
    ])
    const policy = String(headers['content-security-policy'])
    expect(policy).toContain("default-src 'self'")
    expect(policy).not.toContain('manifest-src')
  })

  test('a text beside the page, such as the licences of others, is served as text', async () => {
    const answer = await call('GET', '/THIRD-PARTY-NOTICES.txt')
    expect([answer.statusCode, answer.headers['content-type']]).toEqual([200, 'text/plain; charset=utf-8'])
    expect(answer.body).toContain('The licences of others')
  })

  test('without its folder, the server has the API only', async () => {
    const { app, call, stop } = await startTestServer(database, { env: { WEB_ROOT: '' } })
    onTestFinished(stop)
    expect(declaredRoutes(app).map((route) => route.url)).not.toContain('/*')
    expect((await call('GET', '/')).json()).toEqual({ code: 'NOT_FOUND' })
  })

  test('the server does not start with a folder that holds no web app', async () => {
    const empty = mkdtempSync(join(tmpdir(), 'reimbear-web-'))
    onTestFinished(() => rmSync(empty, { recursive: true }))
    for (const WEB_ROOT of [empty, join(empty, 'missing')]) {
      await expect(startTestServer(database, { env: { WEB_ROOT } })).rejects.toThrow('WEB_ROOT')
    }
  })

  test('is not part of the description of the API', async () => {
    expect(Object.keys((await call('GET', '/api/openapi.json')).json().paths)).not.toContain('/{*}')
    expect((await call('GET', '/api/openapi.json')).body).not.toContain('"/*"')
  })
})

test('session cookies are protected', async () => {
  expect((await signIn(employee.email)).headers['set-cookie']).toMatch(/HttpOnly.*Secure.*SameSite=Lax/i)
})

test('a change sent from another site is refused', async () => {
  const { cookie, companyId: company } = admin
  const rename = (origin: string | undefined) =>
    call('PATCH', '/api/companies/current', { cookie, company, origin, body: { name: 'Acme' } })
  const refused = await rename('https://evil.test')
  expect([refused.statusCode, refused.json()]).toEqual([403, { code: 'CROSS_SITE_REQUEST' }])
  expect((await rename(undefined)).statusCode).toBe(200)
})

test('a body over 1 MB is refused', async () => {
  const postBytes = async (size: number) => {
    const around = JSON.stringify({ other: '' }).length
    const body = { other: 'x'.repeat(size - around) }
    const answer = await call('POST', '/api/session/password', { body, ip: '198.51.100.20' })
    return [answer.statusCode, answer.json()]
  }
  expect(await postBytes(1_048_577)).toEqual([413, { code: 'BODY_TOO_LARGE' }])
  // One byte less is read, and then refused for what it says.
  expect(await postBytes(1_048_576)).toEqual([400, { code: 'INVALID_REQUEST' }])
})

test('every route declares its access', () => expect(routesWithoutAccessRule(app)).toEqual([]))

test('all administrators are told about a new administrator', async () => {
  const { cookie, companyId: company } = admin
  const promoted = await call('PATCH', `/api/members/${employee.memberId}`, {
    cookie,
    company,
    body: { roles: ['admin'] },
  })
  expect(promoted.statusCode).toBe(200)
  await expect.poll(() => server.mailbox.subjectsFor(otherAdmin.email)).toContain('New administrator in Acme')
})

/** The `Cookie` header that a browser sends after an answer. */
const cookiesOf = (answer: LightMyRequestResponse) =>
  answer.cookies
    .filter(({ value }) => value !== '')
    .map(({ name, value }) => `${name}=${value}`)
    .join('; ')

const escaped = (secret: string) => secret.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Lives the first day of a company on a server that logs all it can: the setup, an invitation, a reset of a password
 * and a sign-in through an identity provider. Returns the log, and an expression that finds each secret that was used.
 */
async function logsAfterSignInAndSsoSetup(): Promise<{ log: string; secretsUsed: RegExp }> {
  const secrets = new Set<string>()
  const secret = (value: string | undefined): string => {
    if (!value) throw new Error('There is no secret to look for')
    secrets.add(value)
    return value
  }
  /** Six digits can be part of a longer number by chance, such as a time. */
  const codes = new Set<string>()
  const codeOf = (key: Buffer, offset = 0): string => {
    const code = hotp(key, Math.floor(Date.now() / 30_000) + offset)
    codes.add(code)
    return code
  }
  let log = ''
  const logStream = new Writable({
    write(chunk, _encoding, done) {
      log += String(chunk)
      done()
    },
  })
  const txtRecords = new Map<string, string[][]>()

  const database = await createTestDatabase()
  onTestFinished(() => database.drop())
  const idp = await startOidcIdp()
  onTestFinished(() => idp.stop())
  const { call, mailbox, stop } = await startTestServer(database, {
    background: true,
    env: { LOG_LEVEL: 'trace', SSO_PRIVATE_ORIGINS: idp.issuer },
    build: { logStream, resolveTxt: async (name) => txtRecords.get(name) ?? [] },
    beforeReady: (app) => {
      app.get('/probe/refused-query', { config: { access: 'public' } }, async () =>
        app.deps.authDb.execute(sql`select ${founder.email}::uuid`),
      )
    },
  })
  onTestFinished(stop)

  const domain = `${randomUUID().slice(0, 8)}.security.test`
  const founder = { email: secret(`founder@${domain}`), password: secret('the first password of the founder') }
  const invited = { email: secret(`invited@${domain}`), password: secret('the password of the one invited') }

  /** Sends a request that must succeed, and notes the secrets of the cookies that it sets. */
  const succeed = async (...request: Parameters<Call>) => {
    const answer = await call(...request)
    expect(answer.statusCode, `${request[1]} ${answer.body}`).toBeLessThan(400)
    for (const { value } of answer.cookies) if (value !== '') secret(value)
    return answer
  }
  const latestText = (to: string) => mailbox.latestTextFor(to).catch(() => '')
  const enrol = async (cookie: string) => {
    const setup = await succeed('POST', '/api/second-factor/setup', { cookie })
    const key = base32Decode(secret(setup.json().secret))
    const body = { code: codeOf(key) }
    const confirmed = await succeed('POST', '/api/second-factor/confirm', { cookie, body })
    confirmed.json().recoveryCodes.forEach(secret)
    return { key, cookie: cookiesOf(confirmed) }
  }

  // The setup, and the second factor of the founder.
  const setup = await succeed('POST', '/api/setup', {
    body: {
      token: secret(valid.SETUP_TOKEN),
      companyName: 'Acme',
      country: 'CH',
      locale: 'en',
      name: 'Ada',
      ...founder,
    },
  })
  const company: string = setup.json().companyId
  const { key, cookie } = await enrol(cookiesOf(setup))

  // An invitation, and its acceptance.
  await succeed('POST', '/api/invitations', { cookie, company, body: { email: invited.email, roles: ['employee'] } })
  await expect.poll(() => latestText(invited.email)).toMatch(/#company=/)
  const token = secret(/token=([\w-]{43})/.exec(await latestText(invited.email))?.[1])
  const accepted = await succeed('POST', '/api/invitations/accept', {
    body: { companyId: company, token, name: 'Ben', ...invited },
  })
  await enrol(cookiesOf(accepted))

  // A sign-in that fails, and one that succeeds. The code of the enrolment is used up, so the next one is given.
  const wrong = { email: founder.email, password: secret('a password that is not right') }
  expect((await call('POST', '/api/session/password', { body: wrong })).statusCode).toBe(401)
  const pending = cookiesOf(await succeed('POST', '/api/session/password', { body: founder }))
  await succeed('POST', '/api/session/second-factor', { cookie: pending, body: { code: codeOf(key, 1) } })

  // An identity provider, and a sign-in there.
  const added = await succeed('POST', '/api/sso/providers', {
    cookie,
    company,
    body: {
      kind: 'oidc',
      name: 'Acme SSO',
      issuer: idp.issuer,
      clientId: idp.clientId,
      clientSecret: secret(idp.clientSecret),
    },
  })
  const provider: string = added.json().id
  const { record } = (
    await succeed('POST', `/api/sso/providers/${provider}/domains`, { cookie, company, body: { domain } })
  ).json()
  txtRecords.set(record.name, [[record.value]])
  const verified = await succeed('POST', `/api/sso/providers/${provider}/verify-domain`, {
    cookie,
    company,
    body: { domain },
  })
  expect(verified.json()).toEqual({ verified: true })
  idp.knobs.email = secret(`provided@${domain}`)
  const started = await succeed('POST', `/api/sso/${company}/${provider}/start`, { body: {} })
  const { pathname, search, searchParams } = new URL(await idp.authorize(started.json().url))
  for (const name of ['code', 'state']) secret(searchParams.get(name) ?? undefined)
  const arrived = await succeed('GET', pathname + search, { cookie: cookiesOf(started), origin: null })
  expect(arrived.statusCode).toBe(303)

  // A new password.
  await succeed('POST', '/api/password/forgot', { body: { email: founder.email } })
  await expect.poll(() => latestText(founder.email)).toMatch(/password\/reset#token=/)
  const resetToken = secret(/#token=([\w-]{43})/.exec(await latestText(founder.email))?.[1])
  await succeed('POST', '/api/password/reset', {
    body: { token: resetToken, password: secret('the second password of the founder') },
  })

  expect((await call('GET', '/probe/refused-query')).statusCode).toBe(500)
  // The line of a request with a limit is written once its attempt is given back, which can be after the answer.
  await expect.poll(() => log).toContain('"route":"/api/password/reset"')
  const found = [...[...secrets].map(escaped), ...[...codes].map((code) => `\\b${code}\\b`)]
  return { log, secretsUsed: new RegExp(found.join('|')) }
}

test('logs contain no secret', async () => {
  const { log, secretsUsed } = await logsAfterSignInAndSsoSetup()
  // The log holds the requests, and the error of the database by its code.
  for (const route of ['/api/setup', '/api/invitations/accept', '/oidc/callback']) {
    expect(log).toContain(route)
  }
  expect(log).toContain('"code":"22P02"')
  expect(log).not.toMatch(secretsUsed)
})
