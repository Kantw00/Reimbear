import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { networkInterfaces, tmpdir } from 'node:os'
import { join } from 'node:path'
import { inspect } from 'node:util'
import { afterAll, beforeAll, describe, expect, onTestFinished, test, vi } from 'vitest'
import { type Config, loadConfig } from '../src/config.ts'
import { key, valid } from './valid-env.ts'

const directory = mkdtempSync(join(tmpdir(), 'reimbear-config-'))
afterAll(() => rmSync(directory, { recursive: true }))

function writeSecretFile(name: string, content: string): string {
  const path = join(directory, name)
  writeFileSync(path, content)
  return path
}

function without(name: keyof typeof valid): NodeJS.ProcessEnv {
  return { ...valid, [name]: undefined }
}

function errorMessage(env: NodeJS.ProcessEnv): string {
  try {
    loadConfig(env)
  } catch (error) {
    if (error instanceof Error) return error.message
  }
  throw new Error('loadConfig accepted an environment that it should refuse')
}

/**
 * Loads a configuration and reads every one of its values into a plain object. A configuration hides its secrets
 * from enumeration, so comparing two configurations directly would skip them.
 */
function load(env: NodeJS.ProcessEnv): Config {
  const config = loadConfig(env)
  return {
    publicUrl: config.publicUrl,
    databaseUrl: config.databaseUrl,
    authDatabaseUrl: config.authDatabaseUrl,
    ownerDatabaseUrl: config.ownerDatabaseUrl,
    jobsDatabaseUrl: config.jobsDatabaseUrl,
    secretKey: config.secretKey,
    setupToken: config.setupToken,
    smtpUrl: config.smtpUrl,
    mailFrom: config.mailFrom,
    signups: config.signups,
    host: config.host,
    port: config.port,
    trustedProxies: config.trustedProxies,
    logLevel: config.logLevel,
  }
}

const keyFile = writeSecretFile('secret_key', `${valid.SECRET_KEY}\n`)
const withoutSecretKey = without('SECRET_KEY')

test('refuses a secret key that is not 32 bytes', () => {
  expect(() => loadConfig({ ...valid, SECRET_KEY: 'short' })).toThrow('SECRET_KEY must be 32 bytes, base64 encoded')
})

test('closes sign-ups by default', () => expect(loadConfig(valid).signups).toBe('closed'))

test('reads a secret from a file, and refuses both forms at once', () => {
  expect(loadConfig({ ...withoutSecretKey, SECRET_KEY_FILE: keyFile }).secretKey).toEqual(key)
  expect(() => loadConfig({ ...valid, SECRET_KEY_FILE: keyFile })).toThrow(
    'Set SECRET_KEY or SECRET_KEY_FILE, not both',
  )
})

test('reads every variable', () => {
  const env = {
    ...valid,
    SIGNUPS: 'open',
    HOST: '0.0.0.0',
    PORT: '8080',
    TRUSTED_PROXIES: '10.0.0.1,172.16.0.0/12',
    LOG_LEVEL: 'debug',
  }
  expect(load(env)).toEqual({
    publicUrl: new URL(valid.PUBLIC_URL),
    databaseUrl: valid.DATABASE_URL,
    authDatabaseUrl: valid.AUTH_DATABASE_URL,
    ownerDatabaseUrl: valid.OWNER_DATABASE_URL,
    jobsDatabaseUrl: valid.JOBS_DATABASE_URL,
    secretKey: key,
    setupToken: valid.SETUP_TOKEN,
    smtpUrl: valid.SMTP_URL,
    mailFrom: valid.MAIL_FROM,
    signups: 'open',
    host: '0.0.0.0',
    port: 8080,
    trustedProxies: ['10.0.0.1', '172.16.0.0/12'],
    logLevel: 'debug',
  })
})

test('listens on port 3000 by default', () => expect(loadConfig(valid).port).toBe(3000))

test('listens on the loopback address by default', () => expect(loadConfig(valid).host).toBe('127.0.0.1'))

test('trusts no proxy by default', () => expect(loadConfig(valid).trustedProxies).toEqual([]))

test('logs at the info level by default', () => expect(loadConfig(valid).logLevel).toBe('info'))

test('treats an empty variable as not set', () => {
  const env = { ...valid, SIGNUPS: '', HOST: '', PORT: '', TRUSTED_PROXIES: '', LOG_LEVEL: '', SECRET_KEY_FILE: '' }
  expect(load(env)).toEqual(load(valid))
})

