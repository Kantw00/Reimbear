import { expect, test } from 'vitest'
import { hashRecoveryCode, newRecoveryCodes } from '../src/auth/recovery-codes.ts'
import { hashToken, newToken, sameSecret } from '../src/auth/tokens.ts'
import { deriveKey } from '../src/crypto/secrets.ts'
import { key as masterKey } from './valid-env.ts'

test('a token is 32 random bytes in base64url and comes with its hash', () => {
  const { token, hash } = newToken()
  expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
  expect(hashToken(token)).toEqual(hash)
  expect(newToken().token).not.toBe(token)
})

test('the hash of a token is the SHA-256 of its text', () => {
  expect(hashToken('abc').toString('hex')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
})

test('two secrets are the same only when their texts are', () => {
  expect(sameSecret('one secret', 'one secret')).toBe(true)
  expect(sameSecret('one secret', 'one Secret')).toBe(false)
  expect(sameSecret('one secret', 'one secret and more')).toBe(false)
})

test('ten different recovery codes are easy to read', () => {
  const codes = newRecoveryCodes()
  expect(new Set(codes).size).toBe(10)
  for (const code of codes) expect(code).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){3}[0-9A-HJKMNP-TV-Z]{4}$/)
})

test('a recovery code hashes the same however it is typed, and differently under another key', () => {
  const key = deriveKey(masterKey, 'recovery-code')
  const code = 'ABCD-EFGH-JKMN-PQRS'
  const hash = hashRecoveryCode(key, code)
  expect(hash).toHaveLength(32)
  for (const typed of ['abcd-efgh-jkmn-pqrs', 'ABCDEFGHJKMNPQRS', ' abcd efgh jkmn pqrs ']) {
    expect(hashRecoveryCode(key, typed)).toEqual(hash)
  }
  expect(hashRecoveryCode(key, 'ABCD-EFGH-JKMN-PQRT')).not.toEqual(hash)
  expect(hashRecoveryCode(deriveKey(masterKey, 'test'), code)).not.toEqual(hash)
})
