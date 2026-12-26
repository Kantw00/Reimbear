import { isIP } from 'node:net'
import { isLoopbackHost } from '../loopback.ts'

/** How to reach the mail server. */
export type SmtpServer = {
  host: string
  /** The name that the certificate of the server must hold, when `host` is an address that stands for a name. */
  servername?: string
  port: number
  /** Encrypted from the first byte. */
  secure: boolean
  /** Refuses to go on in clear when the server does not offer STARTTLS. */
  requireTLS: boolean
  /** Goes on in clear even when the server offers STARTTLS. */
  ignoreTLS: boolean
  auth?: { user: string; pass: string }
}

// Each message completes the sentence "SMTP_URL ...", so no message can repeat a value.
const NOT_A_SERVER = 'must be an smtp:// or smtps:// URL with a host name'
const UNEXPECTED_PART =
  'must hold nothing after the host and the port, except the parameter ignoreTLS=true, and any special character of the user or the password in its percent form'
const PASSWORD_IN_CLEAR = 'sends a password without encryption'

/**
 * Reads the value of `SMTP_URL`. Throws an error whose message completes the sentence "SMTP_URL ...".
 *
 * Emails carry links that open accounts, so the connection is encrypted: from the start with `smtps://`, and with
 * STARTTLS, which the server must then offer, with `smtp://`. It may stay in clear in two cases: a server on this
 * machine, and `?ignoreTLS=true`, with which the operator says that the network to the server is trusted. Even then
 * no password leaves this machine in clear.
 *
 * The name `localhost` becomes the address 127.0.0.1. The mail library would ask the DNS server for it, whose answer
 * can be another machine, and that machine would then be trusted as this one.
 *
 * The URL is read here and not by the mail library, which would take any of its settings from the parameters, such as
 * the one that accepts every certificate.
 */
export function readSmtpUrl(value: string): SmtpServer {
  const url = URL.parse(value)
  if (url === null || !['smtp:', 'smtps:'].includes(url.protocol) || url.hostname === '') throw new Error(NOT_A_SERVER)
  if (!['', '/'].includes(url.pathname) || url.hash !== '' || !['', '?ignoreTLS=true'].includes(url.search)) {
    throw new Error(UNEXPECTED_PART)
  }
  const user = decoded(url.username)
  const pass = decoded(url.password)

  const secure = url.protocol === 'smtps:'
  const ignoreTLS = !secure && url.search !== ''
  // An IPv6 address stands in brackets in a URL, and nowhere else.
  const host = url.hostname.replace(/^\[(.*)\]$/, '$1')
  const local = isLoopbackHost(host)
  if (ignoreTLS && !local && pass !== '') throw new Error(PASSWORD_IN_CLEAR)
  return {
    ...(local && isIP(host) === 0 ? { host: '127.0.0.1', servername: 'localhost' } : { host }),
    port: url.port === '' ? (secure ? 465 : 587) : Number(url.port),
    secure,
    requireTLS: !secure && !ignoreTLS && !local,
    ignoreTLS,
    ...(user === '' && pass === '' ? {} : { auth: { user, pass } }),
  }
}

/** Undoes the percent-encoding of the user or the password. A percent sign that encodes no character is refused. */
function decoded(part: string): string {
  try {
    return decodeURIComponent(part)
  } catch {
    throw new Error(UNEXPECTED_PART)
  }
}
