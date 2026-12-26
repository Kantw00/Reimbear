import { existsSync, readFileSync } from 'node:fs'
import { isIP } from 'node:net'
import { join, resolve } from 'node:path'
import { z } from 'zod'
import { ROLE_PASSWORD_FORMAT, type RoleLogin, type RoleName } from './db/migrate.ts'
import { readSmtpUrl } from './jobs/smtp-url.ts'
import { PUBLISHED_SOURCE } from './version.ts'

/**
 * The configuration of the server. The secrets (the database URLs, the secret key, the setup token, the SMTP URL and
 * the keys for reading receipts and measuring trips) are read by name like any other value, but they are left out wherever the object is
 * listed or printed, so that logging a configuration cannot leak them. A copy made by spreading therefore has no
 * secrets either.
 */
export type Config = {
  publicUrl: URL
  readonly databaseUrl: string
  readonly authDatabaseUrl: string
  readonly jobsDatabaseUrl: string
  readonly secretKey: Buffer
  readonly setupToken: string
  readonly smtpUrl: string
  /** The key of the operator for reading receipts, for every company. Null: each company gives its own. */
  readonly readingApiKey: string | null
  /** The key of the operator for finding addresses and measuring trips. Null: each company gives its own. */
  readonly mapsApiKey: string | null
  mailFrom: string
  signups: 'closed' | 'open'
  host: string
  port: number
  trustedProxies: string[]
  /** The origins of identity providers that the server may reach although their address is not public. */
  ssoPrivateOrigins: string[]
  /** The folder that holds the files of the companies, each encrypted. */
  filesDir: string
  /** The Unix socket of the service that opens files, or null when the server has none. */
  previewSocket: string | null
  /** Whether the server fetches the official exchange rates. Off in a network without access to the internet. */
  rates: 'on' | 'off'
  /** How many bytes of files a company may keep. */
  storagePerCompany: number
  /** How much a company may have read in a month with the key of the installation, which it does not pay for. */
  readingTokensPerCompany: number
  /** Where the people who use the server find the source code of the version that runs. */
  sourceUrl: string
  /** How often a company may ask for addresses and distances in a day with the key of the installation. */
  mapsRequestsPerCompany: number
  /** The folder of the built web app, or undefined when the server has the API only. */
  webRoot: string | undefined
  logLevel: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent'
}

/**
 * What a migration needs, and nothing else does: the server never holds the password of the owner. Everything here is
 * secret, so everything is left out where the object is listed or printed, as the secrets of `Config` are.
 */
export type MigrationConfig = {
  readonly ownerDatabaseUrl: string
  readonly roles: readonly RoleLogin[]
}

// Each message completes the sentence "<NAME> ...", so no message can repeat a value.
const required = z.string('is required')

function url(protocols: readonly string[], message: string) {
  return required.refine((value) => {
    const parsed = URL.parse(value)
    return parsed !== null && protocols.includes(parsed.protocol) && parsed.hostname !== ''
  }, message)
}

/**
 * Parameters that name again what the other parts of a database URL say, or that change how the session starts. The
 * driver lets `user` and `password` replace the ones before the `@`, so the role that is checked here would not be
 * the one that connects, and row-level security does not apply to every role.
 */
const REFUSED_PARAMETERS = ['user', 'password', 'host', 'hostaddr', 'port', 'dbname', 'database', 'options'] as const

const postgresUrl = url(
  ['postgres:', 'postgresql:'],
  'must be a postgres:// or postgresql:// URL with a host name',
).superRefine((value, context) => {
  const parameters = URL.parse(value)?.searchParams
  for (const name of REFUSED_PARAMETERS) {
    if (parameters?.has(name)) context.addIssue({ code: 'custom', message: `must not have the parameter ${name}` })
  }
})

const SOURCE_URL_MESSAGE = 'must be an https:// or http:// address without credentials'

const sourceUrl = url(['https:', 'http:'], SOURCE_URL_MESSAGE).refine((value) => {
  const parsed = URL.parse(value)
  return parsed === null || (parsed.username === '' && parsed.password === '')
}, SOURCE_URL_MESSAGE)

const smtpUrl = required.superRefine((value, context) => {
  try {
    readSmtpUrl(value)
  } catch (error) {
    context.addIssue({ code: 'custom', message: error instanceof Error ? error.message : 'cannot be read' })
  }
})

/**
 * Tells whether a value is an origin: a scheme, a host and an optional port. Links are built by adding a path to
 * the public URL, so anything else in it (credentials, a path, a query, a fragment) would end up in every link.
 */
