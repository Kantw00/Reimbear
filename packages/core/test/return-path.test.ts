import { expect, test } from 'vitest'
import { returnPath } from '../src/index.ts'

test('a return path stays on this site', () => {
  expect(returnPath('/')).toBe('/')
  expect(returnPath('/members?page=2')).toBe('/members?page=2')
  const refused = [
    '/\t/evil.test',
    '/\n/evil.test',
    '/\\evil.test',
    '//evil.test',
    '/.//evil.test',
    'https://evil.test',
    'members',
    '/a#b',
    '/a b',
    '/é',
    '/members\n',
    '/invitation?token=x',
    '',
    null,
    undefined,
  ]
  for (const value of refused) expect(returnPath(value)).toBe('/')
})

test('a return path has at most 2,000 characters', () => {
  const longest = `/${'a'.repeat(1999)}`
  expect(returnPath(longest)).toBe(longest)
  expect(returnPath(`${longest}a`)).toBe('/')
})
