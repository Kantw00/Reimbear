import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { connect, createServer } from 'node:net'
import { networkInterfaces, tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { inspect } from 'node:util'
import pg from 'pg'
import { afterAll, describe, expect, onTestFinished, test, vi } from 'vitest'
import { type Config, loadConfig, loadMigrationConfig } from '../src/config.ts'
import { createTestDatabase } from './support/postgres.ts'
import { apart, key, migration, valid } from './valid-env.ts'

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
    jobsDatabaseUrl: config.jobsDatabaseUrl,
    secretKey: config.secretKey,
    setupToken: config.setupToken,
    smtpUrl: config.smtpUrl,
    mailFrom: config.mailFrom,
    signups: config.signups,
    host: config.host,
    port: config.port,
    trustedProxies: config.trustedProxies,
    ssoPrivateOrigins: config.ssoPrivateOrigins,
    logLevel: config.logLevel,
    filesDir: config.filesDir,
    previewSocket: config.previewSocket,
    rates: config.rates,
    storagePerCompany: config.storagePerCompany,
    readingTokensPerCompany: config.readingTokensPerCompany,
    readingApiKey: config.readingApiKey,
    sourceUrl: config.sourceUrl,
    mapsRequestsPerCompany: config.mapsRequestsPerCompany,
    mapsApiKey: config.mapsApiKey,
    webRoot: config.webRoot,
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
    SSO_PRIVATE_ORIGINS: 'http://sso.internal:8080,https://10.0.0.5',
    LOG_LEVEL: 'debug',
    FILES_DIR: '/data/files',
    PREVIEW_SOCKET: '/run/preview/preview.sock',
    RATES: 'off',
    STORAGE_PER_COMPANY: '50',
    READING_TOKENS_PER_COMPANY: '25000000',
    READING_API_KEY: 'the-key-of-the-installation',
    SOURCE_URL: 'https://code.example.com/reimbear',
    MAPS_REQUESTS_PER_COMPANY: '800',
    MAPS_API_KEY: 'the-maps-key-of-the-installation',
    WEB_ROOT: '/srv/web',
  }
  expect(load(env)).toEqual({
    publicUrl: new URL(valid.PUBLIC_URL),
    databaseUrl: valid.DATABASE_URL,
    authDatabaseUrl: valid.AUTH_DATABASE_URL,
    jobsDatabaseUrl: valid.JOBS_DATABASE_URL,
    secretKey: key,
    setupToken: valid.SETUP_TOKEN,
    smtpUrl: valid.SMTP_URL,
    mailFrom: valid.MAIL_FROM,
    signups: 'open',
    host: '0.0.0.0',
    port: 8080,
    trustedProxies: ['10.0.0.1', '172.16.0.0/12'],
    ssoPrivateOrigins: ['http://sso.internal:8080', 'https://10.0.0.5'],
    logLevel: 'debug',
    filesDir: '/data/files',
    previewSocket: '/run/preview/preview.sock',
    rates: 'off',
    storagePerCompany: 50_000_000_000,
    readingTokensPerCompany: 25_000_000,
    readingApiKey: 'the-key-of-the-installation',
    sourceUrl: 'https://code.example.com/reimbear',
    mapsRequestsPerCompany: 800,
    mapsApiKey: 'the-maps-key-of-the-installation',
    webRoot: '/srv/web',
  })
})

test('has no web app when none was built beside the server', () => expect(loadConfig(valid).webRoot).toBeUndefined())

test('listens on port 3000 by default', () => expect(loadConfig(valid).port).toBe(3000))

test('listens on the loopback address by default', () => expect(loadConfig(valid).host).toBe('127.0.0.1'))

test('trusts no proxy by default', () => expect(loadConfig(valid).trustedProxies).toEqual([]))

test('reaches no identity provider on a private network by default', () => {
  expect(loadConfig(valid).ssoPrivateOrigins).toEqual([])
})

test('keeps files beside the program, and has no preview service, by default', () => {
  expect(loadConfig(valid)).toMatchObject({ filesDir: './data/files', previewSocket: null })
})

