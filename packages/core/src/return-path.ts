/** A slash, then ASCII characters that can be seen. A browser drops tabs and line breaks from an address. */
const VISIBLE_PATH = /^\/[\x21-\x7e]*$/

/** Longer than any address of this site. */
const MAX_LENGTH = 2000

/** What a browser could read as another site, what only the browser would see, and a secret that must not travel on. */
const REFUSED = /\/\/|[\\#]|token=/

/**
 * Where to go after a sign-in: the given path if it is one of this site, and otherwise the first page. The value comes
 * from an address that anyone can write, so it must never lead to another site.
 */
export function returnPath(value: string | null | undefined): string {
  if (typeof value !== 'string' || value.length > MAX_LENGTH) return '/'
  return VISIBLE_PATH.test(value) && !REFUSED.test(value) ? value : '/'
}