test.each([
  ['DATABASE_URL', 'databaseUrl'],
  ['AUTH_DATABASE_URL', 'authDatabaseUrl'],
  ['OWNER_DATABASE_URL', 'ownerDatabaseUrl'],
  ['JOBS_DATABASE_URL', 'jobsDatabaseUrl'],
  ['SETUP_TOKEN', 'setupToken'],
  ['SMTP_URL', 'smtpUrl'],
] as const)('reads %s from a file', (name, property) => {
  const path = writeSecretFile(name, `${valid[name]}\n`)
  expect(loadConfig({ ...without(name), [`${name}_FILE`]: path })[property]).toBe(valid[name])
})

test.each(['PUBLIC_URL', 'MAIL_FROM', 'SIGNUPS', 'HOST', 'PORT', 'TRUSTED_PROXIES', 'LOG_LEVEL'])(
  'ignores %s_FILE',
  (name) => {
    const path = writeSecretFile(name, 'from-a-file')
    expect(load({ ...valid, [`${name}_FILE`]: path })).toEqual(load(valid))
  },
)

test.each(Object.keys(valid) as (keyof typeof valid)[])('requires %s', (name) => {
  expect(errorMessage(without(name))).toBe(`${name} is required`)
  expect(errorMessage({ ...valid, [name]: '' })).toBe(`${name} is required`)
})

const PUBLIC_URL_MESSAGE =
  'PUBLIC_URL must be an origin such as https://expenses.example.com, without a path, query or credentials'
const POSTGRES_MESSAGE = 'must be a postgres:// or postgresql:// URL with a host name'
const SMTP_MESSAGE = 'SMTP_URL must be an smtp:// or smtps:// URL with a host name'
const TRUSTED_PROXIES_MESSAGE = 'TRUSTED_PROXIES must be a comma-separated list of IP addresses or CIDR ranges'