test('leaves the key for reading receipts to each company, unless the operator gives one in a file', () => {
  expect(loadConfig(valid).readingApiKey).toBeNull()
  const file = writeSecretFile('reading_api_key', 'the-key-of-the-installation\n')
  const config = loadConfig({ ...valid, READING_API_KEY_FILE: file })
  expect(config.readingApiKey).toBe('the-key-of-the-installation')
  expect(inspect(config, { showHidden: true }) + JSON.stringify(config)).not.toContain('the-key-of-the-installation')
  expect(errorMessage({ ...valid, READING_API_KEY: 'two words' })).toBe(
    'READING_API_KEY must be printable ASCII characters without a space',
  )
})

test('leaves the key for the distance of trips to each company, and lets each ask 2,500 times a day', () => {
  expect(loadConfig(valid)).toMatchObject({ mapsRequestsPerCompany: 2_500 })
  expect(loadConfig(valid).mapsApiKey).toBeNull()
  const file = writeSecretFile('maps_api_key', 'the-maps-key-of-the-installation\n')
  const config = loadConfig({ ...valid, MAPS_API_KEY_FILE: file })
  expect(config.mapsApiKey).toBe('the-maps-key-of-the-installation')
  expect(inspect(config, { showHidden: true }) + JSON.stringify(config)).not.toContain('the-maps-key')
  expect(errorMessage({ ...valid, MAPS_API_KEY: 'two words' })).toBe(
    'MAPS_API_KEY must be printable ASCII characters without a space',
  )
  expect(errorMessage({ ...valid, MAPS_REQUESTS_PER_COMPANY: '0' })).toBe(
    'MAPS_REQUESTS_PER_COMPANY must be a whole number from 1 to 999999999',
  )
})

test('fetches exchange rates unless RATES is off', () => {
  expect(loadConfig(valid).rates).toBe('on')
  expect(() => loadConfig({ ...valid, RATES: 'no' })).toThrow('RATES must be on or off')
})

test('keeps 20 GB of files for each company by default', () => {
  expect(loadConfig(valid).storagePerCompany).toBe(20_000_000_000)
})

test.each(['0', '-1', '1.5', '20GB', '1000000', 'x'])('refuses %s as the storage of a company', (value) => {
  expect(() => loadConfig({ ...valid, STORAGE_PER_COMPANY: value })).toThrow(
    'STORAGE_PER_COMPANY must be a whole number of gigabytes from 1 to 999999',
  )
})

test('gives the public repository as the source code by default, at the version that runs', () => {
  expect(loadConfig(valid).sourceUrl).toMatch(/^https:\/\/github\.com\/Kantw00\/Reimbear\/tree\/v\d+\.\d+\.\d+$/)
})

test.each(['code.example.com', 'javascript:alert(1)', 'ssh://code.example.com/a', 'https://ada:secret@example.com/a'])(
  'refuses %s as the address of the source code',
  (value) => {
    expect(errorMessage({ ...valid, SOURCE_URL: value })).toBe(
      'SOURCE_URL must be an https:// or http:// address without credentials',
    )
  },
)

test('logs at the info level by default', () => expect(loadConfig(valid).logLevel).toBe('info'))

test('treats an empty variable as not set', () => {
  const env = {
    ...valid,
    SIGNUPS: '',
    HOST: '',
    PORT: '',
    TRUSTED_PROXIES: '',
    SSO_PRIVATE_ORIGINS: '',
    LOG_LEVEL: '',
    SECRET_KEY_FILE: '',
  }
  expect(load(env)).toEqual(load(valid))
})

test.each([
  ['DATABASE_URL', 'databaseUrl'],
  ['AUTH_DATABASE_URL', 'authDatabaseUrl'],
  ['JOBS_DATABASE_URL', 'jobsDatabaseUrl'],
  ['SETUP_TOKEN', 'setupToken'],
  ['SMTP_URL', 'smtpUrl'],
] as const)('reads %s from a file', (name, property) => {
  const path = writeSecretFile(name, `${valid[name]}\n`)
  expect(loadConfig({ ...without(name), [`${name}_FILE`]: path })[property]).toBe(valid[name])
})