function isOrigin(value: string): boolean {
  const parsed = URL.parse(value)
  // Parsing adds the path "/" to an origin, and nothing else.
  return parsed !== null && ['http:', 'https:'].includes(parsed.protocol) && parsed.href === `${parsed.origin}/`
}

/**
 * Tells whether a value is an IP address, or a range of them in CIDR notation such as 10.0.0.0/8. The prefix of a
 * range is at least 1: a range that holds every address would let any client name itself.
 */
function isAddressOrRange(value: string): boolean {
  const [address = '', prefixLength, ...rest] = value.split('/')
  const version = isIP(address)
  if (version === 0 || rest.length > 0) return false
  if (prefixLength === undefined) return true
  return /^[1-9]\d{0,2}$/.test(prefixLength) && Number(prefixLength) <= (version === 4 ? 32 : 128)
}

// 32 bytes in base64 are always 43 characters and one padding character.
const SECRET_KEY_FORMAT = /^[A-Za-z0-9+/]{43}=$/
const SETUP_TOKEN_MIN_LENGTH = 32
const PORT_FORMAT = /^[1-9]\d{0,4}$/
const PORT_MESSAGE = 'must be a whole number from 1 to 65535'

const STORAGE_FORMAT = /^[1-9]\d{0,5}$/
const TOKENS_FORMAT = /^[1-9]\d{0,11}$/
const REQUESTS_FORMAT = /^[1-9]\d{0,8}$/
const BYTES_PER_GIGABYTE = 1_000_000_000

/** Where files go when FILES_DIR is not set, from the folder that the server was started in. For development. */
export const DEFAULT_FILES_DIR = './data/files'

/** Where the image puts the built web app: beside the entry file of the server, which is beside this one. */
const BUILT_WEB_APP = join(import.meta.dirname, 'web')

const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const

/** The entries of a comma-separated list. Spaces around an entry are not part of it. */
function entriesOf(list: string): string[] {
  return list.split(',').map((entry) => entry.trim())
}

/** A key that is sent in a header. */
const headerKey = z
  .string()
  .regex(/^[\x21-\x7e]+$/, 'must be printable ASCII characters without a space')
  .nullish()
  .transform((value) => value ?? null)

const environment = z.object({
  PUBLIC_URL: required
    .refine(isOrigin, 'must be an origin such as https://expenses.example.com, without a path, query or credentials')
    .transform((value) => new URL(value)),
  DATABASE_URL: postgresUrl,
  AUTH_DATABASE_URL: postgresUrl,
  JOBS_DATABASE_URL: postgresUrl,
  SECRET_KEY: required
    .regex(SECRET_KEY_FORMAT, 'must be 32 bytes, base64 encoded')
    .transform((value) => Buffer.from(value, 'base64')),
  // Characters are counted as code points, so that a character outside the basic plane counts once.
  SETUP_TOKEN: required.refine(
    (value) => [...value.trim()].length >= SETUP_TOKEN_MIN_LENGTH,
    `must be at least ${SETUP_TOKEN_MIN_LENGTH} characters`,
  ),
  SMTP_URL: smtpUrl,
  MAIL_FROM: required,
  SIGNUPS: z.enum(['closed', 'open'], 'must be closed or open').default('closed'),
  // Outside a container nothing stands between the server and the network, so it is reached from this machine only
  // unless the operator says otherwise.
  HOST: z
    .string()
    .refine((value) => value === 'localhost' || isIP(value) !== 0, 'must be an IP address or localhost')
    .default('127.0.0.1'),
  PORT: z
    .string()
    .regex(PORT_FORMAT, PORT_MESSAGE)
    .transform(Number)
    .refine((port) => port <= 65535, PORT_MESSAGE)
    .default(3000),
  TRUSTED_PROXIES: z
    .string()
    .transform(entriesOf)
    .refine(
      (entries) => entries.every(isAddressOrRange),
      'must be a comma-separated list of IP addresses or CIDR ranges',
    )
    .default(() => []),
  SSO_PRIVATE_ORIGINS: z
    .string()
    .transform(entriesOf)
    .refine((entries) => entries.every(isOrigin), 'must be a comma-separated list of origins')
    // One form for each origin, so that it can be compared with the origin of an address.
    .transform((entries) => entries.map((entry) => new URL(entry).origin))
    .default(() => []),
  FILES_DIR: z.string().default(DEFAULT_FILES_DIR),
  PREVIEW_SOCKET: z
    .string()
    .nullish()
    .transform((path) => path ?? null),
  READING_API_KEY: headerKey,
  MAPS_API_KEY: headerKey,
  RATES: z.enum(['on', 'off'], 'must be on or off').default('on'),
  STORAGE_PER_COMPANY: z
    .string()
    .regex(STORAGE_FORMAT, 'must be a whole number of gigabytes from 1 to 999999')
    .default('20')
    .transform((gigabytes) => Number(gigabytes) * BYTES_PER_GIGABYTE),
  READING_TOKENS_PER_COMPANY: z
    .string()
    .regex(TOKENS_FORMAT, 'must be a whole number from 1 to 999999999999')
    .default('10000000')
    .transform(Number),
  SOURCE_URL: sourceUrl.default(PUBLISHED_SOURCE),
  MAPS_REQUESTS_PER_COMPANY: z
    .string()
    .regex(REQUESTS_FORMAT, 'must be a whole number from 1 to 999999999')
    .default('2500')
    .transform(Number),
  WEB_ROOT: z
    .string()
    .optional()
    .transform((path) => {
      if (path !== undefined) return resolve(path)
      return existsSync(BUILT_WEB_APP) ? BUILT_WEB_APP : undefined
    }),
  LOG_LEVEL: z.enum(LOG_LEVELS, 'must be fatal, error, warn, info, debug, trace or silent').default('info'),
})

