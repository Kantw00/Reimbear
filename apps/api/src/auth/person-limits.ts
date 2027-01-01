import type { RateLimitRule } from './rate-limit.ts'

// How often one person changes what a route writes, in one company: the `personLimit` of its `config`. Each change
// leaves something for good, such as a line in the activity log, and nobody works as fast as this.

/** The settings, the people and the teams of a company together. */
export const SETTINGS: RateLimitRule = { name: 'person:settings', max: 300, windowSeconds: 3_600 }

/** What also tells others by email each time, or shows itself to everyone. */
export const TOLD_TO_OTHERS: RateLimitRule = { name: 'person:told-to-others', max: 60, windowSeconds: 3_600 }

/** A payment that is prepared, cancelled or marked as made. */
export const PAYMENTS: RateLimitRule = { name: 'person:payments', max: 60, windowSeconds: 3_600 }

export const NEW_REPORTS: RateLimitRule = { name: 'person:new-reports', max: 60, windowSeconds: 3_600 }

export const VEHICLES: RateLimitRule = { name: 'person:vehicles', max: 60, windowSeconds: 3_600 }

/** An accountant goes through a whole month at once, and corrects one expense after the other. */
export const CORRECTIONS: RateLimitRule = { name: 'person:corrections', max: 600, windowSeconds: 3_600 }

/** A pasted list of hotel prices is read again each time somebody corrects it. That writes nothing. */
export const PLACE_LISTS: RateLimitRule = { name: 'person:place-lists', max: 600, windowSeconds: 3_600 }