test.each([
  ['PUBLIC_URL', 'ftp://files.example', PUBLIC_URL_MESSAGE],
  ['PUBLIC_URL', 'reimbear.example', PUBLIC_URL_MESSAGE],
  ['PUBLIC_URL', 'https://reimbear.example/expenses', PUBLIC_URL_MESSAGE],
  ['PUBLIC_URL', 'https://reimbear.example//', PUBLIC_URL_MESSAGE],
  ['PUBLIC_URL', 'https://reimbear.example/?tab=reports', PUBLIC_URL_MESSAGE],
  ['PUBLIC_URL', 'https://reimbear.example?', PUBLIC_URL_MESSAGE],
  ['PUBLIC_URL', 'https://reimbear.example/#reports', PUBLIC_URL_MESSAGE],
  ['PUBLIC_URL', 'https://reimbear.example#', PUBLIC_URL_MESSAGE],
  ['PUBLIC_URL', 'https://admin@reimbear.example', PUBLIC_URL_MESSAGE],
  ['PUBLIC_URL', 'https://admin:hunter2@reimbear.example', PUBLIC_URL_MESSAGE],
  ['PUBLIC_URL', 'https://:hunter2@reimbear.example', PUBLIC_URL_MESSAGE],
  ['DATABASE_URL', 'mysql://app:hunter2@db.internal/reimbear', `DATABASE_URL ${POSTGRES_MESSAGE}`],
  ['DATABASE_URL', 'postgresql:reimbear', `DATABASE_URL ${POSTGRES_MESSAGE}`],
  ['AUTH_DATABASE_URL', 'db.internal:5432', `AUTH_DATABASE_URL ${POSTGRES_MESSAGE}`],
  ['AUTH_DATABASE_URL', 'postgres:///reimbear', `AUTH_DATABASE_URL ${POSTGRES_MESSAGE}`],
  ['OWNER_DATABASE_URL', 'not a url', `OWNER_DATABASE_URL ${POSTGRES_MESSAGE}`],
  ['OWNER_DATABASE_URL', 'postgresql://reimbear_owner:hunter2@/reimbear', `OWNER_DATABASE_URL ${POSTGRES_MESSAGE}`],
  ['JOBS_DATABASE_URL', 'https://reimbear_jobs:hunter2@db.internal/reimbear', `JOBS_DATABASE_URL ${POSTGRES_MESSAGE}`],
  ['JOBS_DATABASE_URL', 'postgres:/reimbear', `JOBS_DATABASE_URL ${POSTGRES_MESSAGE}`],
  ['SECRET_KEY', key.toString('hex'), 'SECRET_KEY must be 32 bytes, base64 encoded'],
  ['SECRET_KEY', Buffer.alloc(31).toString('base64'), 'SECRET_KEY must be 32 bytes, base64 encoded'],
  ['SECRET_KEY', Buffer.alloc(33).toString('base64'), 'SECRET_KEY must be 32 bytes, base64 encoded'],
  ['SETUP_TOKEN', 'a'.repeat(31), 'SETUP_TOKEN must be at least 32 characters'],
  // 31 characters, although they take 62 UTF-16 code units.
  ['SETUP_TOKEN', '\u{1F43B}'.repeat(31), 'SETUP_TOKEN must be at least 32 characters'],
  ['SMTP_URL', 'https://mailer:hunter2@mail.internal', SMTP_MESSAGE],
  ['SMTP_URL', 'smtp:mail.internal', SMTP_MESSAGE],
  ['SMTP_URL', 'smtps:///', SMTP_MESSAGE],
  ['SIGNUPS', 'invite-only', 'SIGNUPS must be closed or open'],
  ['TRUSTED_PROXIES', 'proxy.internal', TRUSTED_PROXIES_MESSAGE],
  ['TRUSTED_PROXIES', '10.0.0.256', TRUSTED_PROXIES_MESSAGE],
  ['TRUSTED_PROXIES', '10.0.0.0/33', TRUSTED_PROXIES_MESSAGE],
  ['TRUSTED_PROXIES', '10.0.0.0/', TRUSTED_PROXIES_MESSAGE],
  ['TRUSTED_PROXIES', '0.0.0.0/0', TRUSTED_PROXIES_MESSAGE],
  ['TRUSTED_PROXIES', '::/0', TRUSTED_PROXIES_MESSAGE],
  ['TRUSTED_PROXIES', '10.0.0.0/08', TRUSTED_PROXIES_MESSAGE],
  ['TRUSTED_PROXIES', '10.0.0.0/8/8', TRUSTED_PROXIES_MESSAGE],
  ['TRUSTED_PROXIES', '10.0.0.0/255.0.0.0', TRUSTED_PROXIES_MESSAGE],
  ['TRUSTED_PROXIES', 'fd00::/129', TRUSTED_PROXIES_MESSAGE],
  ['TRUSTED_PROXIES', '10.0.0.1 10.0.0.2', TRUSTED_PROXIES_MESSAGE],
  ['TRUSTED_PROXIES', '10.0.0.1,,10.0.0.2', TRUSTED_PROXIES_MESSAGE],
  ['TRUSTED_PROXIES', '10.0.0.1,', TRUSTED_PROXIES_MESSAGE],
  ['TRUSTED_PROXIES', 'loopback', TRUSTED_PROXIES_MESSAGE],
  ['LOG_LEVEL', 'verbose', 'LOG_LEVEL must be fatal, error, warn, info, debug, trace or silent'],
  ['LOG_LEVEL', 'INFO', 'LOG_LEVEL must be fatal, error, warn, info, debug, trace or silent'],
])('refuses %s set to an invalid value, without repeating it (%j)', (name, value, expected) => {
  const message = errorMessage({ ...valid, [name]: value })
  expect(message).toBe(expected)
  expect(message).not.toContain(value)
})

test.each(['0', '65536', '80.5', '-80', '8e3', 'http'])('refuses port %s', (port) => {
  expect(() => loadConfig({ ...valid, PORT: port })).toThrow('PORT must be a whole number from 1 to 65535')
})

test.each([1, 65535])('accepts port %d', (port) => {
  expect(loadConfig({ ...valid, PORT: String(port) }).port).toBe(port)
})

test('accepts the other forms of each URL', () => {
  const config = loadConfig({
    ...valid,
    PUBLIC_URL: 'http://localhost:3000',
    DATABASE_URL: 'postgresql://reimbear_app@localhost/reimbear',
    JOBS_DATABASE_URL: 'postgres://[::1]:5432/reimbear',
    SMTP_URL: 'smtps://mail.internal:465',
  })
  expect(config.publicUrl.href).toBe('http://localhost:3000/')
  expect(config.databaseUrl).toBe('postgresql://reimbear_app@localhost/reimbear')
  expect(config.jobsDatabaseUrl).toBe('postgres://[::1]:5432/reimbear')
  expect(config.smtpUrl).toBe('smtps://mail.internal:465')
})

