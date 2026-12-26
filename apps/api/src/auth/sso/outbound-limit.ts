import type { Deps } from '../../deps.ts'
import { ApiError } from '../../errors.ts'

const OUTBOUND = { name: 'sso:outbound', max: 20, windowSeconds: 600 }

/**
 * Counts a request that a company is about to make to a provider that its administrators chose, to set it up or to test
 * it: these count together. Throws 429 `RATE_LIMITED` above 20 in ten minutes. Call it outside every scope.
 */
export async function countOutbound({ limiter }: Deps, companyId: string): Promise<void> {
  const { allowed, retryAfter } = await limiter.hit(OUTBOUND, companyId)
  if (!allowed) throw new ApiError(429, 'RATE_LIMITED', { retryAfter })
}
