import { once } from 'node:events'
import { type AddressInfo, createServer, isIP, type Server, type Socket } from 'node:net'
import { getCACertificates, setDefaultCACertificates, TLSSocket } from 'node:tls'
import { generate } from 'selfsigned'
import { afterAll, afterEach, beforeAll, describe, expect, onTestFinished, test } from 'vitest'
import { createMailer, type EmailMessage, type Locale } from '../src/jobs/email.ts'
import { renderEmail } from '../src/jobs/render.ts'
import { type Mailbox, mailboxAt, startMailpit } from './support/mailpit.ts'
import { valid } from './valid-env.ts'

const message: EmailMessage = {
  to: 'x@example.com',
  locale: 'en',
  template: 'invitation',
  data: {
    companyName: 'Müller & Söhne AG',
    inviterName: 'Chloé',
    link: 'https://reimbear.example/invitation#token',
  },
}

let mailpit: Awaited<ReturnType<typeof startMailpit>>
let mailbox: Mailbox

beforeAll(async () => {
  mailpit = await startMailpit()
  mailbox = mailboxAt(mailpit.apiUrl)
})

afterAll(async () => {
  await mailpit?.stop()
})

const servers: { server: Server; sockets: Set<Socket> }[] = []

/** Starts a server on this machine that answers each connection with `onConnection`, and gives its SMTP URL. */
async function listen(onConnection: (socket: Socket) => void): Promise<string> {
  const sockets = new Set<Socket>()
  const server = createServer((socket) => {
    sockets.add(socket)
    // The mailer hangs up as soon as it gives up.
    socket.on('error', () => {})
    onConnection(socket)
  })
  servers.push({ server, sockets })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return `smtp://127.0.0.1:${(server.address() as AddressInfo).port}`
}

async function closeServers(): Promise<void> {
  for (const { server, sockets } of servers.splice(0)) {
    for (const socket of sockets) socket.destroy()
    server.close()
    await once(server, 'close')
  }
}

/** The one message that Mailpit holds for an address, with its sender and both of its bodies. */
async function received(to: string) {
  const search = await fetch(`${mailpit.apiUrl}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`)
  const { messages } = (await search.json()) as { messages: { ID: string }[] }
  expect(messages).toHaveLength(1)
  const response = await fetch(`${mailpit.apiUrl}/api/v1/message/${messages[0]?.ID}`)
  const body = (await response.json()) as {
    From: { Name: string; Address: string }
    To: { Address: string }[]
    Subject: string
    Text: string
    HTML: string
  }
  const lines = (text: string) => text.replaceAll('\r\n', '\n').trim()
  return { ...body, Text: lines(body.Text), HTML: lines(body.HTML) }
}

test.each<Locale>(['en', 'fr', 'de', 'it'])('an email in the language %s arrives as it was written', async (locale) => {
  const sent = { ...message, locale, to: `${locale}@example.com` }
  const mailer = createMailer(mailpit.smtpUrl, valid.MAIL_FROM)
  await mailer.send(sent)
  mailer.close()

  const { subject, text, html } = renderEmail(sent)
  expect(await received(sent.to)).toMatchObject({
    From: { Name: 'Reimbear', Address: 'expenses@reimbear.example' },
    To: [{ Address: sent.to }],
    Subject: subject,
    Text: text,
    HTML: html,
  })
})

test('a mailbox tells apart addresses that end alike, and can be emptied', async () => {
  const mailer = createMailer(mailpit.smtpUrl, valid.MAIL_FROM)
  await mailer.send({ ...message, to: 'ada@example.com' })
  await mailer.send({ ...message, to: 'canada@example.com', locale: 'fr' })
  mailer.close()

  expect(await mailbox.count('ada@example.com')).toBe(1)
  expect(await mailbox.subjectsFor('ada@example.com')).toEqual([renderEmail(message).subject])
  expect(await mailbox.latestTextFor('ada@example.com')).toBe(renderEmail(message).text)
  await mailbox.clear()
  expect(await mailbox.count('ada@example.com')).toBe(0)
  await expect(mailbox.latestTextFor('ada@example.com')).rejects.toThrow('No email for ada@example.com')
})

/**
 * Answers as a mail server that accepts everything, and gives the lines that clients sent. `extensions` is what it
 * says it can do. With a certificate it accepts STARTTLS, and the lines read after that are marked as encrypted.
 */