test.each(['https://reimbear.example/', 'https://REIMBEAR.example', 'https://reimbear.example:443'])(
  'accepts the origin written as %s',
  (origin) => {
    expect(loadConfig({ ...valid, PUBLIC_URL: origin }).publicUrl.href).toBe('https://reimbear.example/')
  },
)

test('accepts a setup token of 32 characters, and counts characters instead of UTF-16 code units', () => {
  expect(valid.SETUP_TOKEN).toHaveLength(32)
  expect(loadConfig(valid).setupToken).toBe(valid.SETUP_TOKEN)
  const bears = '\u{1F43B}'.repeat(32)
  expect(loadConfig({ ...valid, SETUP_TOKEN: bears }).setupToken).toBe(bears)
})

test('refuses a setup token read from a file that is too short, without repeating it', () => {
  const tokenFile = writeSecretFile('short_token', 'a-short-setup-token\n')
  const message = errorMessage({ ...without('SETUP_TOKEN'), SETUP_TOKEN_FILE: tokenFile })
  expect(message).toBe('SETUP_TOKEN must be at least 32 characters')
})

test('reads the trusted proxies as a list of addresses and ranges, with or without spaces', () => {
  const config = loadConfig({ ...valid, TRUSTED_PROXIES: '10.0.0.1, 172.16.0.0/12 ,::1,fd00::/8,10.0.0.1/32,::1/128' })
  expect(config.trustedProxies).toEqual(['10.0.0.1', '172.16.0.0/12', '::1', 'fd00::/8', '10.0.0.1/32', '::1/128'])
})

test.each(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])('accepts the log level %s', (level) => {
  expect(loadConfig({ ...valid, LOG_LEVEL: level }).logLevel).toBe(level)
})

test('reports every problem at once, in one line', () => {
  const message = errorMessage({ ...valid, PUBLIC_URL: undefined, SIGNUPS: 'invite-only', SECRET_KEY_FILE: keyFile })
  expect(message).toBe(
    'Set SECRET_KEY or SECRET_KEY_FILE, not both; PUBLIC_URL is required; SIGNUPS must be closed or open',
  )
})

test('refuses a secret file that does not exist, naming the error code and nothing else', () => {
  const missingFile = join(directory, 'missing')
  const message = errorMessage({ ...withoutSecretKey, SECRET_KEY_FILE: missingFile })
  expect(message).toBe('SECRET_KEY_FILE cannot be read (ENOENT)')
})

test('refuses a secret file that is a directory, naming the error code and nothing else', () => {
  const secretDirectory = join(directory, 'a_directory')
  mkdirSync(secretDirectory)
  const message = errorMessage({ ...without('SETUP_TOKEN'), SETUP_TOKEN_FILE: secretDirectory })
  expect(message).toBe('SETUP_TOKEN_FILE cannot be read (EISDIR)')
})

// The superuser can read any file, so there is no permission to refuse.
test.skipIf(process.getuid?.() === 0)(
  'refuses a secret file that it may not read, naming the error code and nothing else',
  () => {
    const forbiddenFile = writeSecretFile('forbidden', `${valid.DATABASE_URL}\n`)
    chmodSync(forbiddenFile, 0o000)
    const message = errorMessage({ ...without('DATABASE_URL'), DATABASE_URL_FILE: forbiddenFile })
    expect(message).toBe('DATABASE_URL_FILE cannot be read (EACCES)')
  },
)

test('refuses an empty secret file', () => {
  const emptyFile = writeSecretFile('empty', '\n')
  expect(errorMessage({ ...withoutSecretKey, SECRET_KEY_FILE: emptyFile })).toBe('SECRET_KEY_FILE is empty')
})

test('validates a value read from a file, without repeating it', () => {
  const badKeyFile = writeSecretFile('bad_key', 'not-a-32-byte-key\n')
  const message = errorMessage({ ...withoutSecretKey, SECRET_KEY_FILE: badKeyFile })
  expect(message).toBe('SECRET_KEY must be 32 bytes, base64 encoded')
})

const fileBacked = [
  'DATABASE_URL',
  'AUTH_DATABASE_URL',
  'OWNER_DATABASE_URL',
  'JOBS_DATABASE_URL',
  'SECRET_KEY',
  'SETUP_TOKEN',
  'SMTP_URL',
] as const

const BYTE_ORDER_MARK = '\uFEFF'

function fromFile(name: (typeof fileBacked)[number], content: string): NodeJS.ProcessEnv {
  return { ...without(name), [`${name}_FILE`]: writeSecretFile(`${name}_content`, content) }
}

