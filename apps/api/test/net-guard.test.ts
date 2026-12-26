import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createSocket } from 'node:dgram'
import type { LookupAddress } from 'node:dns'
import { lookup as systemLookup } from 'node:dns/promises'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer, type RequestListener, type Server, type ServerResponse } from 'node:http'
import { createServer as createTlsServer } from 'node:https'
import net, { type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { afterEach, describe, expect, onTestFinished, test, vi } from 'vitest'
import { createDnsLookup, createGuardedFetch, isPublicAddress, type Lookup } from '../src/auth/sso/net-guard.ts'

const MIB = 1024 * 1024

/** A DNS that gives the same answers for every name. */
const answering =
  (...addresses: string[]): Lookup =>
  async () =>
    addresses.map((address): LookupAddress => ({ address, family: address.includes(':') ? 6 : 4 }))

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  onTestFinished(async () => {
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
  })
  return (server.address() as AddressInfo).port
}

/** Starts a server for the running test. `seen` lists the paths it was asked for. */
async function startServer(answer: RequestListener) {
  const seen: string[] = []
  const port = await listen(
    createServer((request, response) => {
      seen.push(request.url ?? '')
      answer(request, response)
    }),
  )
  return { origin: `http://127.0.0.1:${port}`, port, seen }
}

/** Starts a server that answers `/now` at once, and any other path when `finish` is called for it. */
async function startSlowServer() {
  const held = new Map<string, ServerResponse>()
  const server = await startServer((request, response) => {
    if (request.url === '/now') response.end('done')
    else held.set(request.url ?? '', response)
  })
  return { ...server, finish: (path: string) => held.get(path)?.end('done') }
}

const TYPE_A = 1
const TYPE_AAAA = 28

/**
 * Starts a DNS server for the running test. `answer` gives the data of the records of a query, or null to leave the
 * query without an answer. `queries` counts those that arrived.
 */
async function startDnsServer(answer: (type: number) => number[][] | null) {
  const server = { address: '', queries: 0 }
  const socket = createSocket('udp4', (query, client) => {
    server.queries += 1
    // The question starts after the 12 bytes of the header: a name that ends with a zero, a type and a class.
    const end = query.indexOf(0, 12) + 5
    const type = query.readUInt16BE(end - 4)
    const records = answer(type)
    if (records === null) return
    const header = Buffer.alloc(12)
    query.copy(header, 0, 0, 2)
    // An answer without error, to one question.
    header.writeUInt16BE(0x8180, 2)
    header.writeUInt16BE(1, 4)
    header.writeUInt16BE(records.length, 6)
    // Each record points to the name of the question, and lives 60 seconds.
    const body = records.map((data) => Buffer.from([0xc0, 12, 0, type, 0, 1, 0, 0, 0, 60, 0, data.length, ...data]))
    socket.send(Buffer.concat([header, query.subarray(12, end), ...body]), client.port, client.address)
  })
  await new Promise<void>((resolve) => socket.bind(0, '127.0.0.1', resolve))
  onTestFinished(() => new Promise<void>((resolve) => socket.close(() => resolve())))
  server.address = `127.0.0.1:${socket.address().port}`
  return server
}

function guardedFetch(options: { companyId?: string; privateOrigins?: string[]; lookup?: Lookup } = {}) {
  return createGuardedFetch({ companyId: randomUUID(), privateOrigins: [], lookup: answering('127.0.0.1'), ...options })
}

/** The error a request fails with, or the one that caused it. */
async function failureOf(request: Promise<Response>): Promise<Error> {
  const error = await request.then(
    () => new Error('The request did not fail'),
    (reason: Error) => reason,
  )
  return error.cause instanceof Error ? error.cause : error
}