/** The URL of one of the three roles, read as the name and the password of that role. */
function roleUrl(name: RoleName) {
  return postgresUrl.transform((value, context): RoleLogin => {
    const { username, password } = new URL(value)
    if (decoded(username) !== name) {
      context.addIssue({ code: 'custom', message: `must connect as ${name}` })
      return z.NEVER
    }
    const login = { name, password: decoded(password) ?? '' }
    if (!ROLE_PASSWORD_FORMAT.test(login.password)) {
      context.addIssue({ code: 'custom', message: 'must have a password of printable ASCII characters' })
      return z.NEVER
    }
    return login
  })
}

/** Undoes the percent-encoding of a part of a URL. Nothing is returned when a percent sign encodes no character. */
function decoded(part: string): string | undefined {
  try {
    return decodeURIComponent(part)
  } catch {
    return undefined
  }
}

const migrationEnvironment = z.object({
  OWNER_DATABASE_URL: postgresUrl,
  DATABASE_URL: roleUrl('reimbear_app'),
  AUTH_DATABASE_URL: roleUrl('reimbear_auth'),
  JOBS_DATABASE_URL: roleUrl('reimbear_jobs'),
})

/** Variables that can be given instead as `<NAME>_FILE`, the path of a file holding the value. */
const FILE_BACKED: ReadonlySet<string> = new Set([
  'DATABASE_URL',
  'AUTH_DATABASE_URL',
  'OWNER_DATABASE_URL',
  'JOBS_DATABASE_URL',
  'SECRET_KEY',
  'SETUP_TOKEN',
  'SMTP_URL',
  'READING_API_KEY',
  'MAPS_API_KEY',
] satisfies (keyof typeof environment.shape | keyof typeof migrationEnvironment.shape)[])

type Reading = { value: string | undefined } | { problem: string }

/** A variable set to an empty string counts as not set. */
function read(env: NodeJS.ProcessEnv, name: string): string | undefined {
  return env[name] === '' ? undefined : env[name]
}

/**
 * Tells what is wrong with the way a secret is written, if anything. A character that cannot be seen makes a secret
 * that never matches, and no message shows a value, so such a secret is refused instead of being used as it is.
 */
function flaw(secret: string): string | undefined {
  if (secret.includes('\uFEFF')) return 'must not contain a byte order mark'
  if (secret !== secret.trim()) return 'must not start or end with whitespace'
  if (/\p{Cc}/u.test(secret)) return 'must not contain control characters'
  return undefined
}

/**
 * The code of a system error, such as ENOENT, EACCES or EISDIR. It tells a missing file from one that may not be
 * read. Nothing else of the error is used: its message holds the path of the file.
 */
function systemErrorCode(error: unknown): string | undefined {
  const code = error instanceof Error && 'code' in error ? error.code : undefined
  return typeof code === 'string' && /^[A-Z][A-Z0-9_]*$/.test(code) ? code : undefined
}

