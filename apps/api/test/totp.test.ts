import { createHash, randomBytes } from 'node:crypto'
import * as OTPAuth from 'otpauth'
import { expect, test } from 'vitest'
import {
  base32Decode,
  base32Encode,
  hotp,
  newTotpSecret,
  openTotpSecret,
  sealTotpSecret,
  totpUri,
  verifyTotp,
} from '../src/auth/totp.ts'
import { key as masterKey } from './valid-env.ts'

const NOW = Date.UTC(2027, 0, 15, 9, 30, 12)
const SECRET = newTotpSecret()

test('codes match RFC 4226 and RFC 6238', () => {
  const secret = Buffer.from('12345678901234567890')
  expect(Array.from({ length: 10 }, (_, counter) => hotp(secret, counter))).toEqual([
    '755224',
    '287082',
    '359152',
    '969429',
    '338314',
    '254676',
    '287922',
    '162583',
    '399871',
    '520489',
  ])
  const at = (seconds: number) => hotp(secret, Math.floor(seconds / 30))
  expect([59, 1111111109, 1111111111, 1234567890, 2000000000, 20000000000].map(at)).toEqual([
    '287082',
    '081804',
    '050471',
    '005924',
    '279037',
    '353130',
  ])
})

test('a code works once, and an older code never after a newer one', () => {
  const secret = Buffer.from('12345678901234567890')
  const step = Math.floor(NOW / 30_000)
  const check = (offset: number, lastStep?: number) =>
    verifyTotp(secret, hotp(secret, step + offset), lastStep === undefined ? { now: NOW } : { now: NOW, lastStep })
  expect([check(-1), check(0), check(1)]).toEqual([step - 1, step, step + 1])
  expect([
    check(0, step),
    check(-1, step),
    check(1, step),
    check(2),
    check(-2),
    verifyTotp(secret, '12345', { now: NOW }),
  ]).toEqual([null, null, step + 1, null, null, null])
})

test('only six digits are a code', () => {
  const code = hotp(SECRET, Math.floor(NOW / 30_000))
  for (const typed of ['', `${code}0`, ` ${code}`, `${code}\n`, 'abcdef', '１２３４５６']) {
    expect(verifyTotp(SECRET, typed, { now: NOW }), JSON.stringify(typed)).toBeNull()
  }
})

test('codes made by another implementation are accepted', () => {
  for (let round = 0; round < 200; round++) {
    // 20 bytes that differ each round and are the same in every run: two steps share a code about once in a million,
    // and a random secret would then fail this test for no fault of the code.
    const secret = createHash('sha1').update(`secret ${round}`).digest()
    const other = new OTPAuth.TOTP({
      secret: OTPAuth.Secret.fromBase32(base32Encode(secret)),
      algorithm: 'SHA1',
      digits: 6,
      period: 30,
    })
    expect(verifyTotp(secret, other.generate({ timestamp: NOW }), { now: NOW })).toBe(Math.floor(NOW / 30_000))
  }
})

test('base32 matches RFC 4648, without padding, and reads back', () => {
  const vectors = {
    '': '',
    f: 'MY',
    fo: 'MZXQ',
    foo: 'MZXW6',
    foob: 'MZXW6YQ',
    fooba: 'MZXW6YTB',
    foobar: 'MZXW6YTBOI',
  }
  for (const [plain, encoded] of Object.entries(vectors)) {
    expect(base32Encode(Buffer.from(plain))).toBe(encoded)
    expect(base32Decode(encoded).toString()).toBe(plain)
  }
  const bytes = randomBytes(20)
  expect(base32Decode(base32Encode(bytes).toLowerCase())).toEqual(bytes)
  for (const text of ['M', 'M1', 'MZ', 'MY======', 'MZXW 6']) {
    expect(() => base32Decode(text), text).toThrow('The text is not base32')
  }
})

test('the address for an authenticator app can be read by one', () => {
  const uri = totpUri(SECRET, 'ada+test@acme.test')
  expect(uri).toBe(
    `otpauth://totp/Reimbear:ada%2Btest%40acme.test?secret=${base32Encode(SECRET)}` +
      '&issuer=Reimbear&algorithm=SHA1&digits=6&period=30',
  )
  const read = OTPAuth.URI.parse(uri)
  expect(read).toMatchObject({ issuer: 'Reimbear', label: 'ada+test@acme.test', digits: 6, period: 30 })
  expect(read.secret.base32).toBe(base32Encode(SECRET))
})

test('a sealed secret opens for its person only', () => {
  const ada = '0193b3a0-7c1e-7000-8000-00000000000a'
  const bob = '0193b3a0-7c1e-7000-8000-00000000000b'
  expect(SECRET).toHaveLength(20)
  const stored = sealTotpSecret(masterKey, ada, SECRET)
  expect(openTotpSecret(masterKey, ada, stored)).toEqual(SECRET)
  expect(() => openTotpSecret(masterKey, bob, stored)).toThrow('The stored secret cannot be decrypted')
})
