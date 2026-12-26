import { ApiError } from '../errors.ts'
import { ATTEMPTS_OF_CLIENT, type RateLimiter, type Started } from './rate-limit.ts'

/** Every attempt counts, right or wrong: one valid account must not keep the server busy with hashing. */
const PASSWORDS_OF_CLIENT = { name: 'sign-in:client', max: ATTEMPTS_OF_CLIENT, windowSeconds: 60 }
const WRONG_PASSWORDS_OF_CLIENT = { name: 'sign-in:client-failures', max: 30, windowSeconds: 60 }
const WRONG_PASSWORDS_OF_ACCOUNT = { name: 'sign-in:account', max: 10, windowSeconds: 900 }

/**
 * Starts an attempt at a password, wherever it is asked for, or throws 429 `RATE_LIMITED`. `client` is what
 * `clientSubject` returns, and `address` what the attempts at an account are counted for, whether anyone has it or not.
 * An attempt that is refused counts nowhere. The caller ends the one that is not.
 */
export async function startPasswordAttempt(
  limiter: RateLimiter,
  { client, address }: { client: string; address: string },
): Promise<Pick<Started, 'refund' | 'fail'>> {
  const hashing = await limiter.hit(PASSWORDS_OF_CLIENT, client)
  if (!hashing.allowed) throw tooManyAttempts(hashing)
  const giveBack = () => limiter.refund(PASSWORDS_OF_CLIENT, client, hashing.window)

  const ofClient = await limiter.attempt(WRONG_PASSWORDS_OF_CLIENT, client)
  if (!ofClient.allowed) {
    await giveBack()
    throw tooManyAttempts(ofClient)
  }
  const ofAccount = await limiter.attempt(WRONG_PASSWORDS_OF_ACCOUNT, address)
  if (!ofAccount.allowed) {
    await ofClient.refund()
    await giveBack()
    throw tooManyAttempts(ofAccount)
  }
  return {
    refund: async () => {
      await ofClient.refund()
      await ofAccount.refund()
    },
    fail: async () => {
      await ofClient.fail()
      return ofAccount.fail()
    },
  }
}

export function tooManyAttempts({ retryAfter }: { retryAfter: number }): ApiError {
  return new ApiError(429, 'RATE_LIMITED', { retryAfter })
}
