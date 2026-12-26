import { expect, test } from 'vitest'
import { isLoopbackHost } from '../src/loopback.ts'

test.each(['localhost', 'LOCALHOST', '127.0.0.1', '127.8.9.10', '::1', '[::1]'])('%s is this machine', (host) => {
  expect(isLoopbackHost(host)).toBe(true)
})

test.each([
  '',
  'reimbear.example',
  'localhost.example',
  '127.0.0.1.example',
  '127.example',
  '128.0.0.1',
  '0.0.0.0',
  '10.0.0.1',
  '[::]',
  '[fd00::1]',
])('%j may be another machine', (host) => {
  expect(isLoopbackHost(host)).toBe(false)
})
