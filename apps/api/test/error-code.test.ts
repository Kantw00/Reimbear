import { expect, test } from 'vitest'
import { errorCode } from '../src/error-code.ts'

test('an error is named by its code, wherever the code is, and never by its message', () => {
  const refused = Object.assign(new Error('insert into person values (x@example.com)'), { code: '23505' })
  expect(errorCode(refused)).toBe('23505')
  expect(errorCode(new Error('Failed query', { cause: refused }))).toBe('23505')
  expect(errorCode(new TypeError('x@example.com is not a function'))).toBe('TypeError')
  expect(errorCode(Object.assign(new Error('x'), { code: 'no mailbox x@example.com' }))).toBe('Error')
  expect(errorCode('x@example.com')).toBe('UNKNOWN')
})

test('a cause that leads back to its error ends', () => {
  const error = new Error('x')
  error.cause = error
  expect(errorCode(error)).toBe('Error')
})
