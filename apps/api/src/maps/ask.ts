import type { AnyCountry } from '@reimbear/core'
import type { Maps, MapsFailure } from '@reimbear/maps'
import type { RateLimitRule } from '../auth/rate-limit.ts'
import { companyKey } from '../crypto/secrets.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { ApiError } from '../errors.ts'
import { companyOf } from '../settings/starter.ts'
import { countRequest, lockMapsSettings, mapsKeyOf, mapsSettingsOf, stopMeasuring } from './settings.ts'

/** Counts what one person asks, in whichever company, and refuses what is too much. Call it outside a transaction. */
export async function limitPerson(deps: Deps, rule: RateLimitRule, userId: string): Promise<void> {
  const { allowed, retryAfter } = await deps.limiter.hit(rule, userId)
  if (!allowed) throw new ApiError(429, 'RATE_LIMITED', { retryAfter })
}

/**
 * Asks the provider with the key of the company, or that of the installation, and returns its answer, or `null` when no
 * road joins two points. Everything else that it can answer is a refusal here: 409 `MAPS_OFF`, 422 `MAPS_LIMIT` or 503
 * `MAPS_DOWN`. No transaction is open while the provider is waited for.
 */
export async function askProvider<Answer extends { ok: true } | { ok: false; reason: MapsFailure | 'no-way' }>(
  deps: Deps,
  companyId: string,
  ask: (maps: Maps, country: AnyCountry) => Promise<Answer>,
): Promise<Extract<Answer, { ok: true }> | null> {
  const { apiKey, usedKey, country } = await withCompany(deps.db, companyId, async (tx) => {
    const settings = await mapsSettingsOf(tx, companyId)
    const apiKey = mapsKeyOf(deps, await companyKey(tx, deps.config.secretKey, companyId), settings)
    if (apiKey === null) throw new ApiError(409, 'MAPS_OFF')
    await countRequest(tx, deps, companyId)
    // Null for the key of the installation.
    const usedKey = deps.config.mapsApiKey === null ? (settings?.keyEncrypted ?? null) : null
    return { apiKey, usedKey, country: (await companyOf(tx, companyId)).country }
  })
  const answer = await ask(deps.mapsFor({ apiKey }), country)
  if (answer.ok) return answer as Extract<Answer, { ok: true }>
  switch (answer.reason) {
    case 'no-way':
      return null
    case 'limit':
      throw new ApiError(422, 'MAPS_LIMIT')
    case 'down':
      throw new ApiError(503, 'MAPS_DOWN')
    case 'key-refused':
      if (usedKey === null) {
        // No company can do anything about it.
        deps.log.error({}, 'The provider refuses the key of the installation. Distances are not measured')
        throw new ApiError(503, 'MAPS_DOWN')
      }
      await withCompany(deps.db, companyId, async (tx) =>
        stopMeasuring(tx, deps, await lockMapsSettings(tx, companyId), { usedKey, actorId: null }),
      )
      deps.outbox.dispatchSoon()
      throw new ApiError(409, 'MAPS_OFF')
  }
}
