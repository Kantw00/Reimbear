import type { CountryRules } from '../types.ts'

// No official mileage rate was found, only commercial guides that give 0.25.
export const CY: CountryRules = {
  country: 'CY',
  vat: [{ from: '2024-01-01', value: { standard: 1900, reduced: [900, 500, 300] } }],
  mileage: null,
  electricSupplementPercent: null,
  retentionYears: 6,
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
      url: 'https://taxsummaries.pwc.com/cyprus/corporate/other-taxes',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.perk.com/uk/blog/mileage-allowance-cyprus/',
      readOn: '2026-12-26',
      confirmed: false,
    },
    {
      topic: 'mileage',
      url: 'https://joinhorizons.freshdesk.com/en/support/solutions/articles/73000662770-what-is-the-expense-reimbursement-policy-in-cyprus-',
      readOn: '2026-12-26',
      confirmed: false,
    },
    {
      topic: 'retention',
      url: 'https://www.companies.gov.cy/assets/modules/wgp/articles/201801/49/docs/cap_113_translation_made_july_2014.pdf',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'retention',
      url: 'https://www.zenolegal.com/resources/cyprus-company-accounting-record-retention',
      readOn: '2026-12-26',
      confirmed: true,
    },
  ],
}
