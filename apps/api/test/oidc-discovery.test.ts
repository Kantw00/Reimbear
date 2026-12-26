import { beforeEach, expect, test, vi } from 'vitest'
import { discoverOidc, isMultiTenantIssuerError } from '../src/auth/sso/oidc.ts'
import type { Deps } from '../src/deps.ts'

/** The issuer that the document names, and how often a document was asked for. */
const provider = vi.hoisted(() => ({ named: '', requests: 0 }))

// The library makes an exception for the real host of Microsoft, which no server on this machine can stand for.
vi.mock('../src/auth/sso/net-guard.ts', async (original) => ({
  ...(await original<typeof import('../src/auth/sso/net-guard.ts')>()),
  createGuardedFetch: () => async () => {
    provider.requests++
    return Response.json({ issuer: provider.named })
  },
}))

const deps = { config: { ssoPrivateOrigins: [] as string[] } } as Deps
const TENANT = 'https://login.microsoftonline.com/72f988bf-86f1-41af-91ab-2d7cd011db47/v2.0'

const discover = (issuer: string) =>
  discoverOidc(deps, { companyId: 'company', issuer, clientId: 'client', clientSecret: 'secret' })
const refusalOf = (issuer: string): Promise<unknown> =>
  discover(issuer).then(
    () => null,
    (error: unknown) => error,
  )

beforeEach(() => {
  provider.named = TENANT
  provider.requests = 0
})

test('the document of one company may name its tenant by the id', async () => {
  const config = await discover('https://login.microsoftonline.com/acme.onmicrosoft.com/v2.0')
  expect(config.serverMetadata().issuer).toBe(TENANT)
})

test.each([TENANT, 'https://acme.b2clogin.com/acme/v2.0', 'https://idp.acme.test'])(
  'a document of %s that names an issuer of everybody is refused',
  async (issuer) => {
    for (const tenant of ['common', '{tenantid}', '9188040d-6c67-4c5b-b112-36a304b66dad', '%EF%BD%83ommon']) {
      provider.named = `https://login.microsoftonline.com/${tenant}/v2.0`
      expect(isMultiTenantIssuerError(await refusalOf(issuer)), tenant).toBe(true)
    }
  },
)

test('an issuer with a query or a fragment is refused, even an empty one, and nothing is asked', async () => {
  provider.named = 'https://login.microsoftonline.com/common/v2.0'
  for (const end of ['?', '#', '/?', '/#', '?#', '?a=b', '#a']) {
    expect(await refusalOf(`${TENANT}${end}`), end).toBeInstanceOf(Error)
  }
  expect(provider.requests).toBe(0)
})

test('an issuer has at most 2,048 characters, typed or in a document', async () => {
  const ofLength = (length: number) => `${TENANT}/`.padEnd(length, 'a')
  provider.named = ofLength(2_048)
  await discover(provider.named)
  expect(await refusalOf(ofLength(2_049))).toBeInstanceOf(Error)
  expect(provider.requests).toBe(1)
  provider.named = ofLength(2_049)
  expect(await refusalOf(TENANT)).toBeInstanceOf(Error)
})

test.each([TENANT, 'https://idp.acme.test'])(
  'a document of %s with a huge issuer is refused at once',
  async (issuer) => {
    provider.named = `https://login.microsoftonline.com/%${'25'.repeat(300_000)}`
    const start = performance.now()
    const error = await refusalOf(issuer)
    expect(error).toBeInstanceOf(Error)
    expect(isMultiTenantIssuerError(error)).toBe(false)
    expect(performance.now() - start).toBeLessThan(1_000)
  },
)