test.each([
  'PUBLIC_URL',
  'MAIL_FROM',
  'SIGNUPS',
  'HOST',
  'PORT',
  'TRUSTED_PROXIES',
  'SSO_PRIVATE_ORIGINS',
  'LOG_LEVEL',
])('ignores %s_FILE', (name) => {
  const path = writeSecretFile(name, 'from-a-file')
  expect(load({ ...valid, [`${name}_FILE`]: path })).toEqual(load(valid))
})

test.each(Object.keys(valid) as (keyof typeof valid)[])('requires %s', (name) => {
  expect(errorMessage(without(name))).toBe(`${name} is required`)
  expect(errorMessage({ ...valid, [name]: '' })).toBe(`${name} is required`)
})

const PUBLIC_URL_MESSAGE =
  'PUBLIC_URL must be an origin such as https://expenses.example.com, without a path, query or credentials'
const POSTGRES_MESSAGE = 'must be a postgres:// or postgresql:// URL with a host name'
const SMTP_MESSAGE = 'SMTP_URL must be an smtp:// or smtps:// URL with a host name'
const SMTP_PARTS_MESSAGE =
  'SMTP_URL must hold nothing after the host and the port, except the parameter ignoreTLS=true, and any special character of the user or the password in its percent form'
const SMTP_CLEAR_MESSAGE = 'SMTP_URL sends a password without encryption'
const HOST_MESSAGE = 'HOST must be an IP address or localhost'
const TRUSTED_PROXIES_MESSAGE = 'TRUSTED_PROXIES must be a comma-separated list of IP addresses or CIDR ranges'
const SSO_PRIVATE_ORIGINS_MESSAGE = 'SSO_PRIVATE_ORIGINS must be a comma-separated list of origins'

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
  ['JOBS_DATABASE_URL', 'postgresql://reimbear_jobs:hunter2@/reimbear', `JOBS_DATABASE_URL ${POSTGRES_MESSAGE}`],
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
  ['SMTP_URL', 'smtp://mail.internal?requireTLS=false', SMTP_PARTS_MESSAGE],
  ['SMTP_URL', 'smtp://mail.internal?tls.rejectUnauthorized=false', SMTP_PARTS_MESSAGE],
  ['SMTP_URL', 'smtp://mail.internal?ignoreTLS=true&debug=true', SMTP_PARTS_MESSAGE],
  ['SMTP_URL', 'smtp://mail.internal?ignoreTLS=true&ignoreTLS=true', SMTP_PARTS_MESSAGE],
  ['SMTP_URL', 'smtp://mail.internal?ignoreTLS=yes', SMTP_PARTS_MESSAGE],
  ['SMTP_URL', 'smtp://mail.internal/outbox', SMTP_PARTS_MESSAGE],
  ['SMTP_URL', 'smtp://mail.internal#outbox', SMTP_PARTS_MESSAGE],
  ['SMTP_URL', 'smtp://mailer:100%hunter2@mail.internal', SMTP_PARTS_MESSAGE],
  ['SMTP_URL', 'smtp://mailer:hunter2@mail.internal?ignoreTLS=true', SMTP_CLEAR_MESSAGE],
  // The name of a host of somebody else can start like the loopback address.
  ['SMTP_URL', 'smtp://mailer:hunter2@127.0.0.1.example?ignoreTLS=true', SMTP_CLEAR_MESSAGE],
  ['HOST', 'not a host', HOST_MESSAGE],
  ['HOST', 'reimbear.example', HOST_MESSAGE],
  ['HOST', '127.0.0.1:3000', HOST_MESSAGE],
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
  ['SSO_PRIVATE_ORIGINS', 'sso.internal', SSO_PRIVATE_ORIGINS_MESSAGE],
  ['SSO_PRIVATE_ORIGINS', 'http://sso.internal/realms/acme', SSO_PRIVATE_ORIGINS_MESSAGE],
  ['SSO_PRIVATE_ORIGINS', 'http://admin:hunter2@sso.internal', SSO_PRIVATE_ORIGINS_MESSAGE],
  ['SSO_PRIVATE_ORIGINS', 'ldap://sso.internal', SSO_PRIVATE_ORIGINS_MESSAGE],
  ['SSO_PRIVATE_ORIGINS', 'http://sso.internal http://other.internal', SSO_PRIVATE_ORIGINS_MESSAGE],
  ['SSO_PRIVATE_ORIGINS', 'http://sso.internal,', SSO_PRIVATE_ORIGINS_MESSAGE],
  ['LOG_LEVEL', 'verbose', 'LOG_LEVEL must be fatal, error, warn, info, debug, trace or silent'],
  ['LOG_LEVEL', 'INFO', 'LOG_LEVEL must be fatal, error, warn, info, debug, trace or silent'],
])('refuses %s set to an invalid value, without repeating it (%j)', (name, value, expected) => {
  const message = errorMessage({ ...valid, [name]: value })
  expect(message).toBe(expected)
  expect(message).not.toContain(value)
})