async function acceptingServer(extensions: string[], certificate?: { key: string; cert: string }) {
  const received: string[] = []
  const talk = (socket: Socket, mark: string) => {
    let readingContent = false
    let rest = ''
    socket.on('error', () => {})
    socket.on('data', (data) => {
      const lines = (rest + data.toString()).split('\r\n')
      rest = lines.pop() ?? ''
      for (const line of lines) {
        received.push(mark + line)
        const command = line.slice(0, 4).toUpperCase()
        if (readingContent) {
          if (line !== '.') continue
          readingContent = false
          socket.write('250 OK\r\n')
        } else if (command === 'EHLO') {
          const offered = mark === '' ? extensions : extensions.filter((extension) => extension !== 'STARTTLS')
          const answer = ['mail.example', ...offered]
          socket.write(answer.map((text, i) => `250${i === answer.length - 1 ? ' ' : '-'}${text}\r\n`).join(''))
        } else if (command === 'STAR' && certificate) {
          socket.removeAllListeners('data')
          socket.write('220 Go ahead\r\n', () => {
            talk(new TLSSocket(socket, { isServer: true, ...certificate }), 'encrypted ')
          })
        } else if (command === 'STAR') {
          socket.write('502 Not implemented\r\n')
        } else if (command === 'AUTH') {
          socket.write('235 Welcome\r\n')
        } else if (command === 'DATA') {
          readingContent = true
          socket.write('354 Go ahead\r\n')
        } else {
          socket.write('250 OK\r\n')
        }
      }
    })
  }
  const url = await listen((socket) => {
    socket.write('220 mail.example ready\r\n')
    talk(socket, '')
  })
  return { port: new URL(url).port, received }
}

async function selfSigned(host: string): Promise<{ key: string; cert: string }> {
  const { private: key, cert } = await generate([{ name: 'commonName', value: host }], {
    extensions: [{ name: 'subjectAltName', altNames: [isIP(host) ? { type: 7, ip: host } : { type: 2, value: host }] }],
  })
  return { key, cert }
}

/** The address "any" leads to this machine and is not a loopback address, so the mailer trusts it no more than others. */
const NOT_LOOPBACK = '0.0.0.0'

describe('the connection to the mail server', () => {
  afterEach(closeServers)

  test.each([
    ['does not mention encryption', ['AUTH PLAIN LOGIN']],
    ['offers encryption and then refuses it', ['STARTTLS', 'AUTH PLAIN LOGIN']],
  ])('is given up when the server %s, before anything is told to it', async (_case, extensions) => {
    const { port, received } = await acceptingServer(extensions)
    const mailer = createMailer(`smtp://mailer:smtp-password@${NOT_LOOPBACK}:${port}`, valid.MAIL_FROM)
    await expect(mailer.send(message)).rejects.toMatchObject({ code: 'ETLS' })
    mailer.close()
    expect(received.map((line) => line.split(' ')[0])).toEqual(['EHLO', 'STARTTLS'])
  })

  test('is given up when nobody trusted vouches for the certificate of the server', async () => {
    const { port, received } = await acceptingServer(['STARTTLS', 'AUTH PLAIN'], await selfSigned(NOT_LOOPBACK))
    const mailer = createMailer(`smtp://mailer:smtp-password@${NOT_LOOPBACK}:${port}`, valid.MAIL_FROM)
    await expect(mailer.send(message)).rejects.toMatchObject({ code: 'ESOCKET' })
    mailer.close()
    expect(received.map((line) => line.split(' ')[0])).toEqual(['EHLO', 'STARTTLS'])
  })

  test.each([
    NOT_LOOPBACK,
    // Reached at its address, and still known by its name in the certificate.
    'localhost',
  ])('to %s is encrypted before the password, the addresses and the content are sent', async (host) => {
    const certificate = await selfSigned(host)
    const trusted = getCACertificates('default')
    onTestFinished(() => setDefaultCACertificates(trusted))
    setDefaultCACertificates([...trusted, certificate.cert])

    const { port, received } = await acceptingServer(['STARTTLS', 'AUTH PLAIN'], certificate)
    const mailer = createMailer(`smtp://mailer:smtp%40password@${host}:${port}`, valid.MAIL_FROM)
    await mailer.send(message)
    mailer.close()
    expect(received.slice(0, 2).map((line) => line.split(' ')[0])).toEqual(['EHLO', 'STARTTLS'])
    expect(received.slice(2).every((line) => line.startsWith('encrypted '))).toBe(true)
    const credentials = Buffer.from('\0mailer\0smtp@password').toString('base64')
    expect(received).toContain(`encrypted AUTH PLAIN ${credentials}`)
    expect(received).toContain('encrypted RCPT TO:<x@example.com>')
  })

  test.each([
    ['the server is on this machine', '127.0.0.1', ''],
    ['the operator says that the network is trusted', NOT_LOOPBACK, '?ignoreTLS=true'],
  ])('may be in clear when %s', async (_case, host, parameters) => {
    const { port, received } = await acceptingServer([])
    const mailer = createMailer(`smtp://${host}:${port}${parameters}`, valid.MAIL_FROM)
    await mailer.send(message)
    mailer.close()
    expect(received).toContain('RCPT TO:<x@example.com>')
    expect(received).not.toContain('STARTTLS')
  })

  test('is never opened with a URL that the configuration refuses', () => {
    const url = 'smtp://mailer:smtp-password@mail.internal?ignoreTLS=true'
    expect(() => createMailer(url, valid.MAIL_FROM)).toThrow('SMTP_URL sends a password without encryption')
  })
})

