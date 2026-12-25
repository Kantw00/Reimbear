import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, test } from 'vitest'
import { loadConfig } from '../src/config.ts'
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
  expect(loadConfig({ ...valid, SIGNUPS: 'open', PORT: '8080' })).toEqual({
    publicUrl: new URL(valid.PUBLIC_URL),
    databaseUrl: valid.DATABASE_URL,
    authDatabaseUrl: valid.AUTH_DATABASE_URL,
    ownerDatabaseUrl: valid.OWNER_DATABASE_URL,
    secretKey: key,
    setupToken: valid.SETUP_TOKEN,
    smtpUrl: valid.SMTP_URL,
    mailFrom: valid.MAIL_FROM,
    signups: 'open',
    port: 8080,
  })
})

test('listens on port 3000 by default', () => expect(loadConfig(valid).port).toBe(3000))

test('treats an empty variable as not set', () => {
  expect(loadConfig({ ...valid, SIGNUPS: '', PORT: '', SECRET_KEY_FILE: '' })).toEqual(loadConfig(valid))
})

test.each([
  ['DATABASE_URL', 'databaseUrl'],
  ['AUTH_DATABASE_URL', 'authDatabaseUrl'],
  ['OWNER_DATABASE_URL', 'ownerDatabaseUrl'],
  ['SETUP_TOKEN', 'setupToken'],
  ['SMTP_URL', 'smtpUrl'],
] as const)('reads %s from a file', (name, property) => {
  const path = writeSecretFile(name, `${valid[name]}\n`)
  expect(loadConfig({ ...without(name), [`${name}_FILE`]: path })[property]).toBe(valid[name])
})

test.each(['PUBLIC_URL', 'MAIL_FROM', 'SIGNUPS', 'PORT'])('ignores %s_FILE', (name) => {
  const path = writeSecretFile(name, 'from-a-file')
  expect(loadConfig({ ...valid, [`${name}_FILE`]: path })).toEqual(loadConfig(valid))
})

test.each(Object.keys(valid) as (keyof typeof valid)[])('requires %s', (name) => {
  expect(errorMessage(without(name))).toContain(`${name} is required`)
  expect(errorMessage({ ...valid, [name]: '' })).toContain(`${name} is required`)
})

test.each([
  ['PUBLIC_URL', 'ftp://files.example', 'PUBLIC_URL must be an http:// or https:// URL'],
  ['PUBLIC_URL', 'reimbear.example', 'PUBLIC_URL must be an http:// or https:// URL'],
  [
    'DATABASE_URL',
    'mysql://app:hunter2@db.internal/reimbear',
    'DATABASE_URL must be a postgres:// or postgresql:// URL',
  ],
  ['AUTH_DATABASE_URL', 'db.internal:5432', 'AUTH_DATABASE_URL must be a postgres:// or postgresql:// URL'],
  ['OWNER_DATABASE_URL', 'not a url', 'OWNER_DATABASE_URL must be a postgres:// or postgresql:// URL'],
  ['SECRET_KEY', key.toString('hex'), 'SECRET_KEY must be 32 bytes, base64 encoded'],
  ['SECRET_KEY', Buffer.alloc(31).toString('base64'), 'SECRET_KEY must be 32 bytes, base64 encoded'],
  ['SECRET_KEY', Buffer.alloc(33).toString('base64'), 'SECRET_KEY must be 32 bytes, base64 encoded'],
  ['SMTP_URL', 'https://mailer:hunter2@mail.internal', 'SMTP_URL must be an smtp:// or smtps:// URL'],
  ['SIGNUPS', 'invite-only', 'SIGNUPS must be closed or open'],
])('refuses %s set to an invalid value, without repeating it', (name, value, expected) => {
  const message = errorMessage({ ...valid, [name]: value })
  expect(message).toContain(expected)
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
    SMTP_URL: 'smtps://mail.internal:465',
  })
  expect(config.publicUrl.href).toBe('http://localhost:3000/')
  expect(config.databaseUrl).toBe('postgresql://reimbear_app@localhost/reimbear')
  expect(config.smtpUrl).toBe('smtps://mail.internal:465')
})

test('reports every problem at once', () => {
  const message = errorMessage({ ...valid, PUBLIC_URL: undefined, SIGNUPS: 'invite-only', SECRET_KEY_FILE: keyFile })
  expect(message).toContain('PUBLIC_URL is required')
  expect(message).toContain('SIGNUPS must be closed or open')
  expect(message).toContain('Set SECRET_KEY or SECRET_KEY_FILE, not both')
  expect(message).not.toContain('SECRET_KEY is required')
})

