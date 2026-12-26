import type { LookupAddress } from 'node:dns'
import { Resolver } from 'node:dns/promises'
import { BlockList, isIP, type LookupFunction } from 'node:net'
import { Agent, fetch as undiciFetch } from 'undici'

/**
 * Finds every address of a name, and settles soon after `signal` is aborted. `createDnsLookup` makes one. Never wrap
 * `lookup` of `node:dns`: it runs on the few threads that the whole process shares and cannot be cancelled, so the
 * names of one company, on servers that do not answer, would block the lookups of all the others.
 */
export type Lookup = (hostname: string, signal: AbortSignal) => Promise<LookupAddress[]>

const EXCHANGE_MS = 10_000
const BODY_MAX_BYTES = 1024 * 1024
const COMPANY_EXCHANGES = 4
const SERVER_EXCHANGES = 32
const DNS_TIMEOUT_MS = 2_000
const DNS_TRIES = 2

/** Addresses that lead to this machine, to a private network, or to no single host of the public internet. */
const notPublic = new BlockList()
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  notPublic.addSubnet(network, prefix, 'ipv4')
}
for (const [network, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['64:ff9b::', 96],
  ['64:ff9b:1::', 48],
  ['100::', 64],
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const) {
  notPublic.addSubnet(network, prefix, 'ipv6')
}

/**
 * Tells whether a text is an IP address of the public internet. An IPv4 address written as IPv6, such as
 * `::ffff:10.0.0.1`, is judged as the IPv4 address: the list compares the two forms.
 */
export function isPublicAddress(address: string): boolean {
  const version = isIP(address)
  // An address with a zone, such as fe80::1%eth0, only has a meaning on this machine, and the list cannot read it.
  if (version === 0 || address.includes('%')) return false
  return !notPublic.check(address, version === 4 ? 'ipv4' : 'ipv6')
}

function assertPublic(address: string): void {
  if (!isPublicAddress(address)) throw new Error('The address of the server is not public')
}

/**
 * Makes a lookup that asks the DNS servers directly, without a thread, and that stops when its signal is aborted. It
 * does not read `/etc/hosts`. `servers` replaces the DNS servers of the system.
 */
export function createDnsLookup(servers?: readonly string[]): Lookup {
  return async (hostname, signal) => {
    signal.throwIfAborted()
    // `cancel` stops every query of a resolver, so each lookup has its own.
    const resolver = new Resolver({ timeout: DNS_TIMEOUT_MS, tries: DNS_TRIES })
    if (servers !== undefined) resolver.setServers(servers)
    const cancel = () => resolver.cancel()
    signal.addEventListener('abort', cancel, { once: true })
    try {
      const [ipv4, ipv6] = await Promise.allSettled([resolver.resolve4(hostname), resolver.resolve6(hostname)])
      signal.throwIfAborted()
      // Many names have addresses of one kind only, and the query for the other kind then fails.
      if (ipv4.status === 'rejected' && ipv6.status === 'rejected') throw ipv4.reason
      return [
        ...(ipv4.status === 'fulfilled' ? ipv4.value : []).map((address) => ({ address, family: 4 })),
        ...(ipv6.status === 'fulfilled' ? ipv6.value : []).map((address) => ({ address, family: 6 })),
      ]
    } finally {
      signal.removeEventListener('abort', cancel)
    }
  }
}

/**
 * Makes the lookup that a socket uses to turn a name into addresses. One address that is not public refuses them
 * all. The socket connects to the addresses it is given here, so a name that changes between a check and the
 * connection gains nothing.
 */
function publicLookup(lookup: (hostname: string) => Promise<LookupAddress[]>): LookupFunction {
  const resolve = async (hostname: string): Promise<[LookupAddress, ...LookupAddress[]]> => {
    const [first, ...others] = await lookup(hostname)
    if (first === undefined) throw new Error('The name of the server has no address')
    for (const { address } of [first, ...others]) assertPublic(address)
    return [first, ...others]
  }
  return (hostname, options, callback) => {
    resolve(hostname).then(
      (addresses) => {
        if (options.all) callback(null, addresses)
        else callback(null, addresses[0].address, addresses[0].family)
      },
      (error) => callback(error, ''),
    )
  }
}

/** A number of turns. Those who find none wait, and are served in the order in which they came. */
type Turns = { free: number; waiting: Set<() => void> }

const serverTurns: Turns = { free: SERVER_EXCHANGES, waiting: new Set() }

/** The turns of the companies that have an exchange under way, by company id. */
const companyTurns = new Map<string, Turns>()

/** Runs `work` when a turn is free. Throws the reason of `signal` if it is aborted before that. */
async function withTurn<Result>(turns: Turns, signal: AbortSignal, work: () => Promise<Result>): Promise<Result> {
  signal.throwIfAborted()
  if (turns.free > 0) {
    turns.free -= 1
  } else {
    await new Promise<void>((resolve, reject) => {
      const start = () => {
        signal.removeEventListener('abort', giveUp)
        resolve()
      }
      const giveUp = () => {
        turns.waiting.delete(start)
        reject(signal.reason)
      }
      turns.waiting.add(start)
      signal.addEventListener('abort', giveUp, { once: true })
    })
  }
  try {
    return await work()
  } finally {
    const [next] = turns.waiting
    if (next === undefined) {
      turns.free += 1
    } else {
      // The turn goes straight to the next one, so a newcomer cannot take it.
      turns.waiting.delete(next)
      next()
    }
  }
}

/** Runs `work` when the company has a turn free, then the server. */
async function withTurns<Result>(companyId: string, signal: AbortSignal, work: () => Promise<Result>): Promise<Result> {
  const turns = companyTurns.get(companyId) ?? { free: COMPANY_EXCHANGES, waiting: new Set() }
  companyTurns.set(companyId, turns)
  try {
    return await withTurn(turns, signal, () => withTurn(serverTurns, signal, work))
  } finally {
    // Two exchanges may end together. The second must not remove the count of one that started in between.
    if (turns.free === COMPANY_EXCHANGES && companyTurns.get(companyId) === turns) companyTurns.delete(companyId)
  }
}

/** Reads a body to its end, and fails as soon as it is longer than allowed. The bytes are counted once decompressed. */
async function readBody(body: AsyncIterable<Uint8Array>): Promise<Uint8Array<ArrayBuffer>> {
  const chunks: Uint8Array[] = []
  let length = 0
  for await (const chunk of body) {
    length += chunk.byteLength
    if (length > BODY_MAX_BYTES) throw new Error('The answer is longer than 1 MiB')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

/**
 * Makes one request and reads its answer to the end, on a connection of its own that is closed afterwards. With a
 * `lookup`, it connects to public addresses only. It ends once its lookups have ended, so they count in its turn.
 */
async function exchange(request: Request, signal: AbortSignal, lookup: Lookup | null): Promise<Response> {
  const lookups: Promise<unknown>[] = []
  const connect = lookup && {
    lookup: publicLookup((hostname) => {
      const addresses = lookup(hostname, signal)
      lookups.push(addresses)
      return addresses
    }),
  }
  const agent = new Agent(connect === null ? {} : { connect })
  try {
    signal.throwIfAborted()
    const answer = await undiciFetch(request.url, {
      method: request.method,
      headers: [...request.headers],
      body: request.body === null ? null : await request.arrayBuffer(),
      redirect: 'manual',
      signal,
      dispatcher: agent,
    })
    const body = answer.body === null ? null : await readBody(answer.body)
    return new Response(body, {
      status: answer.status,
      statusText: answer.statusText,
      headers: [...answer.headers],
    })
  } finally {
    await agent.destroy()
    await Promise.allSettled(lookups)
  }
}

/**
 * Makes the `fetch` that reaches the identity provider of a company. The administrators of the company choose the
 * addresses of their provider, so this `fetch` must not let them reach the network of the server, nor use up the
 * server:
 *
 * - It connects to public addresses only. The origins of `privateOrigins`, which the operator of the server lists,
 *   are exempt from this rule and from no other. Their names are resolved by the system, `/etc/hosts` included.
 * - It returns a redirect as it is, and never follows one.
 * - An exchange has 10 seconds from the call to the last byte of the body, and the body has 1 MiB. The promise
 *   resolves when the whole body is there.
 * - Four exchanges of one company run at once, and 32 of the whole server, name lookups included. Others wait for
 *   their turn, within their 10 seconds.
 */
export function createGuardedFetch(options: {
  companyId: string
  privateOrigins: readonly string[]
  lookup: Lookup
}): typeof fetch {
  const { companyId, lookup } = options
  const privateOrigins = new Set(options.privateOrigins.map((entry) => new URL(entry).origin))

  return async (input, init) => {
    const request = new Request(input, init)
    const { protocol, origin, hostname } = new URL(request.url)
    if (protocol !== 'http:' && protocol !== 'https:') throw new Error('Only http and https requests are allowed')

    const isPrivate = privateOrigins.has(origin)
    // A socket looks up names only, so an address written in the URL is checked here. The URL parser has already
    // given it its usual form: http://2130706433 is http://127.0.0.1.
    const host = hostname.replace(/^\[(.*)\]$/, '$1')
    if (!isPrivate && isIP(host) !== 0) assertPublic(host)

    const deadline = new AbortController()
    const timer = setTimeout(
      () => deadline.abort(new DOMException('The exchange took longer than 10 seconds', 'TimeoutError')),
      EXCHANGE_MS,
    )
    const signal = AbortSignal.any([deadline.signal, request.signal])
    // The caller is told at once. The exchange keeps its turn until everything it started has ended.
    const aborted = new Promise<never>((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    })
    try {
      return await Promise.race([
        withTurns(companyId, signal, () => exchange(request, signal, isPrivate ? null : lookup)),
        aborted,
      ])
    } finally {
      clearTimeout(timer)
    }
  }
}