describe('the recipient', () => {
  afterEach(closeServers)

  test.each([
    'a@example.com, b@example.org',
    'a@example.com,b@example.org',
    'a@example.com;b@example.org',
    'g: a@example.com;',
    'A <a@example.com>',
    '<a@example.com>',
    'a@example.com b@example.org',
    'a@example.com\r\nRCPT TO:<b@example.org>',
    ' a@example.com',
    '"a, b"@example.com',
    'a@b@example.com',
    'a',
    '',
  ])('%j is refused, and nothing reaches the server', async (to) => {
    let connections = 0
    const url = await listen(() => connections++)
    const mailer = createMailer(url, valid.MAIL_FROM)
    const refusal = await mailer.send({ ...message, to }).catch((error: unknown) => error)
    mailer.close()
    expect(refusal).toMatchObject({ code: 'INVALID_RECIPIENT', message: 'The recipient is not one email address' })
    expect(connections).toBe(0)
  })

  test.each(["o'neil+reimbear@example.com", 'zoë@example.com', 'x@bücher.example'])('%s is written to', async (to) => {
    const { port, received } = await acceptingServer(['SMTPUTF8'])
    const mailer = createMailer(`smtp://127.0.0.1:${port}`, valid.MAIL_FROM)
    await mailer.send({ ...message, to })
    mailer.close()
    const recipients = received.filter((line) => line.startsWith('RCPT'))
    expect(recipients).toEqual([`RCPT TO:<${to.replace('bücher', 'xn--bcher-kva')}>`])
  })
})

describe('a mail server that fails', () => {
  afterEach(closeServers)

  test('refuses the recipient: the sending fails and no content is sent', async () => {
    const commands: string[] = []
    const url = await listen((socket) => {
      socket.write('220 mail.example ready\r\n')
      socket.on('data', (data) => {
        const command = data.toString().slice(0, 4).toUpperCase()
        commands.push(command)
        socket.write(command === 'RCPT' ? '550 No such mailbox\r\n' : '250 OK\r\n')
      })
    })
    const mailer = createMailer(url, valid.MAIL_FROM)
    await expect(mailer.send(message)).rejects.toMatchObject({ code: 'EENVELOPE', responseCode: 550 })
    mailer.close()
    expect(commands).toContain('RCPT')
    expect(commands).not.toContain('DATA')
  })

  test('is down: the sending fails', async () => {
    const url = await listen(() => {})
    await closeServers()
    const mailer = createMailer(url, valid.MAIL_FROM)
    await expect(mailer.send(message)).rejects.toMatchObject({ code: 'ESOCKET' })
    mailer.close()
  })
})

describe('a mail server that is slow without ever going silent', () => {
  afterEach(closeServers)

  test.each([
    ['greets', '220-one moment\r\n', () => false],
    ['answers the content', '250-one moment\r\n', (received: string) => received.endsWith('\r\n.\r\n')],
  ])('while it %s: the sending ends in time and hangs up', async (_case, line, isStalling) => {
    const stalled = Promise.withResolvers<Socket>()
    const url = await listen((socket) => {
      let received = ''
      const stall = () => {
        const timer = setInterval(() => socket.write(line), 50)
        socket.on('close', () => clearInterval(timer))
        stalled.resolve(socket)
      }
      if (line.startsWith('220')) return stall()
      socket.write('220 mail.example ready\r\n')
      socket.on('data', (data) => {
        received += data.toString()
        if (isStalling(received)) stall()
        else if (received.endsWith('DATA\r\n')) socket.write('354 Go ahead\r\n')
        else if (!received.includes('DATA\r\n')) socket.write('250 OK\r\n')
      })
    })
    const mailer = createMailer(url, valid.MAIL_FROM, { sendingLimitMs: 500 })
    const start = performance.now()
    await expect(mailer.send(message)).rejects.toMatchObject({ code: 'EABORT' })
    expect(performance.now() - start).toBeLessThan(5_000)
    const socket = await stalled.promise
    if (!socket.closed) await once(socket, 'close')
    mailer.close()
  })
})

// The time limits are the real ones, so the two servers are waited for together.
describe('a mail server that never answers', () => {
  afterAll(closeServers)

  test.concurrent.each([
    ['says nothing at all', ''],
    ['greets and then says nothing', '220 mail.example ready\r\n'],
  ])('%s: the sending fails after 30 seconds', { timeout: 45_000 }, async (_case, greeting) => {
    const url = await listen((socket) => {
      // Reading what arrives, so that the connection stays open and healthy.
      socket.resume()
      socket.write(greeting)
    })
    const mailer = createMailer(url, valid.MAIL_FROM)
    const start = performance.now()
    await expect(mailer.send(message)).rejects.toMatchObject({ code: 'ETIMEDOUT' })
    mailer.close()
    const seconds = (performance.now() - start) / 1000
    expect(seconds).toBeGreaterThan(29)
    expect(seconds).toBeLessThan(40)
  })
})