test('refuses a secret file that cannot be read, without repeating its path', () => {
  const missingFile = join(directory, 'missing')
  const message = errorMessage({ ...withoutSecretKey, SECRET_KEY_FILE: missingFile })
  expect(message).toContain('SECRET_KEY_FILE cannot be read')
  expect(message).not.toContain(missingFile)
  expect(message).not.toContain('SECRET_KEY is required')
})

test('refuses an empty secret file', () => {
  const emptyFile = writeSecretFile('empty', '\n')
  expect(errorMessage({ ...withoutSecretKey, SECRET_KEY_FILE: emptyFile })).toContain('SECRET_KEY_FILE is empty')
})

test('validates a value read from a file, without repeating it', () => {
  const badKeyFile = writeSecretFile('bad_key', 'not-a-32-byte-key\n')
  const message = errorMessage({ ...withoutSecretKey, SECRET_KEY_FILE: badKeyFile })
  expect(message).toContain('SECRET_KEY must be 32 bytes, base64 encoded')
  expect(message).not.toContain('not-a-32-byte-key')
})

const fileBacked = [
  'DATABASE_URL',
  'AUTH_DATABASE_URL',
  'OWNER_DATABASE_URL',
  'SECRET_KEY',
  'SETUP_TOKEN',
  'SMTP_URL',
] as const

const BYTE_ORDER_MARK = '\uFEFF'

/** The whole message when the configuration has exactly one problem. */
function only(problem: string): string {
  return `Invalid configuration:\n- ${problem}`
}

function fromFile(name: (typeof fileBacked)[number], content: string): NodeJS.ProcessEnv {
  return { ...without(name), [`${name}_FILE`]: writeSecretFile(`${name}_content`, content) }
}

test.each(fileBacked)('refuses %s with whitespace around it, without repeating it', (name) => {
  for (const value of [` ${valid[name]}`, `${valid[name]} `, `\t${valid[name]}`, `${valid[name]}\n`]) {
    const message = errorMessage({ ...valid, [name]: value })
    expect(message).toBe(only(`${name} must not start or end with whitespace`))
    expect(message).not.toContain(valid[name])
  }
})

test.each(fileBacked)('refuses %s made of whitespace only', (name) => {
  expect(errorMessage({ ...valid, [name]: ' ' })).toBe(only(`${name} must not start or end with whitespace`))
})

test.each(fileBacked)('removes one trailing line break from the file of %s, and no more', (name) => {
  expect(loadConfig(fromFile(name, valid[name]))).toEqual(loadConfig(valid))
  expect(loadConfig(fromFile(name, `${valid[name]}\n`))).toEqual(loadConfig(valid))
  expect(loadConfig(fromFile(name, `${valid[name]}\r\n`))).toEqual(loadConfig(valid))
  for (const content of [`${valid[name]}\n\n`, `${valid[name]} \n`, ` ${valid[name]}\n`, `${valid[name]}\r\n\r\n`]) {
    const message = errorMessage(fromFile(name, content))
    expect(message).toBe(only(`${name} must not start or end with whitespace`))
    expect(message).not.toContain(valid[name])
  }
})

test.each(fileBacked)('refuses a byte order mark in %s', (name) => {
  const expected = only(`${name} must not contain a byte order mark`)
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
  const expected = only('SETUP_TOKEN must not contain control characters')
  expect(errorMessage({ ...valid, SETUP_TOKEN: `setup${character}token` })).toBe(expected)
  expect(errorMessage(fromFile('SETUP_TOKEN', `setup${character}token\n`))).toBe(expected)
})

test('refuses a control character that URL parsing would ignore', () => {
  const url = 'postgres://reimbear_app:app-\tpassword@db.internal:5432/reimbear'
  expect(errorMessage({ ...valid, DATABASE_URL: url })).toBe(only('DATABASE_URL must not contain control characters'))
})

test.each([' ', ' \n', '\n\n', '\r\n', ' \t \n', `${BYTE_ORDER_MARK}\n`])(
  'treats a secret file that holds only whitespace as empty (%j)',
  (content) => {
    expect(errorMessage(fromFile('SETUP_TOKEN', content))).toBe(only('SETUP_TOKEN_FILE is empty'))
  },
)

test('keeps whitespace and other characters inside a secret', () => {
  const token = 'setup token: caf\u00E9 \u{1F43B}'
  expect(loadConfig({ ...valid, SETUP_TOKEN: token }).setupToken).toBe(token)
  expect(loadConfig(fromFile('SETUP_TOKEN', `${token}\n`)).setupToken).toBe(token)
})
