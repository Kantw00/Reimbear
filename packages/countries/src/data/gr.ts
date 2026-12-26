import type { CountryRules } from '../types.ts'

// The reduced rates of some Aegean islands are regional and left out.
// The mileage rate of 0.20 is for the public sector, and no text makes it a reference for companies. The retention
// period of 5 years is a minimum that other laws extend, so it is not confirmed.
export const GR: CountryRules = {
  country: 'GR',
  vat: [{ from: '2024-01-01', value: { standard: 2400, reduced: [1300, 600, 400] } }],
  mileage: null,
  electricSupplementPercent: null,
  retentionYears: null,
  checked: false,
  sources: [
    { topic: 'vat', url: 'https://ec.europa.eu/taxation_customs/tedb/#/home', readOn: '2026-12-26', confirmed: true },
    {
      topic: 'vat',
      url: 'https://europa.eu/youreurope/business/finance-and-tax/vat/vat-rules-rates/index_en.htm',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'vat',
      url: 'https://taxsummaries.pwc.com/greece/corporate/other-taxes',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.taxheaven.gr/law/5045/2023/arthro/26',
      readOn: '2026-12-26',
      confirmed: false,
    },
    {
      topic: 'mileage',
      url: 'https://www.taxheaven.gr/circulars/5771/2-56533-0022-19-10-2006',
      readOn: '2026-12-26',
      confirmed: false,
    },
    {
      topic: 'mileage',
      url: 'https://www.perk.com/uk/blog/mileage-allowance-greece/',
      readOn: '2026-12-26',
      confirmed: false,
    },
    {
      topic: 'retention',
      url: 'https://www.taxheaven.gr/circulars/51249/ded-1064-2025',
      readOn: '2026-12-26',
      confirmed: false,
    },
    {
      topic: 'retention',
      url: 'https://www.taxheaven.gr/circulars/53900/ded-1432-2026',
      readOn: '2026-12-26',
      confirmed: false,
    },
  ],
}
