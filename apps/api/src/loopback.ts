import { isIPv4 } from 'node:net'

/**
 * Tells whether a host name, as `URL` gives it, is this machine: what is sent there crosses no network. Other ways
 * to write such an address are not recognised, and count as another machine.
 *
 * `localhost` is a name, and a DNS server may answer it with any address. Code that connects to a host because it is
 * this machine must connect to a loopback address, and never look the name up.
 */
export function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase()
  return host === 'localhost' || host === '[::1]' || host === '::1' || (isIPv4(host) && host.startsWith('127.'))
}