test.each(fileBacked)('refuses %s with whitespace around it, without repeating it', (name) => {
  for (const value of [` ${valid[name]}`, `${valid[name]} `, `\t${valid[name]}`, `${valid[name]}\n`]) {
    expect(errorMessage({ ...valid, [name]: value })).toBe(`${name} must not start or end with whitespace`)
  }
})

test.each(fileBacked)('refuses %s made of whitespace only', (name) => {
  expect(errorMessage({ ...valid, [name]: ' ' })).toBe(`${name} must not start or end with whitespace`)
  expect(errorMessage({ ...valid, [name]: ' '.repeat(40) })).toBe(`${name} must not start or end with whitespace`)
})

test.each(fileBacked)('removes one trailing line break from the file of %s, and no more', (name) => {
  expect(load(fromFile(name, valid[name]))).toEqual(load(valid))
  expect(load(fromFile(name, `${valid[name]}\n`))).toEqual(load(valid))
  expect(load(fromFile(name, `${valid[name]}\r\n`))).toEqual(load(valid))
  for (const content of [`${valid[name]}\n\n`, `${valid[name]} \n`, ` ${valid[name]}\n`, `${valid[name]}\r\n\r\n`]) {
    expect(errorMessage(fromFile(name, content))).toBe(`${name} must not start or end with whitespace`)
  }
})

test.each(fileBacked)('refuses a byte order mark in %s', (name) => {
  const expected = `${name} must not contain a byte order mark`
  expect(errorMessage({ ...valid, [name]: `${BYTE_ORDER_MARK}${valid[name]}` })).toBe(expected)
  expect(errorMessage(fromFile(name, `${BYTE_ORDER_MARK}${valid[name]}\n`))).toBe(expected)
})

test.each([
  ['a null character', '\u0000'],
  ['a tab', '\t'],
  ['a line break', '\n'],
  ['a carriage return', '\r'],
  ['an escape character', '\u001B'],
  ['a delete character', '\u007F'],
  ['a next-line character', '\u0085'],
])('refuses %s inside a secret', (_, character) => {
  const expected = 'SETUP_TOKEN must not contain control characters'
  const token = `${valid.SETUP_TOKEN}${character}${valid.SETUP_TOKEN}`
  expect(errorMessage({ ...valid, SETUP_TOKEN: token })).toBe(expected)
  expect(errorMessage(fromFile('SETUP_TOKEN', `${token}\n`))).toBe(expected)
})

test('refuses a control character that URL parsing would ignore', () => {
  const url = 'postgres://reimbear_app:app-\tpassword@db.internal:5432/reimbear'
  expect(errorMessage({ ...valid, DATABASE_URL: url })).toBe('DATABASE_URL must not contain control characters')
})

test.each([' ', ' \n', '\n\n', '\r\n', ' \t \n', `${BYTE_ORDER_MARK}\n`])(
  'treats a secret file that holds only whitespace as empty (%j)',
  (content) => {
    expect(errorMessage(fromFile('SETUP_TOKEN', content))).toBe('SETUP_TOKEN_FILE is empty')
  },
)

test('keeps whitespace and other characters inside a secret', () => {
  const token = 'a setup token with spaces, caf\u00E9 and \u{1F43B}'
  expect(loadConfig({ ...valid, SETUP_TOKEN: token }).setupToken).toBe(token)
  expect(loadConfig(fromFile('SETUP_TOKEN', `${token}\n`)).setupToken).toBe(token)
})

/** Every form in which a secret of `valid` could show up in text. */
const secretValues = [
  valid.DATABASE_URL,
  valid.AUTH_DATABASE_URL,
  valid.OWNER_DATABASE_URL,
  valid.JOBS_DATABASE_URL,
  valid.SMTP_URL,
  valid.SETUP_TOKEN,
  '-password',
  valid.SECRET_KEY,
  key.toString('hex'),
  // A buffer as `util.inspect` and as `JSON.stringify` write it.
  '00 01 02 03',
  '0,1,2,3',
]

test.each([
  ['JSON.stringify', (config: Config) => JSON.stringify(config)],
  ['util.inspect', (config: Config) => inspect(config, { depth: null })],
  ['util.inspect asked for hidden properties', (config: Config) => inspect(config, { depth: null, showHidden: true })],
  ['Object.entries', (config: Config) => JSON.stringify(Object.entries(config))],
  ['Object.entries, inspected', (config: Config) => inspect(Object.entries(config), { depth: null })],
  ['a copy made by spreading', (config: Config) => JSON.stringify({ ...config })],
])('shows no secret through %s', (_, show) => {
  const shown = show(loadConfig(valid))
  // What is not secret is still shown, so the text is the configuration and not an empty object.
  expect(shown).toContain('reimbear.example')
  expect(shown).toContain(valid.MAIL_FROM)
  for (const secret of secretValues) expect(shown).not.toContain(secret)
})

