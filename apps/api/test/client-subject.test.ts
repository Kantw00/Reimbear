import { expect, test } from 'vitest'
import { clientSubject } from '../src/auth/rate-limit.ts'

test('an IPv4 client is counted by its address, however the listener reports it', () => {
  expect(clientSubject('203.0.113.9')).toBe('203.0.113.9')
  for (const mapped of ['::ffff:203.0.113.9', '::FFFF:203.0.113.9', '::ffff:cb00:7109', '0:0:0:0:0:ffff:203.0.113.9']) {
    expect(clientSubject(mapped), mapped).toBe('203.0.113.9')
  }
})

test('IPv6 clients are counted by their first 64 bits', () => {
  const subject = clientSubject('2001:db8:1:2::1')
  for (const same of ['2001:db8:1:2:3:4:5:6', '2001:0DB8:0001:0002::', '2001:db8:1:2::203.0.113.9']) {
    expect(clientSubject(same), same).toBe(subject)
  }
  expect(clientSubject('2001:db8:1:3::1')).not.toBe(subject)
  expect(clientSubject('2001:db8::1:2:0:0:1')).not.toBe(subject)
  expect(clientSubject('fe80::1%eth0')).toBe(clientSubject('fe80::2'))
  expect(clientSubject('::1')).toBe(clientSubject('::2'))
})
