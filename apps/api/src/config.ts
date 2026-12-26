import { readFileSync } from 'node:fs'
import { isIP } from 'node:net'
import { z } from 'zod'

/**
 * The configuration of the server. The secrets (the database URLs, the secret key, the setup token and the SMTP URL)
 * are read by name like any other value, but they are left out wherever the object is listed or printed, so that
 * logging a configuration cannot leak them. A copy made by spreading therefore has no secrets either.
 */
export type Config = {
  publicUrl: URL
  readonly databaseUrl: string
  readonly authDatabaseUrl: string
  readonly ownerDatabaseUrl: string
  readonly jobsDatabaseUrl: string
  readonly secretKey: Buffer
  readonly setupToken: string
  readonly smtpUrl: string
  mailFrom: string
  signups: 'closed' | 'open'
  host: string
  port: number
  trustedProxies: string[]
  logLevel: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent'
}

// Each message completes the sentence "<NAME> ...", so no message can repeat a value.
const required = z.string('is required')

function url(protocols: readonly string[], message: string) {
  return required.refine((value) => {
    const parsed = URL.parse(value)
    return parsed !== null && protocols.includes(parsed.protocol) && parsed.hostname !== ''
  }, message)
}

const postgresUrl = url(['postgres:', 'postgresql:'], 'must be a postgres:// or postgresql:// URL with a host name')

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
const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const

const environment = z.object({
  PUBLIC_URL: required
    .refine(isOrigin, 'must be an origin such as https://expenses.example.com, without a path, query or credentials')
    .transform((value) => new URL(value)),
  DATABASE_URL: postgresUrl,
  AUTH_DATABASE_URL: postgresUrl,
  OWNER_DATABASE_URL: postgresUrl,
  JOBS_DATABASE_URL: postgresUrl,
  SECRET_KEY: required
    .regex(SECRET_KEY_FORMAT, 'must be 32 bytes, base64 encoded')
    .transform((value) => Buffer.from(value, 'base64')),
  // Characters are counted as code points, so that a character outside the basic plane counts once.
  SETUP_TOKEN: required.refine(
    (value) => [...value.trim()].length >= SETUP_TOKEN_MIN_LENGTH,
    `must be at least ${SETUP_TOKEN_MIN_LENGTH} characters`,
  ),
  SMTP_URL: url(['smtp:', 'smtps:'], 'must be an smtp:// or smtps:// URL with a host name'),
  MAIL_FROM: required,
  SIGNUPS: z.enum(['closed', 'open'], 'must be closed or open').default('closed'),
  // Outside a container nothing stands between the server and the network, so it is reached from this machine only
  // unless the operator says otherwise.
  HOST: z.string().default('127.0.0.1'),
  PORT: z
    .string()
    .regex(PORT_FORMAT, PORT_MESSAGE)
    .transform(Number)
    .refine((port) => port <= 65535, PORT_MESSAGE)
    .default(3000),
  TRUSTED_PROXIES: z
    .string()
    .transform((value) => value.split(',').map((entry) => entry.trim()))
    .refine(
      (entries) => entries.every(isAddressOrRange),
      'must be a comma-separated list of IP addresses or CIDR ranges',
    )
    .default(() => []),
  LOG_LEVEL: z.enum(LOG_LEVELS, 'must be fatal, error, warn, info, debug, trace or silent').default('info'),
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
] satisfies (keyof typeof environment.shape)[])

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
 * Reads the configuration from the given environment, and from the files that its `<NAME>_FILE` variables name.
 * Throws one error whose message lists every problem in one line. Messages name variables and never include a value.
 */
export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const problems: string[] = []
  const values: Record<string, string | undefined> = {}
  const reported = new Set<PropertyKey>()

  for (const name of Object.keys(environment.shape)) {
    const reading = FILE_BACKED.has(name) ? readFileBacked(env, name) : { value: read(env, name) }
    if ('problem' in reading) {
      problems.push(reading.problem)
      reported.add(name)
    } else {
      values[name] = reading.value
    }
  }

  const parsed = environment.safeParse(values)
  for (const issue of parsed.error?.issues ?? []) {
    const name = issue.path[0]
    // A variable that already has a problem from its reading is not also reported as missing or invalid.
    if (name !== undefined && !reported.has(name)) problems.push(`${String(name)} ${issue.message}`)
  }
  if (!parsed.success || problems.length > 0) throw new Error(problems.join('; '))

  const variables = parsed.data
  return withSecrets(
    {
      publicUrl: variables.PUBLIC_URL,
      mailFrom: variables.MAIL_FROM,
      signups: variables.SIGNUPS,
      host: variables.HOST,
      port: variables.PORT,
      trustedProxies: variables.TRUSTED_PROXIES,
      logLevel: variables.LOG_LEVEL,
    },
    {
      databaseUrl: variables.DATABASE_URL,
      authDatabaseUrl: variables.AUTH_DATABASE_URL,
      ownerDatabaseUrl: variables.OWNER_DATABASE_URL,
      jobsDatabaseUrl: variables.JOBS_DATABASE_URL,
      secretKey: variables.SECRET_KEY,
      setupToken: variables.SETUP_TOKEN,
      smtpUrl: variables.SMTP_URL,
    },
  )
}