const DATABASE_URLS = ['OWNER_DATABASE_URL', 'DATABASE_URL', 'AUTH_DATABASE_URL', 'JOBS_DATABASE_URL'] as const

// The driver lets some parameters replace what stands before them, so the role that was checked would not be the one
// that connects. The others are refused with them, because they name the same things to other PostgreSQL programs.
test.each(['user', 'password', 'host', 'hostaddr', 'port', 'dbname', 'database', 'options'])(
  'refuses the parameter %s in every database URL, without repeating its value',
  (parameter) => {
    for (const name of DATABASE_URLS) {
      const expected = `${name} must not have the parameter ${parameter}`
      // The second parameter is written with its first letter encoded, which means the same.
      const encoded = `%${parameter.charCodeAt(0).toString(16)}${parameter.slice(1)}`
      for (const query of [`${parameter}=hunter2`, `sslmode=require&${encoded}=hunter2`, parameter]) {
        const env = { ...migration, [name]: `${migration[name]}?${query}` }
        expect(() => loadMigrationConfig(env)).toThrow(new Error(expected))
        if (name !== 'OWNER_DATABASE_URL') expect(errorMessage(env)).toBe(expected)
      }
    }
  },
)

test('names each refused parameter of a database URL once', () => {
  const url = `${valid.DATABASE_URL}?user=postgres&password=hunter2&user=hunter3`
  expect(errorMessage({ ...valid, DATABASE_URL: url })).toBe(
    'DATABASE_URL must not have the parameter user; DATABASE_URL must not have the parameter password',
  )
})

test('accepts the other parameters of a database URL', () => {
  const query = '?sslmode=verify-full&application_name=reimbear'
  const env = Object.fromEntries(DATABASE_URLS.map((name) => [name, `${migration[name]}${query}`]))
  expect(loadConfig({ ...valid, ...env }).databaseUrl).toBe(`${valid.DATABASE_URL}${query}`)
  expect(loadMigrationConfig(env).ownerDatabaseUrl).toBe(`${migration.OWNER_DATABASE_URL}${query}`)
  expect(loadMigrationConfig(env).roles).toEqual(loadMigrationConfig(migration).roles)
})

test.each(['0', '65536', '80.5', '-80', '8e3', 'http'])('refuses port %s', (port) => {
  expect(() => loadConfig({ ...valid, PORT: port })).toThrow('PORT must be a whole number from 1 to 65535')
})

test.each([1, 65535])('accepts port %d', (port) => {
  expect(loadConfig({ ...valid, PORT: String(port) }).port).toBe(port)
})

