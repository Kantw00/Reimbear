import { randomUUID } from 'node:crypto'
import { type Company, NEW_YORK } from './companies.ts'

type Body = ReturnType<typeof JSON.parse>
type Must = (method: string, url: string, body?: unknown) => Promise<Body>

/** A town that is in no list of cities, and that a company typed. */
export const TOWN = 'Oberunterstadt'

/** Writes the policy of a company, with a rule of each kind and level, and what the team has in place of some. */
export async function writePolicy(
  must: Must,
  { home }: Company,
  teamId: string,
  categoryOf: (kind: string) => string,
): Promise<void> {
  const { version } = await must('GET', '/policy')
  await must('PUT', '/policy', {
    version,
    meals: {
      level: 'warn',
      amounts: [
        { country: null, breakfast: 2_000, lunch: 3_000, dinner: 4_500, day: 8_000 },
        { country: 'PT', breakfast: 1_000, lunch: 2_000, dinner: null, day: 5_500 },
      ],
    },
    guests: { level: 'warn', amount: 6_000 },
    hotels: { level: 'warn' },
    hotelBooking: { level: 'inform', days: 14 },
    shortFlight: { level: 'inform', days: 7, travelClass: 'economy' },
    longFlight: { level: 'warn', days: 30, travelClass: 'premium-economy' },
    ...{ longFlightFromKm: 3_500, city: home },
    train: { level: 'inform', travelClass: 'second' },
    limits: [
      { categoryId: categoryOf('taxi'), unit: 'expense', amount: 5_000, level: 'block' },
      { categoryId: categoryOf('software'), unit: 'month', amount: 5_000, level: 'warn' },
      { categoryId: categoryOf('training'), unit: 'year', amount: 100_000, level: 'inform' },
      { categoryId: categoryOf('office'), unit: 'expense', amount: 9_000, level: null },
    ],
    receipt: { level: 'warn', above: 0 },
    // It only informs, so it is kept with the policy and no longer with the rules of before.
    delay: { level: 'inform', days: 60 },
    duplicate: { level: 'warn' },
    neverPaid: ['Fines', 'The minibar'],
    words: 'Ask before you book.\nWhoever shares a taxi is thanked.',
  })
  await must('PUT', '/policy/places', {
    mode: 'replace',
    places: [
      { country: null, city: null, cityId: null, amount: 18_000 },
      { ...home, amount: 22_000 },
      ...(home.cityId === NEW_YORK.cityId ? [] : [{ ...NEW_YORK, amount: 32_000 }]),
      { country: home.country, city: TOWN, cityId: null, amount: 16_000 },
      { country: 'PT', city: null, cityId: null, amount: 12_000 },
    ],
  })
  for (const exception of [
    { subject: 'night', ...home, amount: 24_000 },
    { subject: 'dinner', amount: 5_000 },
    { subject: 'limit', categoryId: categoryOf('taxi'), unit: 'expense', amount: 6_000 },
    { subject: 'long-flight', travelClass: 'business' },
  ]) {
    await must('POST', '/policy/exceptions', { id: randomUUID(), teamId, ...exception })
  }
  // As a client of version 1.0 adds a limit, which the policy shows too.
  const rule = { kind: 'limit', level: 'warn', categoryId: categoryOf('fuel'), amount: 15_000 }
  await must('POST', '/rules', { id: randomUUID(), ...rule })
}
