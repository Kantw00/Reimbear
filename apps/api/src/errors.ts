import pg from 'pg'

/**
 * A refusal that the client is told about: the HTTP status, the code that says why, and what else the answer holds, such
 * as `retryAfter`.
 */
export class ApiError extends Error {
  override readonly name = 'ApiError'
  readonly statusCode: number
  readonly code: string
  readonly extra: Record<string, unknown>

  constructor(statusCode: number, code: string, extra: Record<string, unknown> = {}) {
    super(code)
    this.statusCode = statusCode
    this.code = code
    this.extra = extra
  }
}

/** The JSON schema of an answer that refuses, for one of the given reasons. */
export function refusal(...codes: string[]): object {
  return { type: 'object', required: ['code'], properties: { code: { type: 'string', enum: codes } } }
}

/** That of an answer 429, which says in how many seconds the next request is taken. */
export function limitReached(code = 'RATE_LIMITED'): object {
  return {
    type: 'object',
    required: ['code', 'retryAfter'],
    properties: { code: { type: 'string', enum: [code] }, retryAfter: { type: 'integer' } },
  }
}

/** How many causes of an error are followed, so that a cause that leads back to its error cannot loop. */
const MAX_CAUSES = 5

/**
 * The SQLSTATE of the refusal by PostgreSQL that an error comes from. Drizzle wraps the error of the driver, so the
 * causes are followed. Errors of Node.js have a `code` as well, such as `EPIPE`, which is not one.
 */
export function sqlstateOf(error: unknown): string | undefined {
  let current = error
  for (let causes = 0; causes <= MAX_CAUSES && current instanceof Error; causes++) {
    if (current instanceof pg.DatabaseError) return current.code
    current = current.cause
  }
  return undefined
}

/**
 * Why a sign-in with an identity provider was refused. The browser comes back from the provider with a page load and not
 * with a request of the web app, so these codes reach the app in an address instead of a JSON answer.
 */
export const SSO_REFUSALS = [
  'EMAIL_REQUIRED',
  'EMAIL_DOMAIN_NOT_ALLOWED',
  'EMAIL_NOT_VERIFIED_BY_PROVIDER',
  'SUBJECT_INVALID',
  'SUBJECT_CHANGED',
  'MEMBERSHIP_REMOVED',
  'INVITATION_OF_ANOTHER_ACCOUNT',
  'NOT_A_MEMBER',
  'PROVIDER_CHANGED',
  'ADDRESS_MISMATCH',
  'OIDC_REFUSED',
  'SAML_REFUSED',
  'RATE_LIMITED',
] as const

export type SsoRefusal = (typeof SSO_REFUSALS)[number]
