import { isIP } from 'node:net'
import { describe, expect, test } from 'vitest'
import { readSmtpUrl } from '../src/jobs/smtp-url.ts'

describe('the name localhost', () => {
  test.each([
    'smtp://localhost:25',
    'smtp://LOCALHOST',
    'smtp://mailer:smtp-password@localhost',
    'smtp://mailer:smtp-password@localhost?ignoreTLS=true',
    'smtps://mailer:smtp-password@localhost',
  ])('is never left for the network to resolve in %s', (url) => {
    expect(readSmtpUrl(url)).toMatchObject({ host: '127.0.0.1', servername: 'localhost' })
  })
})

test.each([
  ['smtp://127.0.0.1:25', '127.0.0.1'],
  ['smtp://127.8.9.10', '127.8.9.10'],
  ['smtp://[::1]:25', '::1'],
])('%s is reached at the address it gives', (url, host) => {
  const server = readSmtpUrl(url)
  expect(server).toMatchObject({ host, requireTLS: false })
  expect(server).not.toHaveProperty('servername')
})

test.each(['mail.internal', 'localhost.example', 'localhost.'])('%s must be encrypted, being a name', (name) => {
  const server = readSmtpUrl(`smtp://mailer:smtp-password@${name}`)
  expect(isIP(server.host)).toBe(0)
  expect(server).toMatchObject({ host: name, requireTLS: true })
  expect(server).not.toHaveProperty('servername')
})
