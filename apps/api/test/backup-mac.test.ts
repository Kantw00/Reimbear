import { spawnSync } from 'node:child_process'
import { createHash, createHmac, randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { deriveKey } from '../src/crypto/secrets.ts'

const command = join(import.meta.dirname, '..', 'dist', 'cli', 'backup-mac.js')
const key = randomBytes(32)
let folder: string
let keyFile: string

beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'reimbear-backup-mac-'))
  keyFile = join(folder, 'secret_key')
  writeFileSync(keyFile, `${key.toString('base64')}\n`)
})
afterAll(() => rmSync(folder, { recursive: true }))

/** Runs the command that the backup scripts run, with the given standard input. */
function run(args: string[], input: string | Buffer, env: NodeJS.ProcessEnv = { SECRET_KEY_FILE: keyFile }) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [command, ...args], { env, input, encoding: 'utf8' })
  return { status, stdout, stderr }
}

test('the MAC of a backup is HMAC-SHA256 under the key derived for backups', () => {
  const expected = createHmac('sha256', deriveKey(key, 'backup-auth')).update('encrypted bytes').digest('hex')
  expect(run([], 'encrypted bytes')).toEqual({ status: 0, stdout: `${expected}\n`, stderr: '' })
})

test('a backup is read as bytes, to its end', () => {
  const backup = randomBytes(1_000_000)
  const expected = createHmac('sha256', deriveKey(key, 'backup-auth')).update(backup).digest('hex')
  expect(run([], backup).stdout).toBe(`${expected}\n`)
})

test('a changed backup, another MAC and a malformed MAC are refused', () => {
  const mac = run([], 'encrypted bytes').stdout.trim()
  const refusal = { status: 1, stdout: '', stderr: 'The backup does not match its .mac file\n' }
  expect(run(['--verify', mac], 'encrypted bytes')).toEqual({ status: 0, stdout: '', stderr: '' })
  expect(run(['--verify', mac], 'encrypted bytez')).toEqual(refusal)
  expect(run(['--verify', run([], 'other bytes').stdout.trim()], 'encrypted bytes')).toEqual(refusal)
  expect(run(['--verify', 'zz'], 'encrypted bytes')).toEqual(refusal)
  expect(run(['--verify', ''], 'encrypted bytes')).toEqual(refusal)
})

test('a secret key that cannot be used is reported without its value', () => {
  const malformed = join(folder, 'malformed_key')
  writeFileSync(malformed, 'not a key\n')
  const refusal = (stderr: string) => ({ status: 1, stdout: '', stderr })
  expect(run([], '', { SECRET_KEY_FILE: '/nonexistent' })).toEqual(refusal('SECRET_KEY_FILE cannot be read (ENOENT)\n'))
  expect(run([], '', {})).toEqual(refusal('SECRET_KEY_FILE is required\n'))
  expect(run([], '', { SECRET_KEY_FILE: malformed })).toEqual(
    refusal('SECRET_KEY_FILE must hold 32 bytes, base64 encoded\n'),
  )
})

test('the SHA-256 of a dump is printed after its MAC, or alone once the MAC is verified', () => {
  const digest = createHash('sha256').update('encrypted dump').digest('hex')
  const [mac = '', ...others] = run(['--sha256'], 'encrypted dump').stdout.split('\n')
  expect(mac).toBe(run([], 'encrypted dump').stdout.trim())
  expect(others).toEqual([digest, ''])
  expect(run(['--sha256', '--verify', mac], 'encrypted dump')).toEqual({ status: 0, stdout: `${digest}\n`, stderr: '' })
  expect(run(['--sha256', '--verify', mac], 'another dump')).toMatchObject({ status: 1, stdout: '' })
})

test('the MAC of the files holds for one dump only', () => {
  const [ours, another] = ['a', 'b'].map((dump) => createHash('sha256').update(dump).digest('hex')) as [string, string]
  const mac = run(['--dump', ours], 'encrypted files').stdout.trim()
  const refusal = {
    status: 1,
    stdout: '',
    stderr: 'The files do not match their .mac file, or belong to another dump\n',
  }
  expect(run(['--dump', ours, '--verify', mac], 'encrypted files')).toEqual({ status: 0, stdout: '', stderr: '' })
  expect(run(['--dump', another, '--verify', mac], 'encrypted files')).toEqual(refusal)
  expect(run(['--dump', ours, '--verify', mac], 'encrypted filez')).toEqual(refusal)
  // Files are not taken for a dump, nor a dump for files.
  expect(run(['--verify', mac], 'encrypted files').status).toBe(1)
  expect(run(['--dump', ours, '--verify', run([], 'encrypted files').stdout.trim()], 'encrypted files')).toEqual(
    refusal,
  )
})

test.each([[['--verify']], [['--check', 'zz']], [['--verify', 'zz', 'more']], [['--dump', 'zz']]])(
  'the arguments %j are refused',
  (args) => {
    const stderr = 'Usage: backup-mac.js [--sha256] [--dump <sha256>] [--verify <mac>]\n'
    expect(run(args, '')).toEqual({ status: 1, stdout: '', stderr })
  },
)
