import { isIPv4 } from 'node:net'
import { domainToASCII } from 'node:url'

const ADDRESS_MAX_LENGTH = 254
const DOMAIN_MAX_LENGTH = 253

/**
 * What may stand before the `@`: the characters that need no quotes in a header, dots, and the letters, marks and
 * digits of any script. The others have a meaning in a header: a mail program reads `a(b)@acme.test` and
 * `b:a@acme.test` as `a@acme.test`, so one mailbox would count as several people.
 */
const LOCAL_PART = /^[\p{L}\p{M}\p{N}.!#$%&'*+\-/=?^_`{|}~]+$/u

/**
 * What cannot be seen, also where Unicode counts it as a letter or a mark, such as the Hangul fillers and the variation
 * selectors, and the empty Braille pattern. Two addresses that look the same would be two people. `domainToASCII` drops
 * some of it, so it would stay in the address that is shown.
 */
const INVISIBLE = /[\s\p{Cc}\p{Cf}\p{Cs}\p{Default_Ignorable_Code_Point}\u2800]/u

/** At least two labels of 1 to 63 letters, digits or hyphens, with no hyphen at either end. */
const DOMAIN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/

export type EmailAddress = {
  /** The address as it was typed, to write to and to show. */
  address: string
  /** The one form in which addresses are compared and looked up. */
  normalized: string
  /** The part after the `@`, as `normalizeDomain` gives it. */
  domain: string
}

/**
 * Reads one email address, or returns null. Every address that enters the system goes through here, whether it was
 * typed or comes from an identity provider, so that no two places disagree on whose it is.
 */
export function parseEmail(value: unknown): EmailAddress | null {
  if (typeof value !== 'string') return null
  const address = value.trim().normalize('NFC')
  if (address.length > ADDRESS_MAX_LENGTH || INVISIBLE.test(address)) return null
  const [local, host, ...rest] = address.split('@')
  if (!local || !host || rest.length > 0 || !LOCAL_PART.test(local)) return null
  const domain = normalizeDomain(host)
  if (domain === null) return null
  // Some letters have a single-character form in lower case only, so the lower case is composed again.
  return { address, normalized: `${local.toLowerCase().normalize('NFC')}@${domain}`, domain }
}

/**
 * Returns a domain in lower case and in its ASCII form (`xn--…`), or null if the value is not a domain. A final dot is
 * refused, not removed: `acme.test.` and `acme.test` are one host, and must not become two accounts or two domains.
 */
export function normalizeDomain(value: string): string | null {
  // `domainToASCII` reads its input as the start of a URL: it drops tabs and what follows a slash, and decodes `%2E`.
  // Any ASCII character that no domain has is refused first, or `acme.test/x` would pass for `acme.test`.
  if (/[^a-z0-9.\-\u0080-\u{10ffff}]/iu.test(value)) return null
  const domain = domainToASCII(value).toLowerCase()
  // It also writes an IPv4 address in its usual form, whatever form it was given in, such as `127.1` or `0x7f.1`.
  return domain.length <= DOMAIN_MAX_LENGTH && DOMAIN.test(domain) && !isIPv4(domain) ? domain : null
}