test('still gives each secret as a plain value', () => {
  const config = loadConfig(valid)
  expect(Buffer.isBuffer(config.secretKey)).toBe(true)
  expect(config.secretKey.equals(key)).toBe(true)
  const texts = {
    databaseUrl: valid.DATABASE_URL,
    authDatabaseUrl: valid.AUTH_DATABASE_URL,
    ownerDatabaseUrl: valid.OWNER_DATABASE_URL,
    jobsDatabaseUrl: valid.JOBS_DATABASE_URL,
    setupToken: valid.SETUP_TOKEN,
    smtpUrl: valid.SMTP_URL,
  } as const
  for (const [property, value] of Object.entries(texts) as [keyof typeof texts, string][]) {
    expect(typeof config[property]).toBe('string')
    expect(config[property]).toBe(value)
  }
})

describe('the built entry point', () => {
  const packageDirectory = join(import.meta.dirname, '..')
  const entryPoint = join(packageDirectory, 'dist', 'main.js')
  const hasIpv6Loopback = Object.values(networkInterfaces())
    .flat()
    .some((network) => network?.address === '::1')

  beforeAll(() => {
    execFileSync('pnpm', ['run', 'build'], { cwd: packageDirectory, stdio: 'pipe' })
  }, 120_000)

  /** A port that is free on the given address at the time of asking. */
  async function freePort(host: string): Promise<number> {
    const server = createServer().listen(0, host)
    await once(server, 'listening')
    const address = server.address()
    server.close()
    await once(server, 'close')
    if (address === null || typeof address === 'string') throw new Error('The server has no port')
    return address.port
  }

  /**
   * Starts the entry point, waits until the health route answers at the given origin, stops the server, and returns
   * the addresses that it said it listens on.
   */
  async function listeningAddresses(env: NodeJS.ProcessEnv, origin: string): Promise<string[]> {
    const child = spawn(process.execPath, [entryPoint], { env, stdio: ['ignore', 'pipe', 'inherit'] })
    const exited = once(child, 'exit')
    // However the test ends, no server outlives it.
    onTestFinished(async () => {
      child.kill('SIGKILL')
      await exited
    })
    let output = ''
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      output += chunk
    })

    await vi.waitFor(async () => expect((await fetch(`${origin}/api/health`)).status).toBe(200), {
      timeout: 10_000,
      interval: 50,
    })
    child.kill('SIGTERM')
    await exited

    return output
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => String(JSON.parse(line).msg))
      .filter((message) => message.startsWith('Server listening at '))
      .map((message) => message.replace('Server listening at ', ''))
  }

  test('reports a configuration error in one line on stderr, and exits with code 1', () => {
    const env = { ...without('SECRET_KEY'), PORT: 'http' }
    const { status, stdout, stderr } = spawnSync(process.execPath, [entryPoint], { env, encoding: 'utf8' })
    expect(stderr).toBe('Configuration error: SECRET_KEY is required; PORT must be a whole number from 1 to 65535\n')
    expect(stdout).toBe('')
    expect(status).toBe(1)
  })

  test('reports a secret file that cannot be read without its path', () => {
    const missingFile = join(directory, 'missing')
    const env = { ...without('SECRET_KEY'), SECRET_KEY_FILE: missingFile }
    const { status, stderr } = spawnSync(process.execPath, [entryPoint], { env, encoding: 'utf8' })
    expect(stderr).toBe('Configuration error: SECRET_KEY_FILE cannot be read (ENOENT)\n')
    expect(status).toBe(1)
  })

  test('listens on the loopback address only, by default', { timeout: 20_000 }, async () => {
    const port = await freePort('127.0.0.1')
    const origin = `http://127.0.0.1:${port}`
    expect(await listeningAddresses({ ...valid, PORT: String(port) }, origin)).toEqual([origin])
  })

  test.skipIf(!hasIpv6Loopback)('listens on HOST', { timeout: 20_000 }, async () => {
    const port = await freePort('::1')
    const origin = `http://[::1]:${port}`
    expect(await listeningAddresses({ ...valid, HOST: '::1', PORT: String(port) }, origin)).toEqual([origin])
  })
})
