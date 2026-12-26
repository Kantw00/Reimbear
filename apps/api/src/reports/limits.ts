import type { RateLimitRule } from '../auth/rate-limit.ts'
import { countOne } from '../business/limits.ts'
import type { Deps } from '../deps.ts'

/** Each one can send emails. Sending and taking back count together, or doing both in turn would have two limits. */
const PER_PERSON: RateLimitRule = { name: 'report-sending', max: 60, windowSeconds: 3600 }

/** Counts one request that sends something to be approved, or takes it back, however many expenses it is about. */
export async function countSending(deps: Deps, userId: string): Promise<void> {
  await countOne(deps, PER_PERSON, userId)
}