test.each(['0.0.0.0', '::', '::1', 'localhost'])('accepts the host %s', (host) => {
  expect(loadConfig({ ...valid, HOST: host }).host).toBe(host)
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

test.each([
  'smtp://mail.internal',
  'smtp://mail.internal:25?ignoreTLS=true',
  'smtp://mail.internal/?ignoreTLS=true',
  'smtp://mailer:p%40ss%3A%25@mail.internal:587',
  'smtps://mailer:hunter2@mail.internal?ignoreTLS=true',
  'smtp://mailer:hunter2@localhost?ignoreTLS=true',
  'smtp://mailer:hunter2@127.0.0.1:25?ignoreTLS=true',
  'smtp://mailer:hunter2@[::1]:25?ignoreTLS=true',
])('accepts the mail server %s', (url) => {
  expect(loadConfig({ ...valid, SMTP_URL: url }).smtpUrl).toBe(url)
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

test('reads the private origins as a list, each in the form in which addresses are compared', () => {
  const list = 'http://SSO.internal:8080, https://sso.internal:443/ ,http://[fd00::1]'
  expect(loadConfig({ ...valid, SSO_PRIVATE_ORIGINS: list }).ssoPrivateOrigins).toEqual([
    'http://sso.internal:8080',
    'https://sso.internal',
    'http://[fd00::1]',
  ])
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
    jobsDatabaseUrl: valid.JOBS_DATABASE_URL,
    setupToken: valid.SETUP_TOKEN,
    smtpUrl: valid.SMTP_URL,
  } as const
  for (const [property, value] of Object.entries(texts) as [keyof typeof texts, string][]) {
    expect(typeof config[property]).toBe('string')
    expect(config[property]).toBe(value)
  }
})

test('the server configuration does not read the owner URL', () => {
  expect(Object.hasOwn(loadConfig(valid), 'ownerDatabaseUrl')).toBe(false)
  expect(() => loadConfig({ ...valid, OWNER_DATABASE_URL: 'not a url' })).not.toThrow()
  expect(() => loadConfig({ ...valid, OWNER_DATABASE_URL_FILE: join(directory, 'missing') })).not.toThrow()
})

test('the migration configuration takes each role from its URL', () => {
  expect(loadMigrationConfig(migration).ownerDatabaseUrl).toBe(migration.OWNER_DATABASE_URL)
  expect(loadMigrationConfig(migration).roles).toEqual([
    { name: 'reimbear_auth', password: 'auth-password' },
    { name: 'reimbear_app', password: 'app-password' },
    { name: 'reimbear_jobs', password: 'jobs-password' },
  ])
  const other = { ...migration, DATABASE_URL: 'postgres://someone:x@db.internal:5432/reimbear' }
  expect(() => loadMigrationConfig(other)).toThrow('DATABASE_URL must connect as reimbear_app')
  expect(() => loadMigrationConfig(valid)).toThrow('OWNER_DATABASE_URL is required')
})

test('the migration configuration needs the four database URLs and nothing else', () => {
  const { OWNER_DATABASE_URL, DATABASE_URL, AUTH_DATABASE_URL, JOBS_DATABASE_URL } = migration
  const env = { OWNER_DATABASE_URL, DATABASE_URL, AUTH_DATABASE_URL, JOBS_DATABASE_URL }
  expect(() => loadMigrationConfig(env)).not.toThrow()
  expect(() => loadMigrationConfig({})).toThrow(
    'OWNER_DATABASE_URL is required; DATABASE_URL is required; AUTH_DATABASE_URL is required; ' +
      'JOBS_DATABASE_URL is required',
  )
})

test('the migration configuration reads each URL from a file', () => {
  const env: NodeJS.ProcessEnv = {}
  for (const name of ['OWNER_DATABASE_URL', 'DATABASE_URL', 'AUTH_DATABASE_URL', 'JOBS_DATABASE_URL'] as const) {
    env[`${name}_FILE`] = writeSecretFile(`migration_${name}`, `${migration[name]}\n`)
  }
  const config = loadMigrationConfig(env)
  expect(config.ownerDatabaseUrl).toBe(migration.OWNER_DATABASE_URL)
  expect(config.roles).toEqual(loadMigrationConfig(migration).roles)
  expect(() => loadMigrationConfig({ ...migration, ...env })).toThrow(
    'Set OWNER_DATABASE_URL or OWNER_DATABASE_URL_FILE, not both',
  )
})

test('the password of a role is decoded, and refused without being repeated when no role can have it', () => {
  const withPassword = (password: string) => ({
    ...migration,
    DATABASE_URL: `postgres://reimbear_app:${password}@db.internal:5432/reimbear`,
  })
  expect(loadMigrationConfig(withPassword('p%40ss%2Fword%25')).roles[1]?.password).toBe('p@ss/word%')
  for (const password of ['', 'hunter2%C3%A9', 'hunter2%20', 'hunter2%zz']) {
    expect(() => loadMigrationConfig(withPassword(password))).toThrow(
      /^DATABASE_URL must have a password of printable ASCII characters$/,
    )
  }
})

test('the migration configuration shows no secret when it is listed or printed', () => {
  const config = loadMigrationConfig(migration)
  expect(JSON.stringify(config)).toBe('{}')
  expect({ ...config }).toEqual({})
  expect(inspect(config, { depth: null, showHidden: true })).not.toContain('-password')
})

describe('the built entry point', () => {
  const entryPoint = join(import.meta.dirname, '..', 'dist', 'main.js')
  const hasIpv6Loopback = Object.values(networkInterfaces())
    .flat()
    .some((network) => network?.address === '::1')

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
   * Starts the entry point, with a database that it cannot reach, and waits until the health route answers at the given
   * origin. `stop` asks the server to stop, and returns its exit code and the messages that it logged.
   */
  async function started(env: NodeJS.ProcessEnv, origin: string, nodeOptions: string[] = []) {
    const child = spawn(process.execPath, [...nodeOptions, entryPoint], { env, stdio: ['ignore', 'pipe', 'inherit'] })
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
    const messages = () =>
      output
        .split('\n')
        .filter((line) => line !== '')
        .map((line) => String(JSON.parse(line).msg))
    return {
      messages,
      stop: async (signal: NodeJS.Signals = 'SIGTERM') => {
        child.kill(signal)
        const [exitCode] = await exited
        return { exitCode, messages: messages() }
      },
    }
  }

  /** The addresses that the server said it listens on. The server is stopped. */
  async function listeningAddresses(env: NodeJS.ProcessEnv, origin: string): Promise<string[]> {
    const server = await started(env, origin)
    const { exitCode, messages } = await server.stop()
    expect(exitCode).toBe(0)
    return messages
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

  test('does not start without the service that opens files', () => {
    const env = { ...valid, ...apart, PREVIEW_SOCKET: undefined }
    const { status, stderr } = spawnSync(process.execPath, [entryPoint], { env, encoding: 'utf8', timeout: 10_000 })
    expect(stderr).toContain('PREVIEW_SOCKET is required')
    expect(status).toBe(1)
  })

  test('listens on the loopback address only, by default', { timeout: 20_000 }, async () => {
    const port = await freePort('127.0.0.1')
    const origin = `http://127.0.0.1:${port}`
    expect(await listeningAddresses({ ...valid, ...apart, PORT: String(port) }, origin)).toEqual([origin])
  })

  test.skipIf(!hasIpv6Loopback)('listens on HOST', { timeout: 20_000 }, async () => {
    const port = await freePort('::1')
    const origin = `http://[::1]:${port}`
    expect(await listeningAddresses({ ...valid, ...apart, HOST: '::1', PORT: String(port) }, origin)).toEqual([origin])
  })

  test.each(['SIGINT', 'SIGTERM'] as const)(
    'starts its background work, and ends it on %s',
    { timeout: 20_000 },
    async (signal) => {
      const port = await freePort('127.0.0.1')
      const env = {
        ...valid,
        ...apart,
        PORT: String(port),
        JOBS_DATABASE_URL: 'postgres://reimbear_jobs:x@127.0.0.1:9/none',
      }
      const server = await started(env, `http://127.0.0.1:${port}`)
      await vi.waitFor(() => expect(server.messages()).toContain('The job queue could not start. It is tried again'), {
        timeout: 10_000,
        interval: 50,
      })
      expect((await server.stop(signal)).exitCode).toBe(0)
    },
  )

  test('answers the request that it is working on, then exits with code 0 without delay', async () => {
    // Loaded before the entry point, this adds a route that takes its time to the server that is built.
    const slowRoute = `
      import { subscribe } from 'node:diagnostics_channel'
      const answer = () => new Promise((resolve) => setTimeout(resolve, 1500, 'done'))
      subscribe('fastify.initialization', ({ fastify }) => {
        fastify.get('/slow', { config: { access: 'public' } }, answer)
      })`
    const port = await freePort('127.0.0.1')
    const origin = `http://127.0.0.1:${port}`
    const server = await started({ ...valid, ...apart, PORT: String(port) }, origin, [
      `--import=data:text/javascript,${encodeURIComponent(slowRoute)}`,
    ])
    // The client keeps its connections for other requests, as proxies do.
    const answered = fetch(`${origin}/slow`)
    await sleep(500)
    const askedAt = Date.now()
    const { exitCode, messages } = await server.stop()
    expect(Date.now() - askedAt).toBeLessThan(6_000)
    expect(exitCode).toBe(0)
    expect(messages).not.toContain('The server did not stop in time')
    const answer = await answered
    expect(answer.status).toBe(200)
    expect(answer.headers.get('connection')).toBe('close')
    expect(await answer.text()).toBe('done')
  })

  test('exits with code 1 when a request keeps it from stopping for 15 seconds', { timeout: 40_000 }, async () => {
    const port = await freePort('127.0.0.1')
    const server = await started({ ...valid, ...apart, PORT: String(port) }, `http://127.0.0.1:${port}`)
    const client = connect(port, '127.0.0.1')
    client.on('error', () => {})
    onTestFinished(() => void client.destroy())
    await once(client, 'connect')
    // The server waits for the rest of the body.
    client.write(
      `POST /api/unknown HTTP/1.1\r\nHost: reimbear.example\r\nContent-Type: application/json\r\nContent-Length: 9\r\n\r\n{`,
    )
    await sleep(500)
    const askedAt = Date.now()
    const { exitCode, messages } = await server.stop()
    expect(exitCode).toBe(1)
    expect(Date.now() - askedAt).toBeGreaterThan(14_000)
    expect(messages).toContain('The server did not stop in time')
  })
})

describe('the built migration entry point', () => {
  const entryPoint = join(import.meta.dirname, '..', 'dist', 'migrate-main.js')

  function run(env: NodeJS.ProcessEnv, ...args: string[]) {
    const { status, stdout, stderr } = spawnSync(process.execPath, [entryPoint, ...args], { env, encoding: 'utf8' })
    return { status, stdout, stderr }
  }

  test('reports a configuration error in one line on stderr, and exits with code 1', () => {
    const { status, stdout, stderr } = run({})
    expect(stderr).toMatch(/^Configuration error: [^\n]+\n$/)
    expect(stdout).toBe('')
    expect(status).toBe(1)
  })

  test('refuses an argument that it does not know', () => {
    const { status, stdout, stderr } = run(migration, '--role-only')
    expect(stderr).toBe('Configuration error: The only argument is --roles-only\n')
    expect(stdout).toBe('')
    expect(status).toBe(1)
  })

  test('prepares the roles, then the database, and reports a database error by its code', async () => {
    const database = await createTestDatabase({ empty: true })
    try {
      const env = {
        OWNER_DATABASE_URL: database.ownerUrl,
        DATABASE_URL: database.appUrl,
        AUTH_DATABASE_URL: database.authUrl,
        JOBS_DATABASE_URL: database.jobsUrl,
      }
      expect(run(env, '--roles-only')).toEqual({ status: 0, stdout: 'Roles updated\n', stderr: '' })
      expect(run(env)).toEqual({ status: 0, stdout: 'Migrations applied\n', stderr: '' })

      const wrongPassword = new URL(database.ownerUrl)
      wrongPassword.password = 'not-the-password'
      expect(run({ ...env, OWNER_DATABASE_URL: wrongPassword.href })).toEqual({
        status: 1,
        stdout: '',
        stderr: 'Database error 28P01\n',
      })
      // Port 1 of this machine, where nothing listens.
      expect(run({ ...env, OWNER_DATABASE_URL: 'postgres://reimbear_owner:x@127.0.0.1:1/reimbear' })).toEqual({
        status: 1,
        stdout: '',
        stderr: 'Database error ECONNREFUSED\n',
      })
    } finally {
      await database.drop()
    }
  })

  test('names a migration that fails, with the code of its cause and nothing of its message', async () => {
    const database = await createTestDatabase({ empty: true })
    try {
      const client = new pg.Client({ connectionString: database.ownerUrl })
      await client.connect()
      // The first migration creates this schema.
      await client.query('create schema auth')
      await client.end()
      const env = {
        OWNER_DATABASE_URL: database.ownerUrl,
        DATABASE_URL: database.appUrl,
        AUTH_DATABASE_URL: database.authUrl,
        JOBS_DATABASE_URL: database.jobsUrl,
      }
      expect(run(env)).toEqual({
        status: 1,
        stdout: '',
        stderr: 'Database error 42P06 in the migration 0001_foundation.sql\n',
      })
    } finally {
      await database.drop()
    }
  })
})
