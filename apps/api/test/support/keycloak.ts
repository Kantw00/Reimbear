// Keycloak for the single sign-on tests. What it needed beyond the defaults, its own and those of the two libraries:
//
// OpenID Connect (openid-client)
// - `allowInsecureRequests`, because the issuer is `http://localhost:<port>`, and `localhost` in every address: the
//   issuer that Keycloak announces follows the host name it is called by.
// - PKCE with S256: the client asks for it, and refuses a start without it by a redirect with an `error`.
// - The callback carries `session_state` and `iss` beside `code` and `state`.
//
// SAML (node-saml)
// - `saml.assertion.signature: 'true'`. Without it Keycloak signs the response as a whole and not the assertion, which
//   node-saml refuses with `wantAssertionsSigned`.
// - `saml.client.signature: 'false'`. By default Keycloak answers 400 to a request that is not signed.
// - Attributes come only from mappers. Ours are named `email`, `givenName` and `surname`.
// - The entity id is the issuer of OpenID Connect. The certificate is read from the SAML descriptor.
// - The form it posts holds `SAMLResponse` alone when the start had no `RelayState`.
//
// The sign-in page
// - Its fields are `username`, `password` and a hidden `credentialId`. Its address is in the `action` of the form,
//   HTML-encoded, and works only with the cookies of the page. They are marked `Secure` even over HTTP, so an HTTP
//   client that respects the mark does not send them back: `signInAtKeycloak` copies them itself.
// - A person without a first and a last name is sent to a page that asks for them before anything else.

import { X509Certificate } from 'node:crypto'
import { GenericContainer, Wait } from 'testcontainers'
import { useLocalDockerSocket } from './docker.ts'
import { KEYCLOAK_IMAGE } from './images.ts'
import type { IdpSettings } from './saml-idp.ts'

export type Keycloak = {
  /** Always on `localhost`: Keycloak names itself after the host it is called by. */
  origin: string
  issuer: string
  clientId: 'reimbear-oidc'
  clientSecret: 'test-oidc-client-secret'
  user: { email: 'new@acme.test'; password: 'test-user-password' }
}

const REALM = 'reimbear-test'
const PORT = 8080
const CLIENT = { clientId: 'reimbear-oidc', clientSecret: 'test-oidc-client-secret' } as const
const USER = { email: 'new@acme.test', password: 'test-user-password' } as const
const ADMIN = { username: 'admin', password: 'test-admin-password' }

/** Starts Keycloak with the realm `reimbear-test`, whose OpenID Connect client may only return to `publicUrl`. */
export async function startKeycloak(publicUrl: string): Promise<Keycloak & { stop(): Promise<void> }> {
  useLocalDockerSocket()
  const container = await new GenericContainer(KEYCLOAK_IMAGE)
    .withCommand(['start-dev', '--import-realm'])
    .withEnvironment({ KC_BOOTSTRAP_ADMIN_USERNAME: ADMIN.username, KC_BOOTSTRAP_ADMIN_PASSWORD: ADMIN.password })
    .withCopyContentToContainer([
      { content: JSON.stringify(realm(publicUrl)), target: `/opt/keycloak/data/import/${REALM}.json` },
    ])
    .withResourcesQuota({ memory: 1 })
    .withExposedPorts(PORT)
    .withWaitStrategy(
      Wait.forHttp(`/realms/${REALM}/.well-known/openid-configuration`, PORT, { abortOnContainerExit: true }),
    )
    .withStartupTimeout(180_000)
    .start()
  const origin = `http://localhost:${container.getMappedPort(PORT)}`
  return {
    origin,
    issuer: `${origin}/realms/${REALM}`,
    ...CLIENT,
    user: USER,
    async stop() {
      await container.stop()
    },
  }
}

/** Reads the settings that an administrator would copy. The certificate is new at every start of Keycloak. */
export async function samlSettingsOf(keycloak: Keycloak): Promise<IdpSettings> {
  const answer = await expectStatus(200, await fetch(`${keycloak.issuer}/protocol/saml/descriptor`))
  const certificate = /<ds:X509Certificate>([^<]+)</.exec(await answer.text())?.[1]
  if (!certificate) throw new Error('The SAML descriptor of Keycloak holds no certificate')
  return {
    entityId: keycloak.issuer,
    ssoUrl: `${keycloak.issuer}/protocol/saml`,
    certificate: new X509Certificate(Buffer.from(certificate, 'base64')).toString(),
  }
}

/** Tells Keycloak about a SAML service provider, which has to happen before anyone signs in to it. */
export async function registerSamlClient(
  keycloak: Keycloak,
  serviceProvider: { entityId: string; acsUrl: string },
): Promise<void> {
  const attribute = (name: string, property: string) => ({
    name,
    protocol: 'saml',
    protocolMapper: 'saml-user-property-mapper',
    config: { 'user.attribute': property, 'attribute.name': name, 'attribute.nameformat': 'Basic' },
  })
  await create(keycloak, 'clients', {
    protocol: 'saml',
    clientId: serviceProvider.entityId,
    redirectUris: [serviceProvider.acsUrl],
    attributes: {
      'saml.assertion.signature': 'true',
      'saml.server.signature': 'true',
      'saml.signature.algorithm': 'RSA_SHA256',
      'saml.client.signature': 'false',
      'saml.force.post.binding': 'true',
      saml_name_id_format: 'email',
    },
    protocolMappers: [
      attribute('email', 'email'),
      attribute('givenName', 'firstName'),
      attribute('surname', 'lastName'),
    ],
  })
}

