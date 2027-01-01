import { afterEach, expect, it } from 'vitest'
import { EXAMPLES } from '../examples/examples.ts'
import { createClaudeReader } from '../src/index.ts'
import { message, type Provider, startProvider } from './provider.ts'
import { ANSWER, PHOTO } from './samples.ts'

// What the provider has to answer for the invented papers, and what then comes out. `try-examples` asks it for real.

const sure = (value: unknown) => ({ value, certain: true })
const none = { value: null, certain: false }

const ANSWERS: Record<string, object> = {
  hotel: {
    country: sure('CH'),
    merchant: sure('Hotel Seerose'),
    ...{ date_printed: '17.12.2026', date: sure('2026-12-17'), currency: sure('CHF'), total: sure('580.50') },
    taxes: sure([
      { label: 'MWST', rate: '3.8', amount: '20.87' },
      { label: 'MWST', rate: '0', amount: '0.00' },
    ]),
    ...{ kind: sure('hotel'), language: 'de', stay: { city: 'Zurich, CH', nights: 3, certain: true } },
  },
  dinner: {
    merchant: sure('Osteria del Faro Vecchio'),
    ...{ date_printed: '09.12.2026', date: sure('2026-12-09'), total: sure('44.00') },
    taxes: sure([{ label: 'IVA', rate: '8.1', amount: '3.30' }]),
    ...{ language: 'it', time: '20:14', stay: { city: 'Lugano, CH', nights: 0, certain: true } },
  },
  flight: {
    merchant: sure('Alder Air'),
    ...{ date_printed: '13 November 2026', date: sure('2026-11-13'), total: sure('912.40'), taxes: sure([]) },
    ...{ kind: sure('flight'), language: 'en' },
    journey: {
      ...{ by: 'flight', from: 'GVA', to: 'JFK' },
      ...{ departure: '2027-02-15', booked: '2026-11-13', certain: true },
    },
  },
  'low-cost': {
    country: sure('GB'),
    merchant: sure('Kestrel Fly'),
    ...{ date_printed: '22/12/2026', date: sure('2026-12-22'), currency: sure('EUR'), total: sure('84.90') },
    ...{ taxes: none, kind: sure('flight'), language: 'en' },
    journey: { by: 'flight', from: 'GVA', to: 'LIS', departure: '2027-01-14', booked: '', certain: true },
  },
  train: {
    country: sure('DE'),
    merchant: sure('Nordlinie Bahn'),
    ...{ date_printed: '24.11.2026', date: sure('2026-11-24'), currency: sure('EUR'), total: sure('58.85') },
    taxes: sure([{ label: 'MwSt.', rate: '7', amount: '3.85' }]),
    ...{ kind: sure('train'), language: 'de' },
    journey: {
      ...{ by: 'train', from: 'Hamburg, DE', to: 'Berlin, DE' },
      ...{ departure: '2026-12-10', booked: '2026-11-24', certain: true },
    },
  },
}

let provider: Provider
afterEach(() => provider.close())

it.each(EXAMPLES)('reads $paper', async ({ name, fields }) => {
  provider = await startProvider(message(JSON.stringify({ ...ANSWER, ...ANSWERS[name] })))
  const reader = createClaudeReader({ apiKey: 'the-key-of-the-company', baseUrl: provider.url })
  const result = await reader.read([PHOTO], { today: '2027-01-01' })
  expect(result.ok && result.fields).toMatchObject(fields)
  for (const other of ['time', 'stay', 'journey'] as const) {
    if (!(other in fields)) expect(result.ok && result.fields).not.toHaveProperty(other)
  }
})