const NOT_PUBLIC = 'The address of the server is not public'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('isPublicAddress', () => {
  // The first and the last address of each range, then its neighbours that are public.
  test.each([
    ['0/8', ['0.0.0.0', '0.255.255.255'], ['1.0.0.0']],
    ['10/8', ['10.0.0.0', '10.255.255.255'], ['9.255.255.255', '11.0.0.0']],
    ['100.64/10', ['100.64.0.0', '100.127.255.255'], ['100.63.255.255', '100.128.0.0']],
    ['127/8', ['127.0.0.0', '127.0.0.1', '127.255.255.255'], ['126.255.255.255', '128.0.0.0']],
    ['169.254/16', ['169.254.0.0', '169.254.169.254', '169.254.255.255'], ['169.253.255.255', '169.255.0.0']],
    ['172.16/12', ['172.16.0.0', '172.31.255.255'], ['172.15.255.255', '172.32.0.0']],
    ['192.0.0/24', ['192.0.0.0', '192.0.0.255'], ['191.255.255.255', '192.0.1.0']],
    ['192.0.2/24', ['192.0.2.0', '192.0.2.255'], ['192.0.1.255', '192.0.3.0']],
    ['192.88.99/24', ['192.88.99.0', '192.88.99.255'], ['192.88.98.255', '192.88.100.0']],
    ['192.168/16', ['192.168.0.0', '192.168.255.255'], ['192.167.255.255', '192.169.0.0']],
    ['198.18/15', ['198.18.0.0', '198.19.255.255'], ['198.17.255.255', '198.20.0.0']],
    ['198.51.100/24', ['198.51.100.0', '198.51.100.255'], ['198.51.99.255', '198.51.101.0']],
    ['203.0.113/24', ['203.0.113.0', '203.0.113.255'], ['203.0.112.255', '203.0.114.0']],
    ['224/4 and 240/4', ['224.0.0.0', '239.255.255.255', '240.0.0.0', '255.255.255.255'], ['223.255.255.255']],
    [':: and ::1', ['::', '::1', '0:0:0:0:0:0:0:1'], []],
    ['64:ff9b::/96', ['64:ff9b::', '64:ff9b::8.8.8.8', '64:ff9b::ffff:ffff'], ['64:ff9b::1:0:0']],
    ['64:ff9b:1::/48', ['64:ff9b:1::', '64:ff9b:1:ffff:ffff:ffff:ffff:ffff'], ['64:ff9b:2::']],
    ['100::/64', ['100::', '100::ffff:ffff:ffff:ffff'], ['100:0:0:1::']],
    ['2001::/23', ['2001::', '2001:1ff:ffff:ffff:ffff:ffff:ffff:ffff'], ['2001:200::']],
    ['2001:db8::/32', ['2001:db8::', '2001:db8:ffff:ffff:ffff:ffff:ffff:ffff'], ['2001:db7::', '2001:db9::']],
    ['2002::/16', ['2002::', '2002:ffff:ffff:ffff:ffff:ffff:ffff:ffff'], ['2003::']],
    ['fc00::/7', ['fc00::', 'fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff'], []],
    ['fe80::/10', ['fe80::', 'FE80::1', 'fe80::1%lo0', 'febf:ffff:ffff:ffff:ffff:ffff:ffff:ffff'], []],
    ['ff00::/8', ['ff00::', 'ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff'], []],
    [
      'IPv4 written as IPv6',
      ['::ffff:10.0.0.1', '::ffff:a00:1', '::ffff:127.0.0.1', '::FFFF:A9FE:A9FE', '0:0:0:0:0:ffff:c0a8:1'],
      ['::ffff:93.184.216.34', '::ffff:5db8:d822'],
    ],
    ['no address', ['', 'localhost', '10.0.0', '[::1]', '93.184.216.34:80', '93.184.216.34/32'], []],
    ['public addresses', [], ['93.184.216.34', '8.8.8.8', '2606:4700:4700::1111', '2a00:1450:4001:81b::200e']],
  ])('%s', (_range, refused, accepted) => {
    expect(refused.filter(isPublicAddress)).toEqual([])
    expect(accepted.filter((address) => !isPublicAddress(address))).toEqual([])
  })
})

