import { argon2 } from 'node:crypto'
import { promisify } from 'node:util'
import { expect, test, vi } from 'vitest'
import { hashPassword, needsRehash, passwordProblem, verifyPassword } from '../src/auth/passwords.ts'

// Argon2 itself, with its calls counted: the work that an answer took is what tells two of them apart.
vi.mock('node:crypto', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:crypto')>()
  return { ...original, argon2: vi.fn(original.argon2) }
})

test('Argon2id of this Node matches the RFC 9106 vector', async () => {
  const tag = await promisify(argon2)('argon2id', {
    message: Buffer.alloc(32, 1),
    nonce: Buffer.alloc(16, 2),
    secret: Buffer.alloc(8, 3),
    associatedData: Buffer.alloc(12, 4),
    memory: 32,
    passes: 3,
    parallelism: 4,
    tagLength: 32,
  })
  expect(tag.toString('hex')).toBe('0d640df58d78766c08c037a34a8b53c9d01ef0452d75b65eb52520e96b01e659')
})

test('a password is stored as a PHC string, verifies, and bounds the work a stored value can ask for', async () => {
  const stored = await hashPassword('correct horse battery staple')
  expect(stored).toMatch(/^\$argon2id\$v=19\$m=32768,t=3,p=1\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$/)
  expect(await verifyPassword(stored, 'correct horse battery staple')).toBe(true)
  expect(await verifyPassword(stored, 'correct horse battery stapl')).toBe(false)
  expect(await verifyPassword(null, 'correct horse battery staple')).toBe(false)
  expect(await verifyPassword('$argon2id$v=19$m=2097152,t=3,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAA', 'x')).toBe(false)
  expect([needsRehash('$argon2id$v=19$m=19456,t=2,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAA'), needsRehash(stored)]).toEqual([
    true,
    false,
  ])
})

test('the same password gives another stored value each time', async () => {
  expect(await hashPassword('correct horse battery staple')).not.toBe(
    await hashPassword('correct horse battery staple'),
  )
})

test('a password typed with another form of the same letters verifies', async () => {
  const stored = await hashPassword('cre\u0301me bru\u0302le\u0301e')
  expect(await verifyPassword(stored, 'cr\u00e9me br\u00fbl\u00e9e')).toBe(true)
})

test('a password stored with weaker parameters still verifies', async () => {
  const salt = Buffer.alloc(16, 1)
  const tag = await promisify(argon2)('argon2id', {
    message: 'correct horse battery staple',
    nonce: salt,
    memory: 19456,
    passes: 2,
    parallelism: 1,
    tagLength: 32,
  })
  const encoded = [salt, tag].map((bytes) => bytes.toString('base64').replaceAll('=', ''))
  const stored = `$argon2id$v=19$m=19456,t=2,p=1$${encoded.join('$')}`
  expect(await verifyPassword(stored, 'correct horse battery staple')).toBe(true)
  expect(needsRehash(stored)).toBe(true)
})

test('a stored value that asks for too much, or that is not one of ours, never verifies', async () => {
  const [salt, tag] = ['A'.repeat(22), 'A'.repeat(43)]
  const refused = [
    `$argon2id$v=19$m=1048577,t=3,p=1$${salt}$${tag}`,
    `$argon2id$v=19$m=32768,t=11,p=1$${salt}$${tag}`,
    `$argon2id$v=19$m=32768,t=3,p=5$${salt}$${tag}`,
    // Less than Argon2 itself accepts: 8 KiB for each lane, one pass and one lane.
    `$argon2id$v=19$m=0,t=3,p=1$${salt}$${tag}`,
    `$argon2id$v=19$m=7,t=3,p=1$${salt}$${tag}`,
    `$argon2id$v=19$m=8,t=3,p=4$${salt}$${tag}`,
    `$argon2id$v=19$m=32768,t=0,p=1$${salt}$${tag}`,
    `$argon2id$v=19$m=32768,t=3,p=0$${salt}$${tag}`,
    `$argon2id$v=19$m=32768,t=3,p=1$${salt}$AAAA`,
    `$argon2i$v=19$m=32768,t=3,p=1$${salt}$${tag}`,
    'plain text',
    '',
  ]
  vi.mocked(argon2).mockClear()
  for (const stored of refused) expect(await verifyPassword(stored, 'x'), stored).toBe(false)
  expect(argon2).not.toHaveBeenCalled()
})

test('an unknown address costs the same work as a wrong password', async () => {
  const stored = await hashPassword('correct horse battery staple')
  const work = async (value: string | null) => {
    vi.mocked(argon2).mockClear()
    expect(await verifyPassword(value, 'wrong horse battery staple')).toBe(false)
    return vi.mocked(argon2).mock.calls.map(([algorithm, { message, nonce, ...cost }]) => {
      return { algorithm, message: String(message), saltBytes: (nonce as Buffer).length, ...cost }
    })
  }
  const current = { memory: 32_768, passes: 3, parallelism: 1, tagLength: 32 }
  expect(await work(null)).toEqual([
    { algorithm: 'argon2id', message: 'wrong horse battery staple', saltBytes: 16, ...current },
  ])
  expect(await work(null)).toEqual(await work(stored))
})

test('an unusable password is named by its problem', () => {
  expect(passwordProblem('elevenchars', 'ada@acme.test')).toBe('too-short')
  expect(passwordProblem('twelve chars', 'ada@acme.test')).toBeNull()
  expect(passwordProblem('a'.repeat(256), 'ada@acme.test')).toBeNull()
  expect(passwordProblem('a'.repeat(257), 'ada@acme.test')).toBe('too-long')
  expect(passwordProblem('Ada@Acme.test', 'ada@acme.test')).toBe('is-email')
})

test('a character counts once, however many units it takes', () => {
  expect(passwordProblem('🐻'.repeat(11), 'ada@acme.test')).toBe('too-short')
  expect(passwordProblem('🐻'.repeat(12), 'ada@acme.test')).toBeNull()
})
