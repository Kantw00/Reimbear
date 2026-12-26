import { screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import { json, mockApi } from '../../test/api-mock.ts'
import { renderApp } from '../../test/render-app.tsx'
import { ACME, ADA, sessionAnswers } from '../../test/session-answers.ts'

/** Runtimes do not agree on which spaces they write. */
const plain = (text: string | null) => (text ?? '').replace(/\s/g, ' ')

test.each([
  { country: 'CH', locale: 'de', amount: 'CHF 20’048.00' },
  { country: 'AT', locale: 'de', amount: 'CHF 20.048,00' },
  { country: 'DE', locale: 'de', amount: '20.048,00 CHF' },
  { country: 'CH', locale: 'fr', amount: '20’048.00 CHF' },
  { country: 'FR', locale: 'fr', amount: '20 048,00 CHF' },
  { country: 'CH', locale: 'it', amount: 'CHF 20’048.00' },
  { country: 'CH', locale: 'en', amount: 'CHF 20’048.00' },
  { country: 'FR', locale: 'en', amount: 'CHF 20,048.00' },
])('a page in $locale is written as a company of $country writes it', async ({ country, locale, amount }) => {
  mockApi({
    ...sessionAnswers({ user: { ...ADA, locale }, next: null }).answers,
    'GET /api/companies': () => json({ companies: [{ ...ACME, roles: ['accountant'] }] }),
    'GET /api/companies/current': () => json({ country, currency: 'CHF' }),
    'GET /api/review': () =>
      json({ expenses: [], totals: { expenses: 3, amount: 2_004_800, currency: 'CHF' }, next: null }),
  })
  renderApp('/review')
  await screen.findByRole('heading', { level: 1 })
  await expect.poll(() => plain(document.body.textContent)).toContain(amount)
})
