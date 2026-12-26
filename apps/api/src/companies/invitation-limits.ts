import type { FastifyBaseLogger } from 'fastify'
import type { Deps } from '../deps.ts'
import { ApiError } from '../errors.ts'

const DAY = 86_400

/** How many invitations a company sends. */
const OF_COMPANY = { name: 'invitations:company', max: 50, windowSeconds: DAY }
/** How many of them go to one address. */
const OF_COMPANY_TO_ADDRESS = { name: 'invitations:company-address', max: 3, windowSeconds: DAY }
/** How many emails an address gets, from all the companies together. */
const TO_ADDRESS = { name: 'invitations:address', max: 10, windowSeconds: DAY }

/** What `withinInvitationLimits` needs to write to the log. */
export type InvitationLog = Pick<FastifyBaseLogger, 'warn'>

/**
 * Runs `send`, which makes an invitation for an address in the form that `parseEmail` calls `normalized`. Whoever has a
 * company can write to any address in this way, with a name of their choice in the text, so it is limited.
 *
 * Throws 429 `RATE_LIMITED` once the company reaches a limit of its own. The limit that all companies share is not told
 * to anyone but the operator, in the log: a refusal would say that others invited the same person, and let one company
 * keep the others from inviting. `send` is then given false, and makes the invitation without its email.
 *
 * An invitation that is refused or fails does not count. Call this outside every scope, as the limiter asks.
 */
export async function withinInvitationLimits<T>(
  { limiter }: Deps,
  { companyId, address, log }: { companyId: string; address: string; log: InvitationLog },
  send: (isEmailed: boolean) => Promise<T>,
): Promise<T> {
  const giveBack: (() => Promise<void>)[] = []
  const hit = async (rule: typeof OF_COMPANY, subject: string) => {
    const { window, ...answer } = await limiter.hit(rule, subject)
    if (answer.allowed) giveBack.push(() => limiter.refund(rule, subject, window))
    return answer
  }
  try {
    for (const [rule, subject] of [
      [OF_COMPANY, companyId],
      [OF_COMPANY_TO_ADDRESS, `${companyId}|${address}`],
    ] as const) {
      const { allowed, retryAfter } = await hit(rule, subject)
      if (!allowed) throw new ApiError(429, 'RATE_LIMITED', { retryAfter })
    }
    const { allowed: isEmailed } = await hit(TO_ADDRESS, address)
    const sent = await send(isEmailed)
    if (!isEmailed) {
      log.warn({ companyId }, 'The email of an invitation was not sent: its address got too many of them today')
    }
    return sent
  } catch (error) {
    for (const refund of giveBack) await refund()
    throw error
  }
}
