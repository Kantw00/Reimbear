/** Codes and names of errors, such as ECONNREFUSED, 23505 or TypeError. A sentence never matches. */
const IDENTIFIER = /^\w{1,64}$/

/** How many causes are looked at, so that a cause that leads back to its error cannot loop. */
const MAX_DEPTH = 5

/**
 * What may be written about an error whose message may not be: messages of the database hold the values of a query, and
 * those of a mail server name the recipient. This is the first code found in the error or its causes, or else the
 * name of the error.
 */
export function errorCode(error: unknown): string {
  let current = error
  for (let depth = 0; depth < MAX_DEPTH && current instanceof Error; depth++) {
    const code = 'code' in current ? current.code : undefined
    if (typeof code === 'string' && IDENTIFIER.test(code)) return code
    current = current.cause
  }
  return error instanceof Error && IDENTIFIER.test(error.name) ? error.name : 'UNKNOWN'
}
