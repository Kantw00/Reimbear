import type { CountryRules } from '../types.ts'

// The 12% rate covers a few services, such as the hire of a pleasure boat.
// The mileage rates found, 0.32 and 0.35, contradict each other and are left out.
export const MT: CountryRules = {
  country: 'MT',
  vat: [{ from: '2024-01-01', value: { standard: 1800, reduced: [1200, 700, 500] } }],
  mileage: null,
  electricSupplementPercent: null,
  retentionYears: 10,
  checked: false,
  sources: [
    { topic: 'vat', url: 'https://ec.europa.eu/taxation_customs/tedb/#/home', readOn: '2026-12-26', confirmed: true },
    {
      topic: 'vat',
      url: 'https://europa.eu/youreurope/business/finance-and-tax/vat/vat-rules-rates/index_en.htm',
      readOn: '2026-12-26',
      confirmed: true,
    },
    { topic: 'vat', url: 'https://accounts-os.com/atlas/mt', readOn: '2026-12-26', confirmed: true },
    { topic: 'vat', url: 'https://legislation.mt/eli/cap/406/eng/pdf', readOn: '2026-12-26', confirmed: true },
    {
      topic: 'mileage',
      url: 'https://customs.gov.mt/other-pages/notice-board/2020/08/26/notice-travelling-expenses-in-connection--',
      readOn: '2026-12-26',
      confirmed: false,
    },
    { topic: 'retention', url: 'https://legislation.mt/eli/cap/386/eng/pdf', readOn: '2026-12-26', confirmed: true },
    { topic: 'retention', url: 'https://accounts-os.com/atlas/mt', readOn: '2026-12-26', confirmed: true },
  ],
}
