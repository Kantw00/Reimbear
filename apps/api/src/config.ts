import { readFileSync } from 'node:fs'
import { z } from 'zod'

export type Config = {
  publicUrl: URL
  databaseUrl: string
  authDatabaseUrl: string
  ownerDatabaseUrl: string
  secretKey: Buffer
  setupToken: string
  smtpUrl: string
  mailFrom: string
  signups: 'closed' | 'open'
  port: number
}

// Each message completes the sentence "<NAME> ...", so no message can repeat a value.
const required = z.string('is required')

function url(protocols: readonly string[], message: string) {
  return required.refine((value) => protocols.includes(URL.parse(value)?.protocol ?? ''), message)
}

const postgresUrl = url(['postgres:', 'postgresql:'], 'must be a postgres:// or postgresql:// URL')

// 32 bytes in base64 are always 43 characters and one padding character.
const SECRET_KEY_FORMAT = /^[A-Za-z0-9+/]{43}=$/
const PORT_FORMAT = /^[1-9]\d{0,4}$/
const PORT_MESSAGE = 'must be a whole number from 1 to 65535'

const environment = z.object({
  PUBLIC_URL: url(['http:', 'https:'], 'must be an http:// or https:// URL').transform((value) => new URL(value)),
  DATABASE_URL: postgresUrl,
  AUTH_DATABASE_URL: postgresUrl,
  OWNER_DATABASE_URL: postgresUrl,
  SECRET_KEY: required
    .regex(SECRET_KEY_FORMAT, 'must be 32 bytes, base64 encoded')
    .transform((value) => Buffer.from(value, 'base64')),
  SETUP_TOKEN: required,
  SMTP_URL: url(['smtp:', 'smtps:'], 'must be an smtp:// or smtps:// URL'),
  MAIL_FROM: required,
  SIGNUPS: z.enum(['closed', 'open'], 'must be closed or open').default('closed'),
  PORT: z
    .string()
    .regex(PORT_FORMAT, PORT_MESSAGE)
    .transform(Number)
    .refine((port) => port <= 65535, PORT_MESSAGE)
    .default(3000),
})

/** Variables that can be given instead as `<NAME>_FILE`, the path of a file holding the value. */
const FILE_BACKED: ReadonlySet<string> = new Set([
  'DATABASE_URL',
  'AUTH_DATABASE_URL',
  'OWNER_DATABASE_URL',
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

/** Reads a file-backed variable, from the file that `<NAME>_FILE` names when that form is used. */
function readFileBacked(env: NodeJS.ProcessEnv, name: string): Reading {
  let value = read(env, name)
  const path = read(env, `${name}_FILE`)

  if (path !== undefined) {
    if (value !== undefined) return { problem: `Set ${name} or ${name}_FILE, not both` }
    let content: string
    try {
      content = readFileSync(path, 'utf8')
    } catch {
      return { problem: `${name}_FILE cannot be read` }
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
 * Reads the configuration from the given environment, and from the files that its `<NAME>_FILE` variables name.
 * Throws one error that lists every problem. Messages name variables and never include a value.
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
  if (!parsed.success || problems.length > 0) throw new Error(['Invalid configuration:', ...problems].join('\n- '))

  const variables = parsed.data
  return {
    publicUrl: variables.PUBLIC_URL,
    databaseUrl: variables.DATABASE_URL,
    authDatabaseUrl: variables.AUTH_DATABASE_URL,
    ownerDatabaseUrl: variables.OWNER_DATABASE_URL,
    secretKey: variables.SECRET_KEY,
    setupToken: variables.SETUP_TOKEN,
    smtpUrl: variables.SMTP_URL,
    mailFrom: variables.MAIL_FROM,
    signups: variables.SIGNUPS,
    port: variables.PORT,
  }
}