describe('addresses', () => {
  test.each([
    ['http://127.0.0.1', NOT_PUBLIC],
    ['http://[::1]', NOT_PUBLIC],
    ['http://[::ffff:10.0.0.1]', NOT_PUBLIC],
    ['http://169.254.169.254', NOT_PUBLIC],
    ['http://2130706433', NOT_PUBLIC],
    ['file:///etc/passwd', 'Only http and https requests are allowed'],
    ['data:text/plain,hello', 'Only http and https requests are allowed'],
  ])('refuses %s before any connection', async (url, message) => {
    const connect = vi.spyOn(net, 'connect')
    const lookup = vi.fn(answering('93.184.216.34'))
    expect((await failureOf(guardedFetch({ lookup })(url))).message).toBe(message)
    expect(lookup).not.toHaveBeenCalled()
    expect(connect).not.toHaveBeenCalled()
  })

  test.each([
    ['a public address, then a private one', ['93.184.216.34', '127.0.0.1']],
    ['a private address, then a public one', ['127.0.0.1', '93.184.216.34']],
    ['a private address written as IPv6', ['::ffff:127.0.0.1']],
  ])('refuses a name that has %s', async (_name, addresses) => {
    const server = await startServer((_request, response) => response.end())
    const guarded = guardedFetch({ lookup: answering(...addresses) })
    expect((await failureOf(guarded(`http://idp.example:${server.port}/`))).message).toBe(NOT_PUBLIC)
    expect(server.seen).toEqual([])
  })

  test('fails when a name has no address, or cannot be resolved', async () => {
    expect((await failureOf(guardedFetch({ lookup: answering() })('http://idp.example'))).message).toBe(
      'The name of the server has no address',
    )
    const lookup = async () => {
      throw new Error('ENOTFOUND')
    }
    expect((await failureOf(guardedFetch({ lookup })('http://idp.example'))).message).toBe('ENOTFOUND')
  })

  test('connects a name to the addresses that were checked, resolved once', async () => {
    const server = await startServer((_request, response) => response.end('reached'))
    const lookup = vi.fn(answering('93.184.216.34', '2606:4700:4700::1111'))
    // The socket is given the addresses of the guard. The test then leads it to the local server instead.
    let given: unknown
    const connect = net.connect as (options: net.TcpNetConnectOpts) => net.Socket
    vi.spyOn(net, 'connect').mockImplementation(((options: net.TcpNetConnectOpts) =>
      connect({
        ...options,
        lookup: (hostname, wanted, callback) =>
          options.lookup?.(hostname, wanted, (error, addresses) => {
            given = addresses
            callback(error, [{ address: '127.0.0.1', family: 4 }])
          }),
      })) as typeof net.connect)

    const response = await guardedFetch({ lookup })(`http://idp.example:${server.port}/keys`)
    expect(await response.text()).toBe('reached')
    expect(given).toEqual([
      { address: '93.184.216.34', family: 4 },
      { address: '2606:4700:4700::1111', family: 6 },
    ])
    expect(lookup.mock.calls).toEqual([['idp.example', expect.any(AbortSignal)]])
  })

  test('reaches a listed private origin, and no other origin of the same machine', async () => {
    const listed = await startServer((_request, response) => response.end('listed'))
    const other = await startServer((_request, response) => response.end('other'))
    const guarded = guardedFetch({ privateOrigins: [listed.origin.replace('http://', 'HTTP://')] })
    expect(await (await guarded(`${listed.origin}/keys`)).text()).toBe('listed')
    expect((await failureOf(guarded(`${other.origin}/keys`))).message).toBe(NOT_PUBLIC)
    expect([listed.seen, other.seen]).toEqual([['/keys'], []])
  })

  test('refuses the self-signed certificate of a listed origin', async () => {
    // The key and the certificate are made here, so that no key is in the repository.
    const folder = mkdtempSync(join(tmpdir(), 'reimbear-certificate-'))
    onTestFinished(() => rmSync(folder, { recursive: true }))
    const [keyFile, certificateFile] = [join(folder, 'key.pem'), join(folder, 'certificate.pem')]
    execFileSync(
      'openssl',
      [
        ...['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=127.0.0.1'],
        ...['-addext', 'subjectAltName=IP:127.0.0.1', '-keyout', keyFile, '-out', certificateFile],
      ],
      { stdio: 'ignore' },
    )
    const [key, cert] = [readFileSync(keyFile), readFileSync(certificateFile)]
    let requests = 0
    const port = await listen(
      createTlsServer({ key, cert }, (_request, response) => {
        requests += 1
        response.end()
      }),
    )
    const origin = `https://127.0.0.1:${port}`
    expect(await failureOf(guardedFetch({ privateOrigins: [origin] })(origin))).toMatchObject({
      code: 'DEPTH_ZERO_SELF_SIGNED_CERT',
    })
    expect(requests).toBe(0)
  })
})