/** Adds a person to Keycloak, with a verified address. */
export async function createKeycloakUser(
  keycloak: Keycloak,
  user: { email: string; firstName: string; lastName: string; password: string },
): Promise<void> {
  await create(keycloak, 'users', userOf(user))
}

/**
 * Opens the address that a sign-in starts at and signs in, as a browser would, with no session from an earlier call.
 *
 * It returns what Keycloak answers: the address it redirects to (OpenID Connect), or the form that the page would
 * post (SAML). It follows neither.
 */
export async function signInAtKeycloak(
  startUrl: string,
  user: { email: string; password: string } = USER,
): Promise<{ kind: 'redirect'; location: string } | { kind: 'form'; action: string; fields: Record<string, string> }> {
  const page = await expectStatus(200, await fetch(startUrl, { redirect: 'manual' }))
  const cookie = page.headers
    .getSetCookie()
    .map((header) => header.split(';', 1)[0])
    .join('; ')
  const signInForm = readForm(await page.text())
  if (!('password' in signInForm.fields)) throw new Error('Keycloak did not show its sign-in page')

  const answer = await fetch(signInForm.action, {
    method: 'POST',
    redirect: 'manual',
    headers: { cookie },
    body: new URLSearchParams({ ...signInForm.fields, username: user.email, password: user.password }),
  })
  const location = answer.headers.get('location')
  if (location) {
    const { origin, searchParams } = new URL(location)
    if (origin === new URL(startUrl).origin) {
      throw new Error(`Keycloak asks for one more step: ${searchParams.get('execution') ?? location}`)
    }
    return { kind: 'redirect', location }
  }
  const form = readForm(await (await expectStatus(200, answer)).text())
  if ('password' in form.fields) throw new Error('Keycloak refused the address or the password')
  return { kind: 'form', ...form }
}

/** The realm that Keycloak reads when it starts. */
function realm(publicUrl: string): object {
  return {
    realm: REALM,
    enabled: true,
    sslRequired: 'none',
    users: [userOf({ ...USER, firstName: 'New', lastName: 'Person' })],
    clients: [
      {
        protocol: 'openid-connect',
        clientId: CLIENT.clientId,
        secret: CLIENT.clientSecret,
        publicClient: false,
        standardFlowEnabled: true,
        directAccessGrantsEnabled: false,
        redirectUris: [`${publicUrl}/api/sso/*`],
        attributes: { 'pkce.code.challenge.method': 'S256' },
      },
    ],
  }
}

function userOf(user: { email: string; firstName: string; lastName: string; password: string }): object {
  return {
    username: user.email,
    email: user.email,
    emailVerified: true,
    firstName: user.firstName,
    lastName: user.lastName,
    enabled: true,
    credentials: [{ type: 'password', value: user.password, temporary: false }],
  }
}

/** Creates something in the realm through the administration API. */
async function create(keycloak: Keycloak, kind: 'clients' | 'users', body: object): Promise<void> {
  const signedIn = await fetch(`${keycloak.origin}/realms/master/protocol/openid-connect/token`, {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'password', client_id: 'admin-cli', ...ADMIN }),
  })
  const { access_token: token } = (await (await expectStatus(200, signedIn)).json()) as { access_token: string }
  const answer = await fetch(`${keycloak.origin}/admin/realms/${REALM}/${kind}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  await expectStatus(201, answer)
}

async function expectStatus(status: number, answer: Response): Promise<Response> {
  if (answer.status === status) return answer
  const detail = answer.headers.get('location') ?? (await answer.text())
  throw new Error(`Keycloak answered ${answer.status} at ${new URL(answer.url).pathname}: ${detail}`)
}

/** Reads the first form of a page of Keycloak: where it is posted, and its fields with the values they hold. */
function readForm(html: string): { action: string; fields: Record<string, string> } {
  const form = /<form\b[^>]*>.*?<\/form>/is.exec(html)?.[0] ?? ''
  const action = attributesOf(form).action
  if (!action) throw new Error('The page of Keycloak holds no form')
  const fields: Record<string, string> = {}
  for (const [tag] of form.matchAll(/<input\b[^>]*>/gi)) {
    const { name, value = '' } = attributesOf(tag)
    if (name) fields[name] = value
  }
  return { action, fields }
}

/** The attributes of the tag that `html` starts with. */
function attributesOf(html: string): Record<string, string> {
  const tag = /^<[^>]*>/.exec(html)?.[0] ?? ''
  return Object.fromEntries(
    Array.from(tag.matchAll(/([\w-]+)="([^"]*)"/g), ([, name = '', value = '']) => [
      name.toLowerCase(),
      decodeHtml(value),
    ]),
  )
}

const NAMED_CHARACTERS: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

function decodeHtml(text: string): string {
  return text.replaceAll(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (reference, hex, decimal, name) => {
    if (name) return NAMED_CHARACTERS[name] ?? reference
    return String.fromCodePoint(hex ? Number.parseInt(hex, 16) : Number.parseInt(decimal, 10))
  })
}
