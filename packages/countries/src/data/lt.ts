import type { CountryRules } from '../types.ts'

// No mileage rate per kilometre was found. The retention period is confirmed for VAT invoices only, at 10 years.
export const LT: CountryRules = {
  country: 'LT',
  vat: [
    { from: '2024-01-01', value: { standard: 2100, reduced: [900, 500] } },
    { from: '2026-01-01', value: { standard: 2100, reduced: [1200, 500] } },
  ],
  mileage: null,
  electricSupplementPercent: null,
  retentionYears: null,
  checked: false,
  sources: [
    {
      topic: 'vat',
      url: 'https://sovos.com/regulatory-updates/vat/lithuania-removes-9-reduced-vat-rate/',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'vat',
      url: 'https://lookuptax.com/tax-changes/lithuania/9pc-rate-abolished-xv-287-2026',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'vat',
      url: 'https://e-seimas.lrs.lt/rs/legalact/TAD/42f5ad304c1011f0a19dcea0bcc863ad/',
      readOn: '2026-12-26',
      confirmed: true,
    },
    { topic: 'vat', url: 'https://www.infolex.lt/ta/66285:str19', readOn: '2026-12-26', confirmed: true },
    {
      topic: 'vat',
      url: 'https://europa.eu/youreurope/business/finance-and-tax/vat/vat-rules-rates/index_en.htm',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'vat',
      url: 'https://taxsummaries.pwc.com/lithuania/corporate/other-taxes',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://e-seimas.lrs.lt/rs/actualedition/TAIS.232345/FkOGBqWaWy/',
      readOn: '2026-12-26',
      confirmed: false,
    },
    {
      topic: 'mileage',
      url: 'https://www.perk.com/uk/blog/mileage-allowance-lithuania/',
      readOn: '2026-12-26',
      confirmed: false,
    },
    { topic: 'retention', url: 'https://www.infolex.lt/ta/66285:str78', readOn: '2026-12-26', confirmed: false },
    {
      topic: 'retention',
      url: 'https://e-seimas.lrs.lt/rs/legalact/TAD/51ae66c0aeae11ed924fd817f8fa798e',
      readOn: '2026-12-26',
      confirmed: false,
    },
    { topic: 'retention', url: 'https://www.robolabs.lt/accounting-lithuania', readOn: '2026-12-26', confirmed: false },
  ],
}
