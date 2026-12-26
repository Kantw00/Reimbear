import { renderHook } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import { applyLanguage } from '../i18n/index.ts'
import { useErrorText } from './errors.ts'

afterEach(() => applyLanguage('en'))

function textOf(code: string, place?: Parameters<typeof useErrorText>[0]): string {
  return renderHook(() => useErrorText(place)).result.current(code)
}

test('a code has its message, wherever it is written', () => {
  expect(textOf('LAST_ADMIN')).toBe('A company keeps at least one administrator.')
  expect(textOf('QR_IBAN')).toMatch(/^This is a QR-IBAN/)
  expect(textOf('town-missing')).toMatch(/town/)
})

test('a message is in the language of the interface', async () => {
  await applyLanguage('de')
  expect(textOf('QR_IBAN')).toMatch(/^Das ist eine QR-IBAN/)
})

test('a code that has no message, or names a group of messages, gets the one of an unknown failure', () => {
  const unknown = textOf('UNKNOWN')
  for (const code of ['NEVER_SEEN', 'findings', 'missing', 'places', 'findings.limit', 'toString', '__proto__', '']) {
    expect(textOf(code), code).toBe(unknown)
  }
})

test('a place gives its own words for a code, and the general ones for the others', () => {
  expect(textOf('INVALID_CREDENTIALS')).toMatch(/email address/)
  expect(textOf('INVALID_CREDENTIALS', 'proof')).toMatch(/^This password is not right/)
  expect(textOf('BODY_TOO_LARGE', 'receipt')).toMatch(/20 MB/)
  expect(textOf('BODY_TOO_LARGE', 'image')).toMatch(/2 MB/)
  expect(textOf('UNSUPPORTED_MEDIA_TYPE', 'receipt')).toMatch(/PDF/)
  expect(textOf('QR_IBAN', 'proof')).toBe(textOf('QR_IBAN'))
  expect(textOf('NEVER_SEEN', 'proof')).toBe(textOf('UNKNOWN'))
})