/** Reads a file-backed variable, from the file that `<NAME>_FILE` names when that form is used. */
function readFileBacked(env: NodeJS.ProcessEnv, name: string): Reading {
  let value = read(env, name)
  const path = read(env, `${name}_FILE`)

  if (path !== undefined) {
    if (value !== undefined) return { problem: `Set ${name} or ${name}_FILE, not both` }
    let content: string
    try {
      content = readFileSync(path, 'utf8')
    } catch (error) {
      const code = systemErrorCode(error)
      return { problem: `${name}_FILE cannot be read${code === undefined ? '' : ` (${code})`}` }
    }
    // Secret files usually end with one line break that is not part of the secret.
    value = content.replace(/\r?\n$/, '')
    if (value.trim() === '') return { problem: `${name}_FILE is empty` }
  }
  if (value === undefined) return { value }

  const problem = flaw(value)
  return problem === undefined ? { value } : { problem: `${name} ${problem}` }
}

/**
 * Adds secrets to an object as properties that are read by name and by nothing else: they are not enumerable, so
 * `JSON.stringify`, `Object.entries`, spreading and `util.inspect` skip them, and each is a getter, so that even an
 * inspection that asks for hidden properties shows no value.
 */
function withSecrets<Shown extends object, Secrets extends object>(shown: Shown, secrets: Secrets): Shown & Secrets {
  for (const [name, value] of Object.entries(secrets)) {
    Object.defineProperty(shown, name, { get: () => value, enumerable: false })
  }
  return shown as Shown & Secrets
}

/**
 * Reads the variables of a schema from the given environment, and from the files that its `<NAME>_FILE` variables
 * name. Throws one error whose message lists every problem in one line. Messages name variables and never include a
 * value.
 */
function readVariables<Shape extends z.ZodRawShape>(schema: z.ZodObject<Shape>, env: NodeJS.ProcessEnv) {
  const problems: string[] = []
  const values: Record<string, string | undefined> = {}
  const reported = new Set<PropertyKey>()

  for (const name of Object.keys(schema.shape)) {
    const reading = FILE_BACKED.has(name) ? readFileBacked(env, name) : { value: read(env, name) }
    if ('problem' in reading) {
      problems.push(reading.problem)
      reported.add(name)
    } else {
      values[name] = reading.value
    }
  }

  const parsed = schema.safeParse(values)
  for (const issue of parsed.error?.issues ?? []) {
    const name = issue.path[0]
    // A variable that already has a problem from its reading is not also reported as missing or invalid.
    if (name !== undefined && !reported.has(name)) problems.push(`${String(name)} ${issue.message}`)
  }
  if (!parsed.success || problems.length > 0) throw new Error(problems.join('; '))
  return parsed.data
}

/** Reads the configuration of the server. Throws one error that lists every problem. */
export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const variables = readVariables(environment, env)
  return withSecrets(
    {
      publicUrl: variables.PUBLIC_URL,
      mailFrom: variables.MAIL_FROM,
      signups: variables.SIGNUPS,
      host: variables.HOST,
      port: variables.PORT,
      trustedProxies: variables.TRUSTED_PROXIES,
      ssoPrivateOrigins: variables.SSO_PRIVATE_ORIGINS,
      filesDir: variables.FILES_DIR,
      previewSocket: variables.PREVIEW_SOCKET,
      rates: variables.RATES,
      storagePerCompany: variables.STORAGE_PER_COMPANY,
      readingTokensPerCompany: variables.READING_TOKENS_PER_COMPANY,
      sourceUrl: variables.SOURCE_URL,
      mapsRequestsPerCompany: variables.MAPS_REQUESTS_PER_COMPANY,
      webRoot: variables.WEB_ROOT,
      logLevel: variables.LOG_LEVEL,
    },
    {
      databaseUrl: variables.DATABASE_URL,
      authDatabaseUrl: variables.AUTH_DATABASE_URL,
      jobsDatabaseUrl: variables.JOBS_DATABASE_URL,
      secretKey: variables.SECRET_KEY,
      setupToken: variables.SETUP_TOKEN,
      smtpUrl: variables.SMTP_URL,
      readingApiKey: variables.READING_API_KEY,
      mapsApiKey: variables.MAPS_API_KEY,
    },
  )
}

/** Reads the configuration of a migration. Throws one error that lists every problem. */
export function loadMigrationConfig(env: NodeJS.ProcessEnv): MigrationConfig {
  const variables = readVariables(migrationEnvironment, env)
  return withSecrets(
    {},
    {
      ownerDatabaseUrl: variables.OWNER_DATABASE_URL,
      roles: [variables.AUTH_DATABASE_URL, variables.DATABASE_URL, variables.JOBS_DATABASE_URL],
    },
  )
}