describe('createDnsLookup', () => {
  const IPV6 = [0x26, 0x06, 0x47, 0, 0x47, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x11, 0x11]

  test('gives the addresses of both kinds', async () => {
    const dns = await startDnsServer((type) =>
      type === TYPE_A
        ? [
            [93, 184, 216, 34],
            [8, 8, 8, 8],
          ]
        : [IPV6],
    )
    expect(await createDnsLookup([dns.address])('idp.example', new AbortController().signal)).toEqual([
      { address: '93.184.216.34', family: 4 },
      { address: '8.8.8.8', family: 4 },
      { address: '2606:4700:4700::1111', family: 6 },
    ])
  })

  test('accepts a name that has addresses of one kind, and refuses one that has none', async () => {
    const { signal } = new AbortController()
    const ipv4 = await startDnsServer((type) => (type === TYPE_A ? [[8, 8, 8, 8]] : []))
    expect(await createDnsLookup([ipv4.address])('idp.example', signal)).toEqual([{ address: '8.8.8.8', family: 4 }])
    const ipv6 = await startDnsServer((type) => (type === TYPE_AAAA ? [IPV6] : []))
    expect(await createDnsLookup([ipv6.address])('idp.example', signal)).toEqual([
      { address: '2606:4700:4700::1111', family: 6 },
    ])
    const none = await startDnsServer(() => [])
    await expect(createDnsLookup([none.address])('idp.example', signal)).rejects.toMatchObject({ code: 'ENODATA' })
  })

  test('a private address that the DNS gives is refused by the guard', async () => {
    const dns = await startDnsServer((type) => (type === TYPE_A ? [[127, 0, 0, 1]] : []))
    const guarded = guardedFetch({ lookup: createDnsLookup([dns.address]) })
    expect((await failureOf(guarded('http://idp.example'))).message).toBe(NOT_PUBLIC)
  })

  test('stops when it is given up, and leaves the lookups of the system free meanwhile', async () => {
    const dns = await startDnsServer(() => null)
    const lookup = createDnsLookup([dns.address])
    const caller = new AbortController()
    // More than the threads that the process has for its own lookups.
    const pending = Array.from({ length: 8 }, (_, index) => lookup(`idp${index}.example`, caller.signal))
    const ended = Promise.allSettled(pending)
    await vi.waitFor(() => expect(dns.queries).toBeGreaterThanOrEqual(16))

    let start = performance.now()
    await systemLookup('localhost')
    expect(performance.now() - start).toBeLessThan(1000)

    start = performance.now()
    const reason = new Error('No longer needed')
    caller.abort(reason)
    expect(await ended).toEqual(Array(8).fill({ status: 'rejected', reason }))
    expect(performance.now() - start).toBeLessThan(1000)
    await expect(lookup('idp.example', caller.signal)).rejects.toBe(reason)
  })
})

describe('exchanges', () => {
  test('sends the method, the headers and the body, and returns the answer', async () => {
    const received: unknown[] = []
    const server = await startServer(async (request, response) => {
      const body = (await request.toArray()).join('')
      received.push([request.method, request.headers['content-type'], request.headers.authorization, body])
      response.writeHead(400, { 'content-type': 'application/json' }).end('{"error":"invalid_grant"}')
    })
    const guarded = guardedFetch({ privateOrigins: [server.origin] })
    const init = { method: 'POST', headers: { authorization: 'Basic abc' }, body: new URLSearchParams({ code: 'one' }) }
    for (const response of [
      await guarded(`${server.origin}/token`, init),
      await guarded(new Request(`${server.origin}/token`, init)),
    ]) {
      expect(response).toBeInstanceOf(Response)
      expect([response.status, response.headers.get('content-type')]).toEqual([400, 'application/json'])
      expect(await response.json()).toEqual({ error: 'invalid_grant' })
    }
    const sent = ['POST', 'application/x-www-form-urlencoded;charset=UTF-8', 'Basic abc', 'code=one']
    expect(received).toEqual([sent, sent])
  })

  test('returns an answer that has no body', async () => {
    const server = await startServer((_request, response) => response.writeHead(204).end())
    const response = await guardedFetch({ privateOrigins: [server.origin] })(server.origin)
    expect([response.status, response.body]).toEqual([204, null])
  })

  test('does not follow a redirect, even when asked to', async () => {
    const server = await startServer((_request, response) => response.writeHead(302, { location: '/other' }).end())
    const guarded = guardedFetch({ privateOrigins: [server.origin] })
    const response = await guarded(`${server.origin}/first`, { redirect: 'follow' })
    expect([response.status, response.headers.get('location')]).toEqual([302, '/other'])
    expect(server.seen).toEqual(['/first'])
  })

  test('accepts a body of 1 MiB, and cuts a longer one', async () => {
    let sent = 0
    let closed = false
    const server = await startServer((request, response) => {
      if (request.url === '/limit') return response.end(Buffer.alloc(MIB))
      if (request.url === '/over') return response.end(Buffer.alloc(MIB + 1))
      if (request.url === '/compressed') {
        return response.writeHead(200, { 'content-encoding': 'gzip' }).end(gzipSync(Buffer.alloc(8 * MIB)))
      }
      const send = () => {
        while (!closed) {
          sent += 64 * 1024
          if (!response.write(Buffer.alloc(64 * 1024))) return response.once('drain', send)
        }
      }
      response.on('close', () => {
        closed = true
      })
      send()
    })
    const guarded = guardedFetch({ privateOrigins: [server.origin] })
    expect((await (await guarded(`${server.origin}/limit`)).arrayBuffer()).byteLength).toBe(MIB)
    for (const path of ['/over', '/compressed', '/endless']) {
      expect((await failureOf(guarded(server.origin + path))).message).toBe('The answer is longer than 1 MiB')
    }
    await vi.waitFor(() => expect(closed).toBe(true))
    // What was sent beyond the limit was on its way, in the buffers of the two sockets.
    expect(sent).toBeLessThan(32 * MIB)
  })

  test('stops when the caller aborts', async () => {
    const server = await startSlowServer()
    const caller = new AbortController()
    const request = guardedFetch({ privateOrigins: [server.origin] })(`${server.origin}/slow`, {
      signal: caller.signal,
    })
    await vi.waitFor(() => expect(server.seen).toEqual(['/slow']))
    caller.abort(new Error('No longer needed'))
    expect((await failureOf(request)).message).toBe('No longer needed')
  })
})

describe('turns', () => {
  test('a slow provider holds up its own company only', async () => {
    const server = await startSlowServer()
    const privateOrigins = [server.origin]
    const companyId = randomUUID()
    // Each request of a sign-in may have its own guarded fetch: the count is the company's.
    const ofA = (path: string) => guardedFetch({ companyId, privateOrigins })(server.origin + path)
    const slow = ['/1', '/2', '/3', '/4'].map(ofA)
    await vi.waitFor(() => expect(server.seen).toHaveLength(4))
    const fifth = ofA('/5')

    expect(await (await guardedFetch({ privateOrigins })(`${server.origin}/now`)).text()).toBe('done')
    expect(server.seen.toSorted()).toEqual(['/1', '/2', '/3', '/4', '/now'])

    server.finish('/2')
    await vi.waitFor(() => expect(server.seen).toContain('/5'))
    for (const path of ['/1', '/3', '/4', '/5']) server.finish(path)
    const answers = await Promise.all([...slow, fifth])
    expect(answers.map((response) => response.status)).toEqual([200, 200, 200, 200, 200])
  })

  test('the whole server runs 32 exchanges at once', async () => {
    const server = await startSlowServer()
    const privateOrigins = [server.origin]
    const paths = Array.from({ length: 32 }, (_, index) => `/${index}`)
    const companies = Array.from({ length: 8 }, () => guardedFetch({ companyId: randomUUID(), privateOrigins }))
    const running = paths.map((path, index) => companies[index % 8]?.(server.origin + path))
    await vi.waitFor(() => expect(server.seen).toHaveLength(32))

    const next = guardedFetch({ privateOrigins })(`${server.origin}/now`)
    // Long enough for a request to reach a server of the same machine.
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(server.seen).not.toContain('/now')

    server.finish('/0')
    expect(await (await next).text()).toBe('done')
    for (const path of paths) server.finish(path)
    await Promise.all(running)
  })

  test('a request that fails, or that is given up while it waits, gives its turn back', async () => {
    const server = await startSlowServer()
    const guarded = guardedFetch({ privateOrigins: [server.origin] })
    for (let count = 0; count < 5; count += 1) {
      expect((await failureOf(guarded('http://idp.example'))).message).toBe(NOT_PUBLIC)
    }
    const slow = ['/1', '/2', '/3', '/4'].map((path) => guarded(server.origin + path))
    await vi.waitFor(() => expect(server.seen).toHaveLength(4))
    const caller = new AbortController()
    const givenUp = guarded(`${server.origin}/given-up`, { signal: caller.signal })
    const next = guarded(`${server.origin}/now`)
    caller.abort(new Error('No longer needed'))
    expect((await failureOf(givenUp)).message).toBe('No longer needed')
    const tooLate = guarded(`${server.origin}/given-up`, { signal: caller.signal })
    expect((await failureOf(tooLate)).message).toBe('No longer needed')

    server.finish('/1')
    expect(await (await next).text()).toBe('done')
    for (const path of ['/2', '/3', '/4']) server.finish(path)
    await Promise.all(slow)
    expect(server.seen).not.toContain('/given-up')
  })
})

describe('turns of name lookups', () => {
  test('the pending lookups of a company never exceed its turns, even when they outlive their requests', async () => {
    const ends: (() => void)[] = []
    let pending = 0
    let most = 0
    // It does not listen to its signal, so its lookups go on after the requests are given up.
    const lookup: Lookup = () => {
      pending += 1
      most = Math.max(most, pending)
      return new Promise((_resolve, reject) => {
        ends.push(() => {
          pending -= 1
          reject(new Error('ENOTFOUND'))
        })
      })
    }
    const guarded = guardedFetch({ lookup })
    for (let round = 0; round < 5; round += 1) {
      const caller = new AbortController()
      const requests = Array.from({ length: 4 }, () => guarded('http://idp.example', { signal: caller.signal }))
      const failures = Promise.all(requests.map(failureOf))
      if (round === 0) await vi.waitFor(() => expect(pending).toBe(4))
      else await new Promise((resolve) => setTimeout(resolve, 50))
      caller.abort(new Error('No longer needed'))
      expect((await failures).map((error) => error.message)).toEqual(Array(4).fill('No longer needed'))
    }
    expect([pending, most]).toEqual([4, 4])

    // A lookup that ends gives its turn to the next request.
    const next = failureOf(guarded('http://idp.example'))
    ends.shift()?.()
    await vi.waitFor(() => expect(ends).toHaveLength(4))
    expect([pending, most]).toEqual([4, 4])
    for (const end of ends) end()
    expect((await next).message).toBe('ENOTFOUND')
  })
})

// These wait for the real limit, so they run together. Each has its own company.
describe.concurrent('the limit of 10 seconds', () => {
  /** Expects a request made now to fail for lack of time, 10 seconds from now. */
  async function expectTimeout(makeRequest: () => Promise<Response>) {
    const start = performance.now()
    expect((await failureOf(makeRequest())).name).toBe('TimeoutError')
    const elapsed = performance.now() - start
    expect(elapsed).toBeGreaterThan(9_900)
    expect(elapsed).toBeLessThan(13_000)
  }

  test('covers a body that arrives one byte a second', async () => {
    const server = await startServer((_request, response) => {
      response.write('.')
      const timer = setInterval(() => response.write('.'), 1000)
      response.on('close', () => clearInterval(timer))
    })
    await expectTimeout(() => guardedFetch({ privateOrigins: [server.origin] })(server.origin))
  })

  test('covers a name that is never resolved', async () => {
    await expectTimeout(() => guardedFetch({ lookup: () => new Promise(() => {}) })('http://idp.example'))
  })

  test('covers the wait for a turn', async () => {
    const server = await startSlowServer()
    const guarded = guardedFetch({ privateOrigins: [server.origin] })
    const slow = ['/1', '/2', '/3', '/4'].map((path) => failureOf(guarded(server.origin + path)))
    await expectTimeout(() => guarded(`${server.origin}/5`))
    expect((await Promise.all(slow)).map((error) => error.name)).toEqual(Array(4).fill('TimeoutError'))
  })
})
